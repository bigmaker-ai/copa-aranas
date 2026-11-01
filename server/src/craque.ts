import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { Craque, CraqueCand, OverlayState, Side } from '@aranas/shared';

/**
 * CRAQUE DO JOGO — votação dos comentaristas, no canto da tela.
 *  1) MOSTRAR: entra o selo "CRAQUE DO JOGO" (troféu + Copa Aranãs) com o rodízio de patrocinadores do lado
 *  2) cada voto falado → escolhe o jogador no app: entra o card (foto + nº de votos); voto no mesmo = +1
 *  3) REVELAR: o mais votado ganha a animação do troféu (empate → o operador escolhe quem)
 *  4) ELEITOS: cada revelado fica salvo na lista do jogo (pode ter mais de um craque por jogo) — dá pra
 *     abrir outra votação sem perder os eleitos e mostrar SÓ a animação do troféu de qualquer um depois
 */

const ELEITOS_FILE = path.resolve(process.cwd(), 'craque-eleitos.json');
type Eleito = CraqueCand & { at: number };
export function registerCraque(
  app: Express,
  deps: { get: () => OverlayState; patch: (p: Partial<OverlayState>) => void },
) {
  const vazio = (): Craque => ({ on: false, phase: 'votacao', cands: [], seq: 0, winnerId: '', lastId: '' });
  const cur = (): Craque => deps.get().craque ?? vazio();
  const set = (c: Craque) => deps.patch({ craque: c } as Partial<OverlayState>);
  const idOf = (team: Side, name: string, number?: number) => `${team}-${number ?? ''}-${name}`.toLowerCase().replace(/\s+/g, '_');
  /** o jogo = os dois times + o dia (os eleitos de cada jogo ficam separados) */
  const jogo = () => { const t = deps.get().teams; const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}|${t?.home?.name ?? ''}|${t?.away?.name ?? ''}`; };
  const lerEleitos = (): Record<string, Eleito[]> => { try { return JSON.parse(fs.readFileSync(ELEITOS_FILE, 'utf8')); } catch { return {}; } };
  const eleitos = (): Eleito[] => lerEleitos()[jogo()] ?? [];
  function salvaEleito(c: CraqueCand) {
    const todos = lerEleitos();
    const k = jogo();
    const l = (todos[k] ?? []).filter((x) => x.id !== c.id);
    l.push({ ...c, at: Date.now() });
    todos[k] = l;
    // só os últimos 30 jogos
    const ks = Object.keys(todos);
    for (const old of ks.slice(0, Math.max(0, ks.length - 30))) delete todos[old];
    fs.writeFileSync(ELEITOS_FILE, JSON.stringify(todos, null, 1));
  }

  app.get('/api/craque', (_req, res) => res.json({ ok: true, craque: cur(), eleitos: eleitos() }));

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
    salvaEleito(c.cands.find((x) => x.id === winnerId)!);
    res.json({ ok: true });
  });

  /** zera a votação (nova votação) — os ELEITOS continuam salvos */
  app.post('/api/craque/zerar', (_req, res) => {
    set(vazio());
    res.json({ ok: true });
  });

  /** só a animação do troféu de um eleito (sem a votação) */
  app.post('/api/craque/eleito/mostrar', (req, res) => {
    const e = eleitos().find((x) => x.id === String(req.body?.id ?? ''));
    if (!e) return res.json({ ok: false, error: 'esse craque não está na lista do jogo' });
    const c = cur();
    const { at: _at, ...cand } = e;
    set({ on: true, phase: 'vencedor', cands: [cand], winnerId: e.id, lastId: '', seq: c.seq + 1 });
    res.json({ ok: true });
  });
  /** tira um eleito da lista (eleito por engano) */
  app.post('/api/craque/eleito/apagar', (req, res) => {
    const todos = lerEleitos();
    const k = jogo();
    todos[k] = (todos[k] ?? []).filter((x) => x.id !== String(req.body?.id ?? ''));
    fs.writeFileSync(ELEITOS_FILE, JSON.stringify(todos, null, 1));
    res.json({ ok: true });
  });

  return { reset: () => set(vazio()) };
}
