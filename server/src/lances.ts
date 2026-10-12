import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { OverlayState, StudioState } from '@aranas/shared';
import { buildHighlights, duration, OUT_DIR, type Piece } from './highlights.js';

/**
 * LANCES — marcados SOZINHOS (gol/cartão confirmados, frases de lance do narrador) ou por um
 * botão opcional. Cada lance:
 *   1) faz o sistema SALVAR o Replay Buffer alguns segundos depois (o lance fica guardado
 *      sem ninguém precisar acertar o momento);
 *   2) GOL → replay automático no ar (depois da vinheta do gol): o lance em 1x, o gol em
 *      câmera lenta, volta ao vivo;
 *   3) entra nos MELHORES MOMENTOS (1º tempo no intervalo, jogo inteiro no fim).
 */

export type LanceKind = 'goal' | 'chance' | 'card' | 'manual';
export interface Lance {
  id: string;
  /** epoch ms (estimado) do momento do lance */
  at: number;
  kind: LanceKind;
  label: string;
  /** '1H' / '2H' … (pra separar os melhores momentos por tempo) */
  half: string;
  /** "23'" */
  minute: string;
  /** replay salvo que contém o lance */
  clip?: { path: string; endAt: number };
}
export interface HL {
  status: 'idle' | 'building' | 'ready' | 'error';
  progress: number;
  file?: string;
  seconds?: number;
  count?: number;
  error?: string;
  builtAt?: number;
}

const FILE = path.resolve(process.cwd(), 'lances.json');
const POST_ROLL = 6000; // salva o buffer 6 s depois do lance (pega o fim da jogada)
/** pedaço de cada lance nos melhores momentos: [antes, depois] em segundos */
const WINDOW: Record<LanceKind, [number, number]> = { goal: [10, 5], chance: [7, 3], card: [5, 3], manual: [8, 4] };

interface Deps {
  get: () => OverlayState;
  /** salva o replay que termina AGORA (endAt = hora real do fim do arquivo, se souber) */
  saveBuffer: () => Promise<{ ok: boolean; path?: string; error?: string; endAt?: number }>;
  addTake: (file: string, label: string) => void;
  clipId: (file: string) => string;
  /** manda o estado pra tela do Replay Studio (a cena REPLAY MANUAL) */
  studioShow: (s: StudioState) => void;
  /** corta pro REPLAY MANUAL (com selo/wipe) */
  studioAir: () => Promise<{ ok: boolean; error?: string }>;
  /** volta ao vivo (com selo/wipe) */
  live: () => Promise<unknown>;
  vinhetaFile: () => string | undefined;
  /** lance salvo → corta também o ângulo de cada câmera de celular */
  phoneClips?: (from: number, to: number, label: string) => Promise<number>;
}

export interface LancesApi {
  mark: (kind: LanceKind, label: string, at?: number) => Lance;
  /** o vídeo dos melhores momentos montado por último (o que fica carregado na cena do OBS) */
  hlLatest: () => { which: '1T' | 'jogo'; file: string; seconds: number } | null;
  /** vídeo pronto dos melhores momentos */
  hlFile: (which: '1T' | 'jogo') => string | undefined;
  /** ● GRAVAR REPLAY à mão → lance (melhores momentos) */
  fromReplay: (file: string, endAt?: number) => Lance;
  /** gol confirmado: marca + replay automático (se ligado) */
  goal: (label: string, at: number) => void;
  /** gol anulado: o último gol desse time vira "anulado" (e não vai mais pro replay automático) */
  annul: (teamName: string) => void;
  /** ▶ REPLAY: os últimos N s do arquivo, pela tela do Studio (barras na entrada/saída) */
  airTail: (path: string, seconds?: number) => Promise<{ ok: boolean; error?: string }>;
  tailSec: () => number;
  /** intervalo / fim: monta os melhores momentos */
  buildFor: (which: '1T' | 'jogo') => void;
  reset: () => void;
}

