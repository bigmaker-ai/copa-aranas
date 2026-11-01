import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { displayMs, PERIOD_SHORT, type Cue, type OverlayState, type Side } from '@aranas/shared';
import { norm, rosterOf } from './match.js';

/**
 * AUTOR DO GOL — a animação com o nome de quem fez o gol entra DEPOIS DO REPLAY do gol, e só com a
 * TELA LIVRE (sem card de patrocinador, tabela, substituição, mascote, replay… — fica esperando).
 *  - o replay do gol: se um replay passou pouco antes de marcarem o gol (até 90 s), vale ele; senão o
 *    próximo replay. Sem replay nenhum, entra sozinho `delaySec` depois do gol (padrão 3 min)
 *  - achou o jogador no cadastro (pelo número e/ou nome) → versão com FOTO; não achou → o nome digitado
 *  - SEM AUTOR: o gol fica na lista do jogo (sem prazo) até alguém dizer quem foi — aí entra
 *  - na mão: "mostrar agora" (qualquer gol, inclusive de novo um que já passou)
 */

const CFG_FILE = path.resolve(process.cwd(), 'artilheiro.json');
const GAP_MS = 9_000; // um de cada vez (a animação dura 8 s)
/** replay que passou até isto ANTES de marcarem o gol conta como o replay do gol */
const REPLAY_ANTES_MS = 90_000;

interface Cfg { enabled: boolean; delaySec: number; afterReplaySec: number }
type Estado = 'esperando-replay' | 'na-fila' | 'mostrado';
interface Gol {
  id: string;
  team: Side;
  player: string;
  number?: number;
  photo?: string;
  found: boolean;
  minute: string;
  /** hora do gol (marcado no app) */
  at: number;
  /** a partir de quando pode entrar (Infinity = esperando o replay) */
  dueAt: number;
  estado: Estado;
  mostradoAt?: number;
  /** pediram "mostrar agora" */
  agora?: boolean;
}

