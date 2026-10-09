import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { OutboundMessage } from '@aranas/shared';
import type { Client, WsHub } from './ws-hub.js';
import express from 'express';
import { spawn } from 'node:child_process';
import { currentProgramScene, getRecordDir, obsBackLive, obsCutTo, obsRemovePhoneCam, obsSetupPhoneCam } from './obs.js';
import { ffmpeg } from './highlights.js';

/**
 * CÂMERA DE CELULAR (sem app): o operador escaneia o QR → página /cel no navegador → diz o
 * nome → o sistema cria a cena "[CA] Cel — Nome" no OBS com uma fonte navegador (/cel-view)
 * que RECEBE a imagem do celular por WebRTC na rede local (~0,2 s de atraso, até 1080p).
 *
 * O servidor só repassa a negociação: o celular é "pub" da câmera X, a tela do OBS é "sub".
 */

const FILE = path.resolve(process.cwd(), 'celcams.json');

export interface CelCam {
  id: string;
  name: string;
  scene: string;
  source: string;
  createdAt: number;
}

const slug = (s: string) =>
  String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'cel';

/** um pedaço da gravação contínua de um celular (a tela do OBS manda a cada 1 s) */
interface Seg {
  cam: string;
  file: string;
  startAt: number;
  lastAt: number;
}

