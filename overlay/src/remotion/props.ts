import type { ClockState, Lineup, Side, TeamInfo } from '@aranas/shared';

// Obs: `type` (não `interface`) para satisfazer o constraint `Record<string, unknown>`
// que o Remotion exige nos props de <Composition> / <Player>.

export type ScoreboardProps = {
  competition: string;
  season: string;
  sponsorName: string;
  sponsorLogo?: string;

  homeName: string;
  awayName: string;
  /** SIGLA do time (TeamInfo.shortName) — é o que o placar mostra; sem ela, 3 letras do nome */
  homeShort?: string;
  awayShort?: string;
  homeCity?: string;
  awayCity?: string;
  /** cor do time — usada na cidade quando o rodízio está ligado */
  homeColor?: string;
  awayColor?: string;
  homeScore: number;
  awayScore: number;
  homeLogo?: string;
  awayLogo?: string;
  homeLogoScale?: number;
  awayLogoScale?: number;

  /** cronômetro já formatado */
  time: string;
  period: string;
  /** minutos de acréscimo (0 = não exibe) */
  stoppage?: number;
  showClock?: boolean;

  centerMode?: 'score' | 'sponsor';
  centerSponsorUrl?: string;
  /** card atrás da logo central: claro, escuro ou nenhum (upload manual) */
  centerSponsorTone?: 'light' | 'dark' | 'none';

  /** rodízio nome<->cidade ligado? e qual está no ar agora */
  nameSwap?: boolean;
  nameMode?: 'name' | 'city';

  /** posição/escala do bloco (padrão: canto superior esquerdo, ~0.8) */
  offsetX?: number;
  offsetY?: number;
  scale?: number;
};

export type GameClockProps = {
  clock: ClockState;
  /** epoch ms de referência — o Player recebe via inputProps a cada tick local */
  now: number;
};

export type LineupProps = {
  team: TeamInfo;
  lineup: Lineup;
  side: Side;
};

export type GoalStingerProps = {
  team: TeamInfo;
  player?: string;
  assist?: string;
  /** placar novo já formatado (ex.: "2 - 1") — piscado no fim da animação */
  score?: string;
  /** âncora/escala do placar (versão antiga, não usado mais) */
  offsetX?: number;
  offsetY?: number;
  scale?: number;
  /** quem fez (o número desse lado pula no placar) + o placar novo */
  side?: 'home' | 'away';
  homeShort?: string;
  awayShort?: string;
  homeScore?: number;
  awayScore?: number;
  /** logo sorteada: depois do gol o card vira a barra OFERECIMENTO com ela */
  sponsor?: { url: string; tone: 'light' | 'dark' };
};

export type LowerThirdProps = {
  title: string;
  subtitle?: string;
  accentColor: string;
};
