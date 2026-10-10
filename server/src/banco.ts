import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { elapsedInPeriodMs, type Cue, type OverlayState, type Side } from '@aranas/shared';

/**
 * RESERVAS NO RODAPÉ — 1 min depois que o jogo começa (pelo botão OU pela voz: o sistema olha o
 * RELÓGIO, então vale qualquer jeito de começar), entra embaixo a faixa com os reservas do
 * mandante e, logo depois, a do visitante. Opcional também no 2º tempo. Nunca em cima de
 * replay/vinheta/patrocínio (espera). Os reservas vêm da escalação montada na aba Escalação.
 */

const CFG_FILE = path.resolve(process.cwd(), 'banco.json');
const SHOW_MS = 11_000; // a faixa fica ~10 s

interface Cfg { enabled: boolean; delaySec: number; secondHalf: boolean }

export function registerBanco(
  app: Express,
  deps: {
    get: () => OverlayState;
    cue: (c: Cue) => void;
    program: () => Promise<string>;
    replayActive: () => boolean;
  },
) {
  let cfg: Cfg = { enabled: true, delaySec: 60, secondHalf: false };
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) };
  } catch {
    /* padrão */
  }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));

  const reserves = (team: Side) => (deps.get().lineupStore?.[team]?.reserves ?? []).filter((r) => r.name);
  let queue: Array<{ team: Side; at: number }> = [];
  let scheduledFor = ''; // em qual tempo já agendou ('1H' / '2H')
  let lastShown = 0;
  let warn = '';

  function schedule(period: '1H' | '2H') {
    const st = deps.get();
    const startedAt = Date.now() - elapsedInPeriodMs(st.clock);
    const at = startedAt + cfg.delaySec * 1000;
    queue = [{ team: 'home', at }, { team: 'away', at: at + SHOW_MS + 1000 }];
    scheduledFor = period;
    const sem = (['home', 'away'] as Side[]).filter((t) => !reserves(t).length).map((t) => st.teams[t].name);
    warn = sem.length ? `sem reservas na escalação de ${sem.join(' e ')} (aba Escalação) — essa faixa não vai entrar` : '';
    console.log(`[banco] ${period}: reservas no rodapé em ${Math.max(0, Math.round((at - Date.now()) / 1000))}s${warn ? ` — ${warn}` : ''}`);
  }

  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const st = deps.get();
      const p = st.clock.period;
      // jogo novo / intervalo: libera pra agendar de novo
      if (p === 'PRE' || p === 'FT') { scheduledFor = ''; queue = []; }
      if (cfg.enabled && st.clock.running && (p === '1H' || (p === '2H' && cfg.secondHalf)) && scheduledFor !== p) schedule(p);
      const due = queue.find((q) => Date.now() >= q.at);
      if (!due || Date.now() - lastShown < SHOW_MS) return;
      if (!reserves(due.team).length) { queue = queue.filter((q) => q !== due); return; }
      if (deps.replayActive() || /replay|vinheta|studio|patroc/i.test(await deps.program())) return; // espera
      queue = queue.filter((q) => q !== due);
      lastShown = Date.now();
      deps.cue({ name: 'bench', team: due.team });
    } finally {
      busy = false;
    }
  }, 1000);

  app.get('/api/banco', (_req, res) =>
    res.json({
      ok: true,
      ...cfg,
      warn,
      queue: queue.map((q) => ({ team: q.team, leftSec: Math.max(0, Math.ceil((q.at - Date.now()) / 1000)) })),
      counts: { home: reserves('home').length, away: reserves('away').length },
    }),
  );
  app.post('/api/banco/cfg', (req, res) => {
    const b = req.body ?? {};
    if (typeof b.enabled === 'boolean') cfg.enabled = b.enabled;
    if (typeof b.secondHalf === 'boolean') cfg.secondHalf = b.secondHalf;
    if (Number.isFinite(Number(b.delaySec)) && b.delaySec !== '') cfg.delaySec = Math.min(900, Math.max(0, Number(b.delaySec)));
    if (!cfg.enabled) queue = [];
    save();
    res.json({ ok: true });
  });
  /** mostrar agora (testar / quando quiser) */
  app.post('/api/banco/show', (req, res) => {
    const team: Side = req.body?.team === 'away' ? 'away' : 'home';
    if (!reserves(team).length) return res.json({ ok: false, error: `sem reservas na escalação do ${deps.get().teams[team].name} (aba Escalação)` });
    lastShown = Date.now();
    deps.cue({ name: 'bench', team });
    res.json({ ok: true });
  });
}