export function registerLances(app: Express, d: Deps): LancesApi {
  let data: { lances: Lance[]; autoGoal: boolean; hl: Record<string, HL>; tailSec?: number } = {
    lances: [], autoGoal: true, hl: { '1T': { status: 'idle', progress: 0 }, jogo: { status: 'idle', progress: 0 } },
  };
  try {
    data = { ...data, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
    for (const k of ['1T', 'jogo']) if (data.hl[k]?.status === 'building') data.hl[k] = { status: 'idle', progress: 0 };
  } catch {
    /* primeira vez */
  }
  const save = () => {
    try {
      fs.writeFileSync(FILE, JSON.stringify(data, null, 1));
    } catch {
      /* ignore */
    }
  };
  let seq = 0;

  /* ── salvar o buffer depois do lance (junta lances próximos num salvamento só) ── */
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let saveAt = 0;
  const waiters: Array<() => void> = [];
  function scheduleSave(at: number) {
    const want = Math.max(at + POST_ROLL, Date.now() + 1500);
    if (saveTimer && saveAt >= want - 1500) return; // já tem um salvamento que cobre
    if (saveTimer) clearTimeout(saveTimer);
    saveAt = want;
    saveTimer = setTimeout(doSave, want - Date.now());
  }
  const phonesDone = new Set<string>();
  async function doSave() {
    saveTimer = null;
    const r = await d.saveBuffer();
    const endAt = r.endAt ?? Date.now();
    // ângulo de cada câmera de celular: não depende do Replay Buffer do OBS
    for (const l of data.lances.filter((x) => !phonesDone.has(x.id) && x.at <= endAt && endAt - x.at < 120_000)) {
      phonesDone.add(l.id);
      const [pre, post] = WINDOW[l.kind];
      d.phoneClips?.(l.at - pre * 1000, l.at + post * 1000, `${l.minute} ${l.label}`).catch(() => {});
    }
    if (r.ok && r.path) {
      const pend = data.lances.filter((l) => !l.clip && l.at <= endAt);
      for (const l of pend) l.clip = { path: r.path, endAt };
      d.addTake(r.path, pend[0] ? `${pend[0].minute} ${pend[0].label}` : 'Lance');
      save();
    } else console.log('[lances] não salvou o replay:', r.error);
    waiters.splice(0).forEach((w) => w());
  }
  const clipReady = (l: Lance) =>
    new Promise<void>((resolve) => {
      if (l.clip) return resolve();
      waiters.push(() => resolve());
    });

  function minuteNow(): { half: string; minute: string } {
    const st = d.get();
    const c = st.clock;
    const ms = c.baseMs + (c.running ? Date.now() - c.updatedAt : 0);
    return { half: c.period, minute: `${Math.floor(ms / 60000) + 1}'` };
  }

  function mark(kind: LanceKind, label: string, at = Date.now()): Lance {
    // lance repetido (narrador fala duas vezes do mesmo lance) → não duplica
    const dup = data.lances.find((l) => Math.abs(l.at - at) < 8000 && (l.kind === kind || kind === 'chance'));
    if (dup) {
      if (kind === 'goal' && dup.kind !== 'goal') { dup.kind = 'goal'; dup.label = label; save(); }
      return dup;
    }
    const l: Lance = { id: `l${Date.now().toString(36)}${++seq}`, at, kind, label, ...minuteNow() };
    data.lances.push(l);
    save();
    scheduleSave(at);
    console.log(`[lances] ${l.minute} ${kind}: ${label}`);
    return l;
  }

  /**
   * ● GRAVAR REPLAY apertado à mão (conta até 5 depois do lance) → entra na lista e nos MELHORES
   * MOMENTOS com o mesmo trecho do ▶ REPLAY (os últimos ~12 s). Se o lance já estava marcado
   * (gol, celular, narrador), só usa este arquivo nele — não duplica.
   */
  function fromReplay(file: string, endAt: number = Date.now()): Lance {
    const at = endAt - 5000;
    const near = data.lances.find((l) => Math.abs(l.at - at) < 10_000);
    if (near) {
      if (!near.clip) { near.clip = { path: file, endAt }; save(); }
      return near;
    }
    const l: Lance = { id: `l${Date.now().toString(36)}${++seq}`, at, kind: 'manual', label: '● Replay', ...minuteNow(), clip: { path: file, endAt } };
    data.lances.push(l);
    phonesDone.add(l.id); // os ângulos dos celulares/multiview já são cortados pelo GRAVAR REPLAY
    save();
    console.log(`[lances] ${l.minute} replay manual → melhores momentos`);
    return l;
  }

  /* ── replay automático no ar ── */
  let airing = false;
  /**
   * Toca um TRECHO do arquivo pela tela do Replay Studio (com as barras na entrada e na saída):
   * começa `fromEnd` s antes do fim do arquivo e mostra `seconds` s em 1x; com `slowRepeat`,
   * mostra o MESMO trecho de novo em câmera lenta (½x). Depois volta pro ao vivo sozinho.
   */
  async function airWindow(path: string, fromEnd: number, seconds: number, slowRepeat: boolean) {
    if (airing) return { ok: false, error: 'já tem um replay no ar' };
    airing = true;
    try {
      const id = d.clipId(path);
      const base: StudioState = { clip: id, t: -fromEnd, paused: false, rate: 1, zoom: { s: 1, x: 0.5, y: 0.5 }, smooth: true, audio: 'normal' };
      d.studioShow({ ...base, paused: true });
      await new Promise((r) => setTimeout(r, 1200)); // a tela carrega o vídeo antes do corte
      d.studioShow(base);
      const r = await d.studioAir();
      if (!r.ok) return r;
      await new Promise((res) => setTimeout(res, seconds * 1000));
      if (slowRepeat) {
        // o mesmo lance de novo, em câmera lenta
        d.studioShow({ ...base, t: -fromEnd, rate: 0.5 });
        await new Promise((res) => setTimeout(res, seconds * 2000));
      }
      await d.live();
      d.studioShow({ ...base, paused: true });
      return { ok: true };
    } finally {
      airing = false;
    }
  }

  async function airLance(l: Lance, opts: { slow: boolean }) {
    await clipReady(l);
    if (!l.clip) return { ok: false, error: 'o replay não foi salvo' };
    // o lance: 8 s antes da marca até 3 s depois (gol: 1x e depois o mesmo trecho em câmera lenta)
    const pre = 8, post = 3;
    const fromEnd = (l.clip.endAt - l.at) / 1000 + pre;
    return airWindow(l.clip.path, fromEnd, Math.min(pre + post, fromEnd), opts.slow);
  }

  /** o replay "normal": os últimos N segundos do último replay salvo */
  function airTail(path: string, seconds = data.tailSec ?? 12) {
    return airWindow(path, seconds, seconds, false);
  }


  function goal(label: string, at: number) {
    const l = mark('goal', label, at);
    if (!data.autoGoal) return;
    // espera a vinheta de gol (~3,6 s) e o salvamento do replay
    const minAir = Date.now() + 4500;
    clipReady(l).then(async () => {
      const wait = minAir - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (l.kind !== 'goal') return; // anularam antes do replay ir pro ar
      const r = await airLance(l, { slow: true });
      if (!r.ok) console.log('[lances] replay automático do gol:', r.error);
    });
  }

  /* ── melhores momentos ── */
  async function build(which: '1T' | 'jogo') {
    const prevFile = data.hl[which]?.file;
    const hl = (data.hl[which] = { status: 'building', progress: 0 } as HL);
    save();
    const list = data.lances.filter((l) => l.clip && fs.existsSync(l.clip.path) && (which === 'jogo' || l.half === '1H'));
    const pieces: Piece[] = [];
    for (const l of list) {
      const dur = await duration(l.clip!.path);
      const [pre, post] = WINDOW[l.kind];
      const end = dur - (l.clip!.endAt - l.at) / 1000; // posição do lance no arquivo
      const start = Math.max(0, end - pre);
      pieces.push({ file: l.clip!.path, start, len: Math.min(pre + post, dur - start) });
    }
    const m = d.get().match;
    const tag = m ? `${m.homeName}-x-${m.awayName}`.replace(/[^\w-]+/g, '_') : new Date().toISOString().slice(0, 10);
    // nome novo a cada montagem: o OBS pode estar segurando o vídeo anterior (cena dos melhores momentos)
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
    const r = await buildHighlights(pieces, `melhores-momentos-${which}-${tag}-${stamp}`, d.vinhetaFile(), (p) => {
      hl.progress = p;
    });
    data.hl[which] = r.ok
      ? { status: 'ready', progress: 1, file: r.file, seconds: r.seconds, count: pieces.length, builtAt: Date.now() }
      : { status: 'error', progress: 0, error: r.error };
    save();
    // o anterior sai (se o OBS ainda estiver com ele aberto, fica pra próxima limpeza)
    if (r.ok && prevFile && prevFile !== r.file) setTimeout(() => { try { fs.rmSync(prevFile, { force: true }); } catch { /* em uso */ } }, 8000);
  }
  function buildFor(which: '1T' | 'jogo') {
    if (data.hl[which]?.status === 'building') return;
    build(which).catch((e) => {
      data.hl[which] = { status: 'error', progress: 0, error: String(e) };
      save();
    });
  }

  function reset() {
    data.lances = [];
    data.hl = { '1T': { status: 'idle', progress: 0 }, jogo: { status: 'idle', progress: 0 } };
    save();
  }

  /* ── rotas ── */
  app.get('/api/lances', (_req, res) => res.json({ ok: true, ...data, highlightsDir: OUT_DIR }));
  app.post('/api/lances/mark', (req, res) => {
    const l = mark('manual', String(req.body?.label ?? '⚑ Lance marcado'));
    res.json({ ok: true, lance: l });
  });
  app.post('/api/lances/auto', (req, res) => {
    data.autoGoal = !!req.body?.autoGoal;
    save();
    res.json({ ok: true, autoGoal: data.autoGoal });
  });
  app.post('/api/lances/:id/delete', (req, res) => {
    data.lances = data.lances.filter((l) => l.id !== req.params.id);
    save();
    res.json({ ok: true });
  });
  app.post('/api/lances/:id/air', async (req, res) => {
    const l = data.lances.find((x) => x.id === req.params.id);
    if (!l) return res.json({ ok: false, error: 'lance não encontrado' });
    res.json(await airLance(l, { slow: l.kind === 'goal' }));
  });
  app.post('/api/lances/reset', (_req, res) => {
    reset();
    res.json({ ok: true });
  });
  app.post('/api/highlights/build', (req, res) => {
    const which = req.body?.which === '1T' ? '1T' : 'jogo';
    buildFor(which);
    res.json({ ok: true });
  });
  // ▶ NO AR dos melhores momentos: melhores.ts (cena própria + vinheta)

  function annul(teamName: string) {
    const l = [...data.lances].reverse().find((x) => x.kind === 'goal' && x.label.includes(teamName));
    if (!l) return;
    l.kind = 'chance';
    l.label = `❌ anulado — ${l.label.replace(/^⚽\s*/, '')}`;
    save();
  }

  /** duração do ▶ REPLAY (os últimos N s do replay salvo) */
  app.post('/api/replay/tail', (req, res) => {
    const n = Number(req.body?.seconds);
    if (Number.isFinite(n) && n >= 4 && n <= 60) data.tailSec = n;
    save();
    res.json({ ok: true, seconds: data.tailSec ?? 12 });
  });

  const hlLatest = () => {
    const ready = (['1T', 'jogo'] as const).map((w) => ({ w, h: data.hl[w] })).filter((x) => x.h?.status === 'ready' && x.h.file && fs.existsSync(x.h.file));
    ready.sort((a, b) => (b.h.builtAt ?? 0) - (a.h.builtAt ?? 0));
    return ready[0] ? { which: ready[0].w, file: ready[0].h.file!, seconds: ready[0].h.seconds ?? 0 } : null;
  };
  return { mark, fromReplay, hlLatest, hlFile: (w: '1T' | 'jogo') => data.hl[w]?.file, goal, annul, buildFor, reset, airTail, tailSec: () => data.tailSec ?? 12 };
}
