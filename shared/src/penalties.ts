import type { Side } from './state.js';

/** uma cobrança da disputa de pênaltis */
export interface PenaltyKick {
  team: Side;
  scored: boolean;
  player?: string;
}

/** disputa de pênaltis (placar próprio, embaixo da tela) */
export interface Penalties {
  /** na tela agora */
  active: boolean;
  /** quem bateu primeiro */
  first: Side;
  kicks: PenaltyKick[];
}

export interface PenaltyStatus {
  /** quem bate agora */
  next: Side;
  score: Record<Side, number>;
  taken: Record<Side, number>;
  /** cobranças por time mostradas (5, ou mais na morte súbita) */
  slots: number;
  /** já decidiu? quem venceu */
  winner: Side | null;
  suddenDeath: boolean;
}

const other = (s: Side): Side => (s === 'home' ? 'away' : 'home');

/**
 * Regras da disputa: 5 cobranças alternadas; acaba antes se um time não alcança mais o outro;
 * empatou nas 5 → morte súbita (uma de cada, quem errar e o outro acertar perde).
 */
export function penaltyStatus(p: Penalties | undefined | null): PenaltyStatus {
  const first = p?.first ?? 'home';
  const kicks = p?.kicks ?? [];
  const score = { home: 0, away: 0 } as Record<Side, number>;
  const taken = { home: 0, away: 0 } as Record<Side, number>;
  let winner: Side | null = null;
  for (const k of kicks) {
    taken[k.team]++;
    if (k.scored) score[k.team]++;
    if (winner) continue;
    const a = first, b = other(first);
    if (taken[a] <= 5 && taken[b] <= 5) {
      // ainda nas 5: dá pra decidir antes (o outro não alcança mais)
      const leftA = 5 - taken[a], leftB = 5 - taken[b];
      if (score[a] > score[b] + leftB) winner = a;
      else if (score[b] > score[a] + leftA) winner = b;
    }
    // morte súbita: depois que os dois bateram o mesmo número (≥ 5), quem fez mais venceu
    if (!winner && taken[a] === taken[b] && taken[a] >= 5 && score[a] !== score[b]) winner = score[a] > score[b] ? a : b;
  }
  const n = kicks.length;
  const next: Side = n % 2 === 0 ? first : other(first);
  const most = Math.max(taken.home, taken.away);
  return {
    next,
    score,
    taken,
    slots: Math.max(5, most + (winner ? 0 : most >= 5 && taken.home === taken.away ? 1 : 0)),
    winner,
    suddenDeath: Math.min(taken.home, taken.away) >= 5,
  };
}
