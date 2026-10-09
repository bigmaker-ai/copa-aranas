import type { Express } from 'express';
import { penaltyStatus, type OverlayState, type Penalties, type Side } from '@aranas/shared';

/**
 * DISPUTA DE PÊNALTIS — placar próprio embaixo da tela (o placar normal sai enquanto ela está no ar).
 * Cada cobrança: ✅ convertido / ❌ perdido, de quem está na vez (alterna sozinho). Regras em
 * shared/penalties.ts (5 cobranças, decide antes se não dá mais pra alcançar, morte súbita).
 */
export function registerPenalties(
  app: Express,
  deps: {
    get: () => OverlayState;
    patch: (p: Partial<OverlayState>) => void;
    clock: (op: { action: 'period'; period: 'PEN' }) => void;
  },
) {
  const cur = (): Penalties => deps.get().penalties ?? { active: false, first: 'home', kicks: [] };
  const set = (p: Penalties) => deps.patch({ penalties: p } as Partial<OverlayState>);

  function kick(team: Side | undefined, scored: boolean) {
    const p = cur();
    if (!p.active) return { ok: false, error: 'a disputa de pênaltis não está na tela' };
    const st = penaltyStatus(p);
    if (st.winner) return { ok: false, error: 'a disputa já acabou' };
    set({ ...p, kicks: [...p.kicks, { team: team ?? st.next, scored }] });
    return { ok: true };
  }

  app.get('/api/penalties', (_req, res) => res.json({ ok: true, penalties: cur(), status: penaltyStatus(cur()) }));
  /** começa (zera as cobranças) — quem bate primeiro */
  app.post('/api/penalties/start', (req, res) => {
    const first: Side = req.body?.first === 'away' ? 'away' : 'home';
    deps.clock({ action: 'period', period: 'PEN' });
    set({ active: true, first, kicks: [] });
    res.json({ ok: true });
  });
  app.post('/api/penalties/kick', (req, res) => {
    const team = req.body?.team === 'home' || req.body?.team === 'away' ? (req.body.team as Side) : undefined;
    res.json(kick(team, !!req.body?.scored));
  });
  app.post('/api/penalties/undo', (_req, res) => {
    const p = cur();
    set({ ...p, kicks: p.kicks.slice(0, -1) });
    res.json({ ok: true });
  });
  /** tira/põe na tela sem perder as cobranças */
  app.post('/api/penalties/show', (req, res) => {
    set({ ...cur(), active: req.body?.active !== false });
    res.json({ ok: true });
  });

  return { kick, reset: () => set({ active: false, first: 'home', kicks: [] }) };
}
