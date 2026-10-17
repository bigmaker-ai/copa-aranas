import type { Express } from 'express';
import type { Craque, CraqueCand, OverlayState, Side } from '@aranas/shared';

/**
 * CRAQUE DO JOGO — votação dos comentaristas, no canto da tela.
 *  1) MOSTRAR: entra o selo "CRAQUE DO JOGO" (troféu + Copa Aranãs) com o rodízio de patrocinadores do lado
 *  2) cada voto falado → escolhe o jogador no app: entra o card (foto + nº de votos); voto no mesmo = +1
 *  3) REVELAR: o mais votado ganha a animação do troféu (empate → o operador escolhe quem)
 */
export function registerCraque(
  app: Express,
  deps: { get: () => OverlayState; patch: (p: Partial<OverlayState>) => void },
) {
  const vazio = (): Craque => ({ on: false, phase: 'votacao', cands: [], seq: 0, winnerId: '', lastId: '' });
  const cur = (): Craque => deps.get().craque ?? vazio();
  const set = (c: Craque) => deps.patch({ craque: c } as Partial<OverlayState>);
  const idOf = (team: Side, name: string, number?: number) => `${team}-${number ?? ''}-${name}`.toLowerCase().replace(/\s+/g, '_');

  app.get('/api/craque', (_req, res) => res.json({ ok: true, craque: cur() }));

  /** mostrar / esconder o selo (mantém os votos) */
  app.post('/api/craque/mostrar', (req, res) => {
    const c = cur();
    set({ ...c, on: req.body?.on !== false });
    res.json({ ok: true });
  });

  /** +1 voto (jogador novo entra na lista) */
  app.post('/api/craque/voto', (req, res) => {
    const c = cur();
    if (c.phase === 'vencedor') return res.json({ ok: false, error: 'a votação já foi encerrada — zere pra começar outra' });
    const b = req.body ?? {};
    const team: Side = b.team === 'away' ? 'away' : 'home';
    const name = String(b.name ?? '').trim().slice(0, 40);
    if (!name && !b.id) return res.json({ ok: false, error: 'qual jogador?' });
    const number = Number.isFinite(Number(b.number)) && b.number !== null && b.number !== '' ? Number(b.number) : undefined;
    const id = String(b.id || idOf(team, name, number));
    const cands = [...c.cands];
    const i = cands.findIndex((x) => x.id === id);
    if (i >= 0) cands[i] = { ...cands[i], votes: cands[i].votes + 1 };
    else cands.push({ id, name, number, photo: typeof b.photo === 'string' ? b.photo : undefined, team, votes: 1 } as CraqueCand);
    set({ ...c, on: true, cands, lastId: id, seq: c.seq + 1 });
    res.json({ ok: true });
  });

  /** desfaz um voto (errou o jogador) — com 0 votos o card sai */
  app.post('/api/craque/menos', (req, res) => {
    const c = cur();
    if (c.phase === 'vencedor') return res.json({ ok: false, error: 'a votação já foi encerrada' });
    const cands = c.cands.map((x) => (x.id === req.body?.id ? { ...x, votes: x.votes - 1 } : x)).filter((x) => x.votes > 0);
    set({ ...c, cands, lastId: '' });
    res.json({ ok: true });
  });

  /** encerra e revela o vencedor (o mais votado; empate → manda o id de quem o operador escolheu) */
  app.post('/api/craque/revelar', (req, res) => {
    const c = cur();
    if (!c.cands.length) return res.json({ ok: false, error: 'ninguém recebeu voto ainda' });
    let winnerId = String(req.body?.id ?? '');
    if (!winnerId) {
      const max = Math.max(...c.cands.map((x) => x.votes));
      const top = c.cands.filter((x) => x.votes === max);
      if (top.length > 1) return res.json({ ok: false, empate: top.map((x) => ({ id: x.id, name: x.name, votes: x.votes })), error: 'empate — escolha quem é o craque' });
      winnerId = top[0].id;
    }
    if (!c.cands.some((x) => x.id === winnerId)) return res.json({ ok: false, error: 'jogador não está na votação' });
    set({ ...c, on: true, phase: 'vencedor', winnerId, lastId: '', seq: c.seq + 1 });
    res.json({ ok: true });
  });

  /** zera tudo (nova votação) */
  app.post('/api/craque/zerar', (_req, res) => {
    set(vazio());
    res.json({ ok: true });
  });

  return { reset: () => set(vazio()) };
}
