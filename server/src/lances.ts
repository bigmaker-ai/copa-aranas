import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { OverlayState, StudioState } from '@aranas/shared';
import { buildHighlights, duration, type Piece } from './highlights.js';
import { dados, pastaGeral } from './dados.js';
import { pickFile } from './pasta.js';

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
  /** de qual JOGO é (melhores momentos só usam lances do jogo atual) */
  jogo?: string;
}
export interface HL {
  status: 'idle' | 'building' | 'ready' | 'error';
  progress: number;
  file?: string;
  seconds?: number;
  count?: number;
  error?: string;
  builtAt?: number;
  /** de qual JOGO é este vídeo (nunca põe no ar o de outro jogo) */
  jogo?: string;
}
/** lance mais velho que isso nunca entra (segurança extra contra arquivo de outro dia) */
const MAX_IDADE = 12 * 3600_000;
/** a animação rápida do replay (faixas diagonais) já renderizada com transparência — fica no projeto */
const STING = path.resolve(process.cwd(), 'assets', 'replay-sting.webm');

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
  airTake: (path: string, dur: number, max?: number) => Promise<{ ok: boolean; error?: string }>;
  /** intervalo / fim: monta os melhores momentos */
  buildFor: (which: '1T' | 'jogo') => void;
  reset: () => void;
  /** pasta dos melhores momentos do jogo atual (dentro da pasta geral) */
  hlDir: () => string;
}