export function registerArtilheiro(
  app: Express,
  deps: {
    get: () => OverlayState;
    cue: (c: Cue) => void;
    replayActive: () => boolean;
    /** motivo da tela estar ocupada (null = livre pra animação) */
    ocupada: () => Promise<string | null>;
    /** nome corrigido → corrige no registro dos gols (tela de intervalo / fim) */
    rename?: (team: Side, minute: string, player: string, number?: number) => void;
  },
) {
  let cfg: Cfg = { enabled: true, delaySec: 180, afterReplaySec: 20 };
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) };
  } catch {
    /* padrão */
  }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));
  let gols: Gol[] = [];
  let jogo = '';
  let seq = 0;
  let lastShown = 0;
  let ultimoReplay = 0;
  let motivo = '';

  /** outro jogo no placar: começa a lista de gols do zero */
  function confereJogo() {
    const t = deps.get().teams;
    const k = `${t?.home?.name ?? ''}|${t?.away?.name ?? ''}`;
    if (k !== jogo) { jogo = k; gols = []; }
  }

  /** procura no cadastro: número (+ nome, se tiver) → nome → apelido */
  function lookup(team: Side, player?: string, number?: number) {
    const roster = rosterOf(deps.get()).filter((p) => p.side === team);
    const n = norm(player ?? '');
    const nameHit = (p: (typeof roster)[number]) => {
      if (!n) return false;
      const full = norm(`${p.name} ${p.alias ?? ''}`);
      return full === n || full.split(' ').includes(n) || n.split(' ').every((w) => w.length >= 3 && full.includes(w));
    };
    return (
      (number && roster.find((p) => p.number === number && (!n || nameHit(p)))) ||
      (n && roster.find(nameHit)) ||
      (number && !n && roster.find((p) => p.number === number)) ||
      undefined
    );
  }

  function minuteNow(): string {
    const st = deps.get();
    const m = Math.floor(displayMs(st.clock) / 60000) + 1;
    return st.clock.period === 'PRE' ? '' : `${m}' ${PERIOD_SHORT[st.clock.period] ?? ''}`.trim();
  }

  function quem(team: Side, player?: string, number?: number) {
    const r = lookup(team, player, number);
    return { player: r?.name ?? (player ?? '').trim(), number: r?.number || number, photo: r?.photo, found: !!r };
  }

  /** gol confirmado → entra na lista do jogo */
  function goal(team: Side, player?: string, number?: number, at = Date.now()) {
    confereJogo();
    const g: Gol = { id: `a${Date.now().toString(36)}${++seq}`, team, ...quem(team, player, number), minute: minuteNow(), at, dueAt: Infinity, estado: 'esperando-replay' };
    // o replay do gol já passou (marcaram o gol depois de mostrar o replay)
    if (ultimoReplay && at - ultimoReplay <= REPLAY_ANTES_MS) { g.dueAt = Date.now() + cfg.afterReplaySec * 1000; g.estado = 'na-fila'; }
    gols.push(g);
    console.log(`[artilheiro] gol ${g.player || '(sem autor ainda)'}${g.number ? ` nº ${g.number}` : ''} — ${g.estado === 'na-fila' ? `entra em ${cfg.afterReplaySec}s` : 'espera o replay do gol'}`);
  }
  /** gol anulado → tira o último desse time que ainda não apareceu (senão o último) */
  function cancel(team: Side) {
    const doTime = gols.filter((g) => g.team === team);
    const alvo = [...doTime].reverse().find((g) => g.estado !== 'mostrado') ?? doTime[doTime.length - 1];
    if (alvo) gols = gols.filter((g) => g !== alvo);
  }

  const show = (g: Gol) => {
    lastShown = Date.now();
    g.estado = 'mostrado';
    g.mostradoAt = lastShown;
    g.agora = false;
    deps.cue({ name: 'scorer', team: g.team, player: g.player, number: g.number, photo: g.photo, minute: g.minute, found: g.found });
    console.log(`[artilheiro] no ar: ${g.player}`);
  };

  // replay apareceu na tela → libera os gols que estavam esperando o replay
  let wasReplay = false;
  setInterval(() => {
    const on = deps.replayActive();
    if (on && !wasReplay) {
      ultimoReplay = Date.now();
      for (const g of gols) if (g.estado === 'esperando-replay' && g.at <= ultimoReplay) { g.estado = 'na-fila'; g.dueAt = ultimoReplay + cfg.afterReplaySec * 1000; }
    }
    wasReplay = on;
    // sem replay nenhum: entra sozinho depois de delaySec
    for (const g of gols) if (g.estado === 'esperando-replay' && Date.now() - g.at > cfg.delaySec * 1000) { g.estado = 'na-fila'; g.dueAt = Date.now(); }
  }, 250);

  let busy = false;
  setInterval(async () => {
    if (busy || Date.now() - lastShown < GAP_MS) return;
    // desligado no painel: só o "mostrar agora" funciona
    const g = gols.find((x) => x.agora) ?? (cfg.enabled ? gols.find((x) => x.estado === 'na-fila' && Date.now() >= x.dueAt && (x.player || x.number)) : undefined);
    if (!g) { motivo = ''; return; }
    busy = true;
    try {
      // nunca em cima de outra coisa (replay, patrocinador, card…); o "mostrar agora" só espera o replay sair
      const m = g.agora ? (deps.replayActive() ? 'replay no ar' : null) : await deps.ocupada();
      motivo = m ?? '';
      if (m) return;
      show(g);
    } finally {
      busy = false;
    }
  }, 700);

  const pub = (g: Gol) => ({
    ...g,
    dueAt: Number.isFinite(g.dueAt) ? g.dueAt : null,
    leftSec: g.estado === 'na-fila' && Number.isFinite(g.dueAt) ? Math.max(0, Math.ceil((g.dueAt - Date.now()) / 1000)) : null,
    semAutor: !g.player && !g.number,
  });
  app.get('/api/artilheiro', (_req, res) => {
    confereJogo();
    res.json({
      ok: true,
      ...cfg,
      esperandoTela: motivo,
      gols: gols.map(pub),
      // compatível com o app antigo: os que ainda não apareceram
      pending: gols.filter((g) => g.estado !== 'mostrado').map(pub),
    });
  });
  app.post('/api/artilheiro/cfg', (req, res) => {
    if (typeof req.body?.enabled === 'boolean') cfg.enabled = req.body.enabled;
    if (Number.isFinite(Number(req.body?.afterReplaySec))) cfg.afterReplaySec = Math.min(300, Math.max(0, Number(req.body.afterReplaySec)));
    if (Number.isFinite(Number(req.body?.delaySec))) cfg.delaySec = Math.min(900, Math.max(0, Number(req.body.delaySec)));
    save();
    res.json({ ok: true });
  });
  /** testar a animação agora (sem gol): um jogador do cadastro com foto, ou um nome qualquer */
  app.post('/api/artilheiro/test', (req, res) => {
    const st = deps.get();
    const team: Side = req.body?.team === 'away' ? 'away' : 'home';
    const withPhoto = req.body?.simple ? undefined : rosterOf(st).find((p) => p.side === team && p.photo);
    const q = withPhoto ? quem(team, withPhoto.name, withPhoto.number) : quem(team, 'Zé Pequeno', 10);
    if (req.body?.simple) { q.found = false; q.photo = undefined; }
    lastShown = Date.now();
    deps.cue({ name: 'scorer', team, ...q, minute: minuteNow() });
    res.json({ ok: true, shown: q });
  });

  /** dizer/corrigir quem fez (procura de novo no cadastro), mostrar agora (de novo) ou tirar da lista */
  app.post('/api/artilheiro/:id', (req, res) => {
    const g = gols.find((x) => x.id === req.params.id);
    if (!g) return res.json({ ok: false, error: 'esse gol não está mais na lista' });
    const b = req.body ?? {};
    if (b.cancel) {
      gols = gols.filter((x) => x !== g);
      return res.json({ ok: true });
    }
    if ('player' in b || 'number' in b) {
      const player = 'player' in b ? String(b.player ?? '') : g.player;
      const number = 'number' in b ? Number(b.number) || undefined : g.number;
      Object.assign(g, quem(g.team, player, number));
      deps.rename?.(g.team, g.minute, g.player, g.number);
    }
    if (b.now) {
      if (!g.player && !g.number) return res.json({ ok: false, error: 'diga primeiro quem fez o gol' });
      g.agora = true;
    }
    res.json({ ok: true, item: pub(g) });
  });
  return { goal, cancel };
}
