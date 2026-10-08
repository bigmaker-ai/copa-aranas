import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';

/**
 * CALIBRAÇÃO DO CAMPO (impedimento 3D) — uma por jogo.
 *
 *   server/calib/<id>/calib.json   { id, name, createdAt, keys: [CalibKey] }
 *   server/calib/<id>/<key>.jpg    quadro de referência (+ <key>.mask.png = overlay)
 *   server/calib/active.txt        id da calibração em uso
 *
 * O encaixe (homografia campo → quadro de referência) é feito no Studio (public/fieldgeo.js)
 * e salvo aqui. O worker Python (calib/calib_worker.py, OpenCV) liga qualquer quadro de
 * replay a um quadro de referência — aí campo → replay = (referência → replay) · (campo → referência).
 */

const DIR = path.resolve(process.cwd(), 'calib');
const WORKER = path.join(DIR, 'calib_worker.py');

export interface CalibKey {
  id: string;
  /** região do modelo: grande área ou meio de campo */
  region: 'area' | 'meio';
  /** nome livre ("área esquerda") */
  label: string;
  w: number;
  h: number;
  /** cliques do operador (normalizados 0–1) */
  pts: Record<string, [number, number]>;
  circle: Array<[number, number]>;
  lines: Record<string, Array<[number, number]>>;
  /** campo (m) → quadro de referência normalizado; null = ainda não encaixou */
  H: number[] | null;
  rms?: number;
  /** de onde o quadro saiu (pra refazer) */
  source?: { clip: string; t: number };
}

export interface Calib {
  id: string;
  name: string;
  createdAt: number;
  keys: CalibKey[];
}

/* ───────────────────────── worker Python ───────────────────────── */

let proc: ChildProcessWithoutNullStreams | null = null;
let reqSeq = 0;
const pending = new Map<number, (r: any) => void>();
let buf = '';
let workerError = '';

function pythonCmd(): string {
  if (process.env.CALIB_PYTHON) return process.env.CALIB_PYTHON;
  const local = process.env.LOCALAPPDATA ?? '';
  for (const v of ['Python312', 'Python313', 'Python311']) {
    const p = path.join(local, 'Programs', 'Python', v, 'python.exe');
    if (fs.existsSync(p)) return p;
  }
  return 'python';
}

function worker(): ChildProcessWithoutNullStreams {
  if (proc && !proc.killed && proc.exitCode === null) return proc;
  const p = spawn(pythonCmd(), ['-u', WORKER], { cwd: DIR, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (chunk: string) => {
    buf += chunk;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        pending.get(msg.id)?.(msg);
        pending.delete(msg.id);
      } catch {
        /* linha que não é JSON */
      }
    }
  });
  p.stderr.setEncoding('utf8');
  p.stderr.on('data', (s: string) => {
    for (const l of s.split('\n')) if (l.trim()) console.log(l.trim());
    if (/Error|Traceback/.test(s)) workerError = s.trim().split('\n').pop() ?? s;
  });
  p.on('exit', (code) => {
    console.log(`[calib] worker saiu (código ${code})`);
    for (const [, r] of pending) r({ ok: false, error: workerError || 'o motor de calibração (Python/OpenCV) parou' });
    pending.clear();
    proc = null;
  });
  p.on('error', (e) => {
    workerError = `não consegui rodar o Python: ${e.message}`;
  });
  proc = p;
  return p;
}