export function registerLances(app: Express, d: Deps): LancesApi {
  /** vinhetas dos melhores momentos: '' = padrão, 'nenhuma' = sem, ou arquivo (relativo à pasta geral se estiver dentro dela) */
  let data: { lances: Lance[]; autoGoal: boolean; hl: Record<string, HL>; tailSec?: number; vinhetas?: { abertura?: string; entre?: string; encerramento?: string } } = {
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

  /** marca do JOGO atual: o do calendário (iFut) ou "casa x fora + dia" */
  function jogoAtual(): { key: string; pasta: string } {
    const st = d.get();
    const m = st.match;
    // dia LOCAL (o toISOString é UTC: às 21h no Brasil virava o dia → os lances do começo do jogo
    // da noite sumiam da lista e dos melhores momentos)
    const hoje = new Date(), p2 = (n: number) => String(n).padStart(2, '0');
    const dia = (m?.date || `${hoje.getFullYear()}-${p2(hoje.getMonth() + 1)}-${p2(hoje.getDate())}`).slice(0, 10);
    const casa = m?.homeName || st.teams?.home?.name || 'casa';
    const fora = m?.awayName || st.teams?.away?.name || 'fora';
    const key = m?.ifutId ? `ifut-${m.ifutId}` : `${dia}|${casa}|${fora}`.toLowerCase();
    const pasta = `${dia} ${casa} x ${fora}`.replace(/[<>:"/\|?*]+/g, '-').trim();
    return { key, pasta };
  }
  const hlDir = () => dados('09 - Melhores momentos', jogoAtual().pasta);
  /** o vídeo pronto É deste jogo? */
  const doJogo = (h?: HL) => !!h && h.jogo === jogoAtual().key;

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

  function mark(kind: LanceKind, label: string, at = Date.now(), opts: { record?: boolean } = {}): Lance {
    // lance repetido (narrador fala duas vezes do mesmo lance) → não duplica
    const dup = data.lances.find((l) => Math.abs(l.at - at) < 8000 && (l.kind === kind || kind === 'chance'));
    if (dup) {
      if (kind === 'goal' && dup.kind !== 'goal') { dup.kind = 'goal'; dup.label = label; save(); }
      return dup;
    }
    const l: Lance = { id: `l${Date.now().toString(36)}${++seq}`, at, kind, label, ...minuteNow(), jogo: jogoAtual().key };
    data.lances.push(l);
    save();
    if (opts.record !== false) scheduleSave(at);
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
    const l: Lance = { id: `l${Date.now().toString(36)}${++seq}`, at, kind: 'manual', label: '● Replay', ...minuteNow(), clip: { path: file, endAt }, jogo: jogoAtual().key };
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
  /** TAKE inteiro (cinegrafista: aquecimento, vestiário…) do COMEÇO, até `max` s — depois volta ao vivo */
  function airTake(path: string, dur: number, max = 60) {
    return airWindow(path, dur, Math.min(dur, max), false);
  }


  /**
   * GOL marcado no placar: só registra o lance (pros melhores momentos). NÃO grava nem põe replay no
   * ar — o replay do gol é o que o comentarista/diretor mandar (o 1º replay que aparecer depois do gol
   * usa o mesmo lance, e é ele que libera a animação do autor do gol 20 s depois).
   */
  function goal(label: string, at: number) {
    mark('goal', label, at, { record: false });
  }

  /* ── melhores momentos ── */
  async function build(which: '1T' | 'jogo') {
    const prevFile = data.hl[which]?.file;
    const jogo = jogoAtual();
    const hl = (data.hl[which] = { status: 'building', progress: 0, jogo: jogo.key } as HL);
    save();
    // SÓ lances DESTE jogo (e de hoje): nunca entra replay de jogo anterior
    const list = data.lances.filter((l) => l.jogo === jogo.key && Date.now() - l.at < MAX_IDADE && l.clip && fs.existsSync(l.clip.path) && (which === 'jogo' || l.half === '1H'));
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
    // entre os lances: padrão = a ANIMAÇÃO RÁPIDA do replay (faixas diagonais) por cima de cada corte
    const usaSting = !(data.vinhetas?.entre ?? '') && fs.existsSync(STING);
    const r = await buildHighlights(pieces, `melhores-momentos-${which}-${tag}-${stamp}`, usaSting ? undefined : vinheta('entre'), (p) => {
      hl.progress = p;
    }, (() => { const [ca, ce] = doisCards(); return { outDir: hlDir(), abertura: vinheta('abertura'), encerramento: vinheta('encerramento'), cardAbertura: ca, cardEncerramento: ce, sting: usaSting ? { file: STING, cover: 0.28 } : undefined }; })());
    data.hl[which] = r.ok
      ? { status: 'ready', progress: 1, file: r.file, seconds: r.seconds, count: pieces.length, builtAt: Date.now(), jogo: jogo.key }
      : { status: 'error', progress: 0, error: r.error, jogo: jogo.key };
    save();
    // o anterior sai (se o OBS ainda estiver com ele aberto, fica pra próxima limpeza)
    if (r.ok && prevFile && prevFile !== r.file) setTimeout(() => { try { fs.rmSync(prevFile, { force: true }); } catch { /* em uso */ } }, 8000);
  }
  /* ── VINHETAS dos melhores momentos (escolhidas no painel) ── */
  type Qual = 'abertura' | 'entre' | 'encerramento';
  const QUAIS = ['abertura', 'entre', 'encerramento'] as const;
  const VID = /\.(mp4|mov|webm|mkv|m4v)$/i;
  const VIN_DIR = () => dados('06 - Vinhetas transmissão');
  /** padrão: logo da Copa na abertura/encerramento; vinheta do replay entre os lances */
  const padrao = (q: Qual): string | undefined => {
    // abertura/encerramento: a vinheta "Melhores momentos" (com o card do patrocinador); senão a logo da Copa
    const mm = dados('06 - Vinhetas transmissão', 'Melhores momentos.mp4');
    const logo = dados('06 - Vinhetas transmissão', 'Transição de logo copa aranãs.mp4');
    return q === 'entre' ? (fs.existsSync(STING) ? STING : d.vinhetaFile()) : fs.existsSync(mm) ? mm : fs.existsSync(logo) ? logo : d.vinhetaFile();
  };
  /** dois cards de patrocinador DIFERENTES, sorteados (abertura / encerramento) */
  function doisCards(): [string | undefined, string | undefined] {
    const dir = path.resolve(process.cwd(), '../overlay/public/sponsors-arte/card-png');
    let list: string[] = [];
    try { list = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).map((f) => path.join(dir, f)); } catch { /* sem cards */ }
    if (!list.length) return [undefined, undefined];
    const a = list[Math.floor(Math.random() * list.length)];
    const resto = list.filter((f) => f !== a);
    return [a, resto.length ? resto[Math.floor(Math.random() * resto.length)] : a];
  }
  /** caminho real da vinheta escolhida (undefined = sem vinheta) */
  function vinheta(q: Qual): string | undefined {
    const v = data.vinhetas?.[q] ?? '';
    if (v === 'nenhuma') return undefined;
    if (!v) return padrao(q);
    const f = path.isAbsolute(v) ? v : dados(v);
    return fs.existsSync(f) ? f : padrao(q); // arquivo sumiu (outro PC) → a padrão
  }
  /** guarda relativo à pasta geral (continua valendo noutro PC) */
  const guardar = (f: string) => {
    const rel = path.relative(pastaGeral(), f);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : f;
  };
  function opcoes(): Array<{ id: string; nome: string }> {
    const out: Array<{ id: string; nome: string }> = [];
    const walk = (dir: string, depth: number) => {
      let ents: fs.Dirent[] = [];
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const full = path.join(dir, e.name);
        if (e.isDirectory() && depth < 2 && !/after effects|salvamento/i.test(e.name)) walk(full, depth + 1);
        else if (e.isFile() && VID.test(e.name)) out.push({ id: guardar(full), nome: path.relative(VIN_DIR(), full) });
      }
    };
    walk(VIN_DIR(), 0);
    return out.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }
  app.get('/api/melhores/vinhetas', (_req, res) => {
    const v = data.vinhetas ?? {};
    const nome = (f?: string) => (f ? (f === STING ? 'animação rápida do replay (faixas)' : path.basename(f)) : 'sem vinheta');
    res.json({
      ok: true, opcoes: opcoes(), pasta: VIN_DIR(),
      escolha: { abertura: v.abertura ?? '', entre: v.entre ?? '', encerramento: v.encerramento ?? '' },
      usando: { abertura: nome(vinheta('abertura')), entre: nome(vinheta('entre')), encerramento: nome(vinheta('encerramento')) },
      padrao: { abertura: nome(padrao('abertura')), entre: nome(padrao('entre')), encerramento: nome(padrao('encerramento')) },
    });
  });
  app.post('/api/melhores/vinhetas', (req, res) => {
    const nv = { ...(data.vinhetas ?? {}) };
    for (const q of QUAIS) {
      const v = req.body?.[q];
      if (typeof v !== 'string') continue;
      if (!v || v === 'nenhuma') { nv[q] = v; continue; }
      const f = path.isAbsolute(v) ? v : dados(v);
      if (!fs.existsSync(f)) return res.json({ ok: false, error: `arquivo não encontrado: ${v}` });
      nv[q] = guardar(f);
    }
    data.vinhetas = nv;
    save();
    res.json({ ok: true });
  });
  /** janela do Windows (no PC) pra escolher um vídeo de qualquer lugar */
  app.post('/api/melhores/vinhetas/procurar', async (req, res) => {
    const q = QUAIS.find((x) => x === req.body?.qual);
    if (!q) return res.json({ ok: false, error: 'qual vinheta?' });
    const r = await pickFile(`Vinheta dos melhores momentos — ${q === 'entre' ? 'entre os lances' : q}`, fs.existsSync(VIN_DIR()) ? VIN_DIR() : pastaGeral());
    if (!r.ok || !r.file) return res.json({ ok: false, error: r.error || 'nenhum arquivo escolhido' });
    if (!VID.test(r.file)) return res.json({ ok: false, error: 'escolha um vídeo (mp4, mov, webm…)' });
    data.vinhetas = { ...(data.vinhetas ?? {}), [q]: guardar(r.file) };
    save();
    res.json({ ok: true });
  });
  /** assistir a vinheta escolhida no painel */
  app.get('/api/melhores/vinhetas/ver', (req, res) => {
    const q = QUAIS.find((x) => x === req.query.qual);
    const f = q ? vinheta(q) : undefined;
    if (!f) return res.status(404).end();
    res.sendFile(f);
  });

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
  app.get('/api/lances', (_req, res) => {
    // vídeo de OUTRO jogo aparece como "ainda não gerado" (status e botões só do jogo atual)
    const hl: Record<string, HL> = {};
    for (const w of ['1T', 'jogo']) hl[w] = doJogo(data.hl[w]) ? data.hl[w] : { status: 'idle', progress: 0 };
    const key = jogoAtual().key;
    res.json({ ok: true, ...data, hl, lances: data.lances.filter((l) => l.jogo === key), jogo: jogoAtual().pasta, highlightsDir: hlDir() });
  });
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
    const ready = (['1T', 'jogo'] as const).map((w) => ({ w, h: data.hl[w] })).filter((x) => doJogo(x.h) && x.h?.status === 'ready' && x.h.file && fs.existsSync(x.h.file));
    ready.sort((a, b) => (b.h.builtAt ?? 0) - (a.h.builtAt ?? 0));
    return ready[0] ? { which: ready[0].w, file: ready[0].h.file!, seconds: ready[0].h.seconds ?? 0 } : null;
  };
  return { mark, fromReplay, hlLatest, hlFile: (w: '1T' | 'jogo') => (doJogo(data.hl[w]) && data.hl[w]?.status === 'ready' ? data.hl[w]?.file : undefined), goal, annul, buildFor, reset, airTail, airTake, tailSec: () => data.tailSec ?? 12, hlDir };
}