export function registerCelcam(
  app: Express,
  deps: {
    hub: WsHub;
    port: number;
    liveScene: () => string;
    /** trecho cortado vira take na lista do Replay Studio */
    addTake: (file: string, label: string, camId: string) => void;
  },
) {
  let cams: CelCam[] = [];
  try {
    cams = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    /* primeira vez */
  }
  const save = () => fs.writeFileSync(FILE, JSON.stringify(cams, null, 1));

  /* ── GRAVAÇÃO PRO REPLAY: a tela de cada celular dentro do OBS grava o que recebe e manda
     pra cá (pedaços de 5 min). Num lance, corta o trecho de cada celular → take no Studio. ── */
  const segs = new Map<string, Seg>(); // "cam|segId" → pedaço
  let recRoot = '';
  async function recDir(): Promise<string> {
    if (!recRoot) recRoot = path.join((await getRecordDir()) || path.resolve(process.cwd(), 'gravacoes'), 'celulares');
    fs.mkdirSync(recRoot, { recursive: true });
    return recRoot;
  }
  // gravação velha (mais de 8 h) sai sozinha
  setTimeout(async () => {
    try {
      const root = await recDir();
      for (const d of fs.readdirSync(root)) {
        const dir = path.join(root, d);
        if (!fs.statSync(dir).isDirectory() || d === 'trechos') continue;
        for (const f of fs.readdirSync(dir)) {
          const full = path.join(dir, f);
          if (Date.now() - fs.statSync(full).mtimeMs > 8 * 3600_000) fs.rmSync(full, { force: true });
        }
      }
    } catch {
      /* ignora */
    }
  }, 5000);

  app.post('/api/celcam/:id/rec', express.raw({ type: '*/*', limit: '40mb' }), async (req, res) => {
    const cam = String(req.params.id).replace(/[^a-z0-9-]/gi, '');
    const segId = String(req.query.seg ?? '').replace(/[^0-9]/g, '');
    const start = Number(req.query.start) || Date.now();
    if (!cam || !segId || !Buffer.isBuffer(req.body)) return res.status(400).end();
    const key = `${cam}|${segId}`;
    let seg = segs.get(key);
    if (!seg) {
      const dir = path.join(await recDir(), cam);
      fs.mkdirSync(dir, { recursive: true });
      seg = { cam, file: path.join(dir, `${segId}.webm`), startAt: start, lastAt: start };
      segs.set(key, seg);
      // só os pedaços recentes ficam na memória
      for (const [k, s] of segs) if (Date.now() - s.lastAt > 3 * 3600_000) segs.delete(k);
    }
    fs.appendFileSync(seg.file, req.body);
    seg.lastAt = Date.now();
    res.json({ ok: true });
  });

  function run(args: string[]): Promise<boolean> {
    return new Promise((resolve) => {
      const exe = ffmpeg();
      if (!exe) return resolve(false);
      const p = spawn(exe, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'ignore' });
      p.on('exit', (c) => resolve(c === 0));
      p.on('error', () => resolve(false));
    });
  }

  /**
   * Corta [from, to] (epoch ms) de CADA celular que estava gravando → takes "📸 Nome — rótulo".
   * Espera o último pedaço chegar (a tela manda a cada 1 s).
   */
  async function cutPhones(from: number, to: number, label: string): Promise<number> {
    await new Promise((r) => setTimeout(r, Math.max(0, to + 2500 - Date.now())));
    const byCam = new Map<string, Seg[]>();
    for (const s of segs.values()) {
      if (s.lastAt < from || s.startAt > to) continue;
      byCam.set(s.cam, [...(byCam.get(s.cam) ?? []), s]);
    }
    let n = 0;
    const outDir = path.join(await recDir(), 'trechos');
    fs.mkdirSync(outDir, { recursive: true });
    for (const [camId, list] of byCam) {
      // o pedaço que contém o começo do trecho (se cruzar a troca de pedaço, pega até o fim dele)
      const s = list.sort((a, b) => a.startAt - b.startAt).find((x) => x.startAt <= from + 1000) ?? list[0];
      const ss = Math.max(0, (from - s.startAt) / 1000);
      const len = Math.max(1, (Math.min(to, s.lastAt) - Math.max(from, s.startAt)) / 1000);
      const name = cams.find((c) => c.id === camId)?.name ?? camId;
      const out = path.join(outDir, `${camId}-${new Date(from).toISOString().replace(/[:.]/g, '-').slice(0, 19)}.mp4`);
      const ok = await run(['-ss', ss.toFixed(2), '-i', s.file, '-t', len.toFixed(2), '-an',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
      if (ok && fs.existsSync(out)) {
        deps.addTake(out, `📸 ${name} — ${label}`, camId);
        n++;
      }
    }
    return n;
  }
  let keySeq = 0;
  const key = (c: Client) => (c.cel ? c.cel.key : `k${(++keySeq).toString(36)}`);

  /** mensagens cel:* do WebSocket */
  function onCel(client: Client, m: any) {
    if (m.type === 'cel:pub' || m.type === 'cel:sub') {
      client.cel = { cam: String(m.cam), role: m.type === 'cel:pub' ? 'pub' : 'sub', key: key(client) };
      const others = deps.hub.list().filter((c) => c.cel?.cam === client.cel!.cam && c !== client);
      if (client.cel.role === 'sub') {
        // tela do OBS chegou: avisa o celular dessa câmera pra mandar a imagem
        for (const pub of others.filter((c) => c.cel!.role === 'pub')) deps.hub.send(pub, { type: 'cel:viewer', viewer: client.cel.key } as OutboundMessage);
      } else {
        // celular chegou: manda a imagem pra todas as telas que já estavam esperando
        for (const sub of others.filter((c) => c.cel!.role === 'sub')) deps.hub.send(client, { type: 'cel:viewer', viewer: sub.cel!.key } as OutboundMessage);
      }
    } else if (m.type === 'cel:signal' && client.cel) {
      const to = deps.hub.list().find((c) => c.cel?.key === m.to);
      if (to) deps.hub.send(to, { type: 'cel:signal', from: client.cel.key, data: m.data } as OutboundMessage);
    }
  }
  const online = (id: string) => deps.hub.list().some((c) => c.cel?.cam === id && c.cel.role === 'pub');
  /** quantas telas (fonte do OBS) estão esperando/recebendo essa câmera */
  const viewers = (id: string) => deps.hub.list().filter((c) => c.cel?.cam === id && c.cel.role === 'sub').length;

  app.get('/cel', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/cel.html')));
  app.get('/cel-view', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/cel-view.html')));

  app.get('/api/celcam', async (_req, res) => {
    const program = await currentProgramScene();
    res.json({ ok: true, cams: cams.map((c) => ({ ...c, online: online(c.id), viewers: viewers(c.id), onAir: program === c.scene, tele: teleOf(c.id) })), program });
  });

  /** o celular diz o nome → cria (ou reaproveita) a cena no OBS */
  app.post('/api/celcam/register', async (req, res) => {
    const name = String(req.body?.name ?? '').trim().slice(0, 24);
    if (!name) return res.json({ ok: false, error: 'digite seu nome' });
    // mesmo QR pra todos: cada celular é uma câmera. Celular NOVO com um nome que outro celular
    // conectado já usa → vira "Pedro 2" (senão os dois disputariam a mesma cena)
    let id = String(req.body?.id || '').trim();
    let finalName = name;
    if (!id) {
      id = slug(name);
      for (let n = 2; online(id) || (n > 2 && cams.some((c) => c.id === id)); n++) {
        finalName = `${name} ${n}`;
        id = slug(finalName);
      }
    }
    let cam = cams.find((c) => c.id === id);
    const viewUrl = `http://127.0.0.1:${deps.port}/cel-view?cam=${encodeURIComponent(id)}&rec=1`;
    const r = await obsSetupPhoneCam(finalName, viewUrl);
    if (!r.ok) return res.json({ ok: false, error: `não consegui criar a cena no OBS (${r.error}) — o OBS está aberto e conectado?` });
    if (cam && cam.scene !== r.scene) {
      // trocou o nome: a cena antiga sai
      await obsRemovePhoneCam(cam.scene, cam.source).catch(() => {});
    }
    cam = { id, name: finalName, scene: r.scene!, source: r.source!, createdAt: cam?.createdAt ?? Date.now() };
    cams = [...cams.filter((c) => c.id !== id), cam];
    save();
    res.json({ ok: true, cam, created: r.created });
  });

  app.post('/api/celcam/:id/air', async (req, res) => {
    const c = cams.find((x) => x.id === req.params.id);
    if (!c) return res.json({ ok: false, error: 'câmera não cadastrada' });
    res.json(await obsCutTo(c.scene));
  });
  app.post('/api/celcam/:id/back', async (_req, res) => res.json(await obsBackLive()));
  app.post('/api/celcam/:id/delete', async (req, res) => {
    const c = cams.find((x) => x.id === req.params.id);
    if (!c) return res.json({ ok: true });
    const r = await obsRemovePhoneCam(c.scene, c.source);
    if (!r.ok) return res.json(r);
    cams = cams.filter((x) => x.id !== c.id);
    save();
    res.json({ ok: true });
  });

  /* saúde da conexão de cada câmera: o celular (pub) e a tela do OBS (sub) mandam a cada 2 s */
  const tele = new Map<string, { pub?: any; sub?: any }>();
  app.post('/api/celcam/:id/tele', (req, res) => {
    const id = String(req.params.id);
    const b = req.body ?? {};
    const t = tele.get(id) ?? {};
    if (b.role === 'pub') t.pub = { ...b, at: Date.now() };
    else t.sub = { ...b, at: Date.now() };
    tele.set(id, t);
    res.json({ ok: true });
  });
  const teleOf = (id: string) => {
    const t = tele.get(id) ?? {};
    const fresh = (x: any) => (x && Date.now() - x.at < 8000 ? x : null);
    return { pub: fresh(t.pub), sub: fresh(t.sub) };
  };

  /** quais celulares estão gravando agora (pra lista/diagnóstico) */
  const recording = (id: string) => [...segs.values()].some((s) => s.cam === id && Date.now() - s.lastAt < 5000);
  app.get('/api/celcam/rec', (_req, res) => res.json({ ok: true, cams: cams.map((c) => ({ id: c.id, recording: recording(c.id) })) }));

  return { onCel, cutPhones };
}