function ask(cmd: Record<string, unknown>, timeoutMs = 180_000): Promise<any> {
  return new Promise((resolve) => {
    const id = ++reqSeq;
    const t = setTimeout(() => {
      pending.delete(id);
      resolve({ ok: false, error: 'o motor de calibração demorou demais' });
    }, timeoutMs);
    pending.set(id, (r) => {
      clearTimeout(t);
      resolve(r);
    });
    try {
      worker().stdin.write(JSON.stringify({ ...cmd, id }) + '\n');
    } catch (e) {
      clearTimeout(t);
      pending.delete(id);
      resolve({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
}

/* ───────────────────────── armazenamento ───────────────────────── */

const calibDir = (id: string) => path.join(DIR, id.replace(/[^a-z0-9_-]/gi, ''));
const activeFile = path.join(DIR, 'active.txt');

function listCalibs(): Calib[] {
  try {
    return fs
      .readdirSync(DIR)
      .filter((d) => fs.existsSync(path.join(DIR, d, 'calib.json')))
      .map((d) => JSON.parse(fs.readFileSync(path.join(DIR, d, 'calib.json'), 'utf8')) as Calib)
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}
function loadCalib(id: string): Calib | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(calibDir(id), 'calib.json'), 'utf8')) as Calib;
  } catch {
    return null;
  }
}
function saveCalib(c: Calib): void {
  fs.mkdirSync(calibDir(c.id), { recursive: true });
  fs.writeFileSync(path.join(calibDir(c.id), 'calib.json'), JSON.stringify(c, null, 1));
}
function activeCalib(): Calib | null {
  try {
    const id = fs.readFileSync(activeFile, 'utf8').trim();
    return id ? loadCalib(id) : null;
  } catch {
    return null;
  }
}
function setActive(id: string): void {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(activeFile, id);
}
/** quadros de referência JÁ encaixados (os que servem pra localizar) */
function usableKeys(c: Calib) {
  return c.keys
    .filter((k) => k.H)
    .map((k) => ({ id: k.id, image: path.join(calibDir(c.id), `${k.id}.jpg`) }));
}

const m3 = (A: number[], B: number[]) => {
  const C = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j];
  return C.map((x) => x / C[8]);
};

/* ───────────────────────── rotas ───────────────────────── */

export function registerCalibRoutes(app: Express, resolveClip: (id: string) => Promise<string | null>): void {
  /** calibração em uso + lista das outras (jogos anteriores) */
  app.get('/api/calib', (_req, res) => {
    const c = activeCalib();
    res.json({ ok: true, calib: c, list: listCalibs().map((x) => ({ id: x.id, name: x.name, createdAt: x.createdAt, keys: x.keys.length })) });
  });

  /** começa a calibração de um jogo novo (campo novo) */
  app.post('/api/calib/new', (req, res) => {
    const name = String(req.body?.name ?? '').trim() || `Jogo ${new Date().toLocaleDateString('pt-BR')}`;
    const c: Calib = { id: `c${Date.now().toString(36)}`, name, createdAt: Date.now(), keys: [] };
    saveCalib(c);
    setActive(c.id);
    res.json({ ok: true, calib: c });
  });

  app.post('/api/calib/use/:id', (req, res) => {
    const c = loadCalib(req.params.id);
    if (!c) return res.json({ ok: false, error: 'calibração não encontrada' });
    setActive(c.id);
    res.json({ ok: true, calib: c });
  });

  /** usa o quadro (clip, t) como referência nova. Body { clip, t, region, label } */
  app.post('/api/calib/key', async (req, res) => {
    let c = activeCalib();
    if (!c) {
      c = { id: `c${Date.now().toString(36)}`, name: `Jogo ${new Date().toLocaleDateString('pt-BR')}`, createdAt: Date.now(), keys: [] };
      saveCalib(c);
      setActive(c.id);
    }
    const video = await resolveClip(String(req.body?.clip ?? ''));
    if (!video) return res.json({ ok: false, error: 'clipe não encontrado' });
    const t = Number(req.body?.t) || 0;
    const id = `k${Date.now().toString(36)}`;
    fs.mkdirSync(calibDir(c.id), { recursive: true });
    const r = await ask({ cmd: 'frame', video, t, out: path.join(calibDir(c.id), `${id}.jpg`) });
    if (!r.ok) return res.json(r);
    const region = req.body?.region === 'meio' ? 'meio' : 'area';
    const key: CalibKey = {
      id,
      region,
      label: String(req.body?.label ?? '') || (region === 'meio' ? 'Meio de campo' : 'Grande área'),
      w: r.w,
      h: r.h,
      pts: {},
      circle: [],
      lines: {},
      H: null,
      source: { clip: String(req.body?.clip), t },
    };
    c.keys.push(key);
    saveCalib(c);
    res.json({ ok: true, key, calib: c });
  });

  /** salva os cliques + encaixe de uma referência */
  app.post('/api/calib/key/:kid', (req, res) => {
    const c = activeCalib();
    const k = c?.keys.find((x) => x.id === req.params.kid);
    if (!c || !k) return res.json({ ok: false, error: 'referência não encontrada' });
    const b = req.body ?? {};
    if (b.region === 'area' || b.region === 'meio') k.region = b.region;
    if (typeof b.label === 'string') k.label = b.label;
    if (b.pts && typeof b.pts === 'object') k.pts = b.pts;
    if (Array.isArray(b.circle)) k.circle = b.circle;
    if (b.lines && typeof b.lines === 'object') k.lines = b.lines;
    if ('H' in b) k.H = Array.isArray(b.H) && b.H.length === 9 ? b.H.map(Number) : null;
    if (typeof b.rms === 'number') k.rms = b.rms;
    saveCalib(c);
    res.json({ ok: true, key: k });
  });

  app.post('/api/calib/key/:kid/delete', (req, res) => {
    const c = activeCalib();
    if (!c) return res.json({ ok: false });
    c.keys = c.keys.filter((x) => x.id !== req.params.kid);
    saveCalib(c);
    res.json({ ok: true, calib: c });
  });

  app.get('/calib-img/:cid/:kid', (req, res) => {
    const p = path.join(calibDir(req.params.cid), `${String(req.params.kid).replace(/[^a-z0-9]/gi, '')}.jpg`);
    if (fs.existsSync(p)) res.sendFile(p);
    else res.status(404).end();
  });

  /** mapeia a câmera no clipe inteiro (o Studio chama quando abre um clipe) */
  app.post('/api/calib/track', async (req, res) => {
    const c = activeCalib();
    const keys = c ? usableKeys(c) : [];
    if (!keys.length) return res.json({ ok: false, error: 'campo não calibrado' });
    const video = await resolveClip(String(req.body?.clip ?? ''));
    if (!video) return res.json({ ok: false, error: 'clipe não encontrado' });
    const r = await ask({ cmd: 'track', video, keys }, 600_000);
    res.json({ ok: r.ok, error: r.error, frames: r.frames, located: r.samples?.length ?? 0, anchors: r.anchors, ms: r.ms });
  });

  /** campo → quadro (clip, t). → { H, key, region, via } */
  app.post('/api/calib/locate', async (req, res) => {
    const c = activeCalib();
    const keys = c ? usableKeys(c) : [];
    if (!c || !keys.length) return res.json({ ok: false, error: 'campo não calibrado — calibre no começo do jogo (aba Campo)' });
    const video = await resolveClip(String(req.body?.clip ?? ''));
    if (!video) return res.json({ ok: false, error: 'clipe não encontrado' });
    const r = await ask({ cmd: 'locate', video, t: Number(req.body?.t) || 0, keys }, 600_000);
    if (!r.ok) return res.json(r);
    const k = c.keys.find((x) => x.id === r.key)!;
    res.json({ ok: true, H: m3(r.H, k.H!), key: k.id, region: k.region, label: k.label, via: r.via, dist: r.dist });
  });
}
