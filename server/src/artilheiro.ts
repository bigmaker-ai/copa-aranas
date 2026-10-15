import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { displayMs, PERIOD_SHORT, type Cue, type OverlayState, type Side } from '@aranas/shared';
import { norm, rosterOf } from './match.js';

/**
 * AUTOR DO GOL — a animação com o nome de quem fez o gol entra uns minutos DEPOIS do gol
 * (padrão 3 min), e nunca em cima do replay/vinheta/patrocínio: se na hora estiver no
 * replay, espera voltar pro ao vivo.
 *  - achou o jogador no cadastro (pelo número e/ou nome) → versão com FOTO
 *  - não achou (apelido, jogador novo) → o nome que o narrador falou (+ número, se falou)
 *  - sem nome nem número → fica na lista do painel pra você digitar (senão não entra)
 */

const CFG_FILE = path.resolve(process.cwd(), 'artilheiro.json');
const GAP_MS = 9_000; // um de cada vez (a animação dura 8 s)

/** afterReplaySec = quantos segundos depois que o PRÓXIMO replay aparece na tela o autor do gol entra */
interface Cfg { enabled: boolean; delaySec: number; afterReplaySec: number }
interface Pending {
  id: string;
  team: Side;
  player: string;
  number?: number;
  photo?: string;
  found: boolean;
  minute: string;
  dueAt: number;
  /** feito em (o replay que libera tem que aparecer DEPOIS disso) */
  at: number;
  /** ainda esperando o próximo replay aparecer na tela */
  waitReplay: boolean;
}

export function registerArtilheiro(
  app: Express,
  deps: {
    get: () => OverlayState;
    cue: (c: Cue) => void;
    program: () => Promise<string>;
    replayActive: () => boolean;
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
  let pending: Pending[] = [];
  let seq = 0;
  let lastShown = 0;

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

  function make(team: Side, player?: string, number?: number, dueAt = Date.now(), waitReplay = false): Pending {
    const r = lookup(team, player, number);
    return {
      id: `a${Date.now().toString(36)}${++seq}`,
      team,
      player: r?.name ?? (player ?? '').trim(),
      number: r?.number || number,
      photo: r?.photo,
      found: !!r,
      minute: minuteNow(),
      dueAt,
      at: Date.now(),
      waitReplay,
    };
  }

  /** gol confirmado → agenda */
  function goal(team: Side, player?: string, number?: number, at = Date.now()) {
    if (!cfg.enabled) return;
    // REGRA: o autor do gol só entra X s (padrão 20) depois que o PRÓXIMO replay aparecer na tela
    const p = make(team, player, number, Infinity, true);
    p.at = at;
    pending.push(p);
    console.log(`[artilheiro] ${p.player || '(sem nome)'}${p.number ? ` nº ${p.number}` : ''} ${p.found ? '(cadastro, com foto)' : '(nome do narrador)'} — entra ${cfg.afterReplaySec}s depois do próximo replay`);
  }
  /** gol anulado → tira o último pendente desse time */
  function cancel(team: Side) {
    const i = pending.map((p) => p.team).lastIndexOf(team);
    if (i >= 0) pending.splice(i, 1);
  }

  const show = (p: Pending) => {
    lastShown = Date.now();
    deps.cue({ name: 'scorer', team: p.team, player: p.player, number: p.number, photo: p.photo, minute: p.minute, found: p.found });
  };

  // replay apareceu na tela (subida do "replay no ar") → libera quem estava esperando
  let wasReplay = false;
  setInterval(() => {
    const on = deps.replayActive();
    if (on && !wasReplay) {
      const now = Date.now();
      for (const p of pending) if (p.waitReplay && p.at <= now) { p.waitReplay = false; p.dueAt = now + cfg.afterReplaySec * 1000; }
      if (pending.some((p) => p.dueAt === now + cfg.afterReplaySec * 1000)) console.log(`[artilheiro] replay na tela — autor do gol entra em ${cfg.afterReplaySec}s`);
    }
    wasReplay = on;
  }, 250);

  let busy = false;
  setInterval(async () => {
    if (busy || !pending.length || Date.now() - lastShown < GAP_MS) return;
    const p = pending.find((x) => Date.now() >= x.dueAt);
    if (!p) return;
    busy = true;
    try {
      if (!p.player && !p.number) {
        // ninguém disse quem foi e ninguém digitou: espera mais 2 min no painel e desiste
        if (Date.now() - p.dueAt > 120_000) pending = pending.filter((x) => x !== p);
        return;
      }
      // nunca em cima do replay / vinheta / patrocínio
      if (deps.replayActive() || /replay|vinheta|studio|patroc/i.test(await deps.program())) return;
      pending = pending.filter((x) => x !== p);
      show(p);
    } finally {
      busy = false;
    }
  }, 1000);

  app.get('/api/artilheiro', (_req, res) =>
    res.json({
      ok: true,
      ...cfg,
      pending: pending.map((p) => ({ ...p, dueAt: p.waitReplay ? null : p.dueAt, leftSec: p.waitReplay ? null : Math.max(0, Math.ceil((p.dueAt - Date.now()) / 1000)) })),
    }),
  );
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
    const p = withPhoto ? make(team, withPhoto.name, withPhoto.number) : make(team, 'Zé Pequeno', 10);
    if (req.body?.simple) { p.found = false; p.photo = undefined; }
    show(p);
    res.json({ ok: true, shown: p });
  });

  /** corrigir nome/número (procura de novo no cadastro), mostrar agora ou cancelar */
  app.post('/api/artilheiro/:id', (req, res) => {
    const i = pending.findIndex((p) => p.id === req.params.id);
    if (i < 0) return res.json({ ok: false, error: 'não está mais na fila' });
    const b = req.body ?? {};
    if (b.cancel) {
      pending.splice(i, 1);
      return res.json({ ok: true });
    }
    if ('player' in b || 'number' in b) {
      const old = pending[i];
      const player = 'player' in b ? String(b.player ?? '') : old.player;
      const number = 'number' in b ? Number(b.number) || undefined : old.number;
      pending[i] = { ...make(old.team, player, number, old.dueAt, old.waitReplay), id: old.id, minute: old.minute, at: old.at };
      deps.rename?.(old.team, old.minute, pending[i].player, pending[i].number);
    }
    if (b.now) { pending[i].dueAt = 0; pending[i].waitReplay = false; }
    res.json({ ok: true, item: pending[i] });
  });
  return { goal, cancel };
}
