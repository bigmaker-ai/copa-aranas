import type { ClockState, Period } from './state.js';

/**
 * Offset de exibição por fase (ms).
 * Futebol amador / competições brasileiras de base: cada tempo conta do 00:00,
 * então todos os offsets são zero. (Mantido como mapa caso queira mudar depois.)
 */
export const PERIOD_DISPLAY_OFFSET_MS: Record<Period, number> = {
  PRE: 0,
  '1H': 0,
  HT: 0,
  '2H': 0,
  ET1: 0,
  ET2: 0,
  PEN: 0,
  FT: 0,
};

/** Rótulo curto para o placar (1ºT, 2ºT, INT…) */
export const PERIOD_SHORT: Record<Period, string> = {
  PRE: 'PRÉ',
  '1H': '1ºT',
  HT: 'INT',
  '2H': '2ºT',
  ET1: 'PRO 1',
  ET2: 'PRO 2',
  PEN: 'PÊN',
  FT: 'FIM',
};

export const PERIOD_LABEL: Record<Period, string> = {
  PRE: 'PRÉ-JOGO',
  '1H': '1º TEMPO',
  HT: 'INTERVALO',
  '2H': '2º TEMPO',
  ET1: 'PRORROGAÇÃO',
  ET2: 'PRORROGAÇÃO',
  PEN: 'PÊNALTIS',
  FT: 'FIM DE JOGO',
};

/** ms decorridos DENTRO da fase atual, considerando se o relógio está correndo. */
export function elapsedInPeriodMs(clock: ClockState, now: number = Date.now()): number {
  const running = clock.running ? Math.max(0, now - clock.updatedAt) : 0;
  return Math.max(0, clock.baseMs + running);
}

/** ms totais para exibição (com o offset da fase). */
export function displayMs(clock: ClockState, now: number = Date.now()): number {
  return PERIOD_DISPLAY_OFFSET_MS[clock.period] + elapsedInPeriodMs(clock, now);
}

/** "MM:SS" a partir de ms. */
export function formatClock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/* ─── Transições (o servidor aplica; o painel só dispara a ação) ─── */

export function clockStart(clock: ClockState, now: number = Date.now()): ClockState {
  if (clock.running) return clock;
  return { ...clock, running: true, updatedAt: now };
}

export function clockPause(clock: ClockState, now: number = Date.now()): ClockState {
  if (!clock.running) return clock;
  return { ...clock, running: false, baseMs: elapsedInPeriodMs(clock, now), updatedAt: now };
}

/** Define o decorrido da fase (ex: operador corrige para 42:00). */
export function clockSet(clock: ClockState, ms: number, now: number = Date.now()): ClockState {
  return { ...clock, baseMs: Math.max(0, ms), updatedAt: now };
}

/** Troca de fase. Por padrão zera o decorrido da nova fase. */
export function clockSetPeriod(
  clock: ClockState,
  period: Period,
  now: number = Date.now(),
): ClockState {
  return { ...clock, period, baseMs: 0, updatedAt: now, running: false, stoppageMin: 0 };
}
