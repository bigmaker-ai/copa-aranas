import type { OverlayState, Period, Side, StatePatch } from './state.js';

/**
 * PROTOCOLO WEBSOCKET
 * -------------------------------------------------------------
 * Um único socket em ws://localhost:PORT/ws.
 * Toda mensagem é um JSON com o campo `type` (discriminante).
 *
 * Papéis:
 *  - "overlay"  -> Browser Source do OBS. Só RECEBE (state:snapshot, cue).
 *  - "control"  -> painel do operador. ENVIA patches/cues, RECEBE snapshots.
 *
 * DUAS naturezas de dado:
 *  1. ESTADO (persistente): placar, nomes, relógio, visibilidade, escalação.
 *     Fluxo: control -> {state:patch} -> server faz merge, rev++ -> broadcast {state:snapshot}.
 *     O overlay renderiza a partir do snapshot (via inputProps do Player).
 *  2. CUE (efêmero): "toque a vinheta de gol agora".
 *     Fluxo: control -> {cue} -> server RELAY -> {cue} para todos os overlays.
 *     O overlay reage controlando o playerRef (seekTo(0) + play()).
 *     Cues que têm efeito persistente (mostrar/esconder placar) também
 *     atualizam `visibility` no estado, para sobreviver a refresh do OBS.
 */

export type Role = 'overlay' | 'control';

/* ───────────────────────── CUES (efêmeros) ───────────────────────── */

export type Cue =
  | { name: 'scoreboard:show' }
  | { name: 'scoreboard:hide' }
  | { name: 'clock:show' }
  | { name: 'clock:hide' }
  | { name: 'center:score' }
  | { name: 'center:sponsor' }
  | { name: 'sponsor:flash' } // força já uma aparição do rodízio de patrocínio
  | { name: 'nameSwap:flash' } // força já a troca nome -> cidade
  | { name: 'lineup:show'; team: Side }
  | { name: 'lineup:hide' }
  | { name: 'lowerThird:show'; title: string; subtitle?: string }
  | { name: 'lowerThird:hide' }
  | { name: 'goal'; team: Side; player?: string; assist?: string }
  /** reservas de um time no rodapé (1 min depois do início) */
  | { name: 'bench'; team: Side }
  /** autor do gol (entra uns minutos depois do gol, fora do replay) */
  | { name: 'scorer'; team: Side; player: string; number?: number; photo?: string; minute?: string; found: boolean }
  | { name: 'card'; team: Side; player?: string; card: 'yellow' | 'red'; number?: number; photo?: string }
  | {
      name: 'sub';
      team: Side;
      playerIn: string;
      playerOut: string;
      numberIn?: number;
      numberOut?: number;
      photoIn?: string;
      photoOut?: string;
    }
  | { name: 'period'; kind: PeriodMoment } // tela de COMEÇA O JOGO / INTERVALO / 2º TEMPO / FIM DE JOGO
  | { name: 'replayWipe' }
  | { name: 'replay:enter' } // entra no replay: wipe + liga o selo de canto
  | { name: 'replay:seam' } // troca de take dentro do mesmo replay: só o wipe
  | { name: 'replay:exit' } // volta ao vivo: wipe + desliga o selo
  | { name: 'hl:enter' } // melhores momentos entrando: vinheta "MELHORES MOMENTOS" (cobre o corte)
  | { name: 'hl:exit' } // melhores momentos saindo: a mesma vinheta
  /** tabela ao vivo: entra na ordem antiga e o time `mover` sobe pra posição nova */
  | { name: 'table'; title: string; before: TableRow[]; after: TableRow[]; mover?: number }
  /** MATA-MATA: o chaveamento (quartas → semi → final) com placares e quem passou */
  | { name: 'bracket'; title: string; fases: BracketFase[] }
  /** CAMPEÃO da Copa: tela cheia com escudo do time + troféu + papel picado (~13 s) */
  | { name: 'champion'; team: Side }
  /** corta a animação de campeão / prêmio que estiver no ar (sai com a animação de saída) */
  | { name: 'premios:off' }
  /** PRÊMIOS da Copa (sem votação: o operador escolhe quem é) — tela cheia ~11 s; serve pra qualquer time */
  | { name: 'award'; kind: AwardKind; person: string; photo?: string; number?: number; teamName: string; teamLogo?: string; teamColor?: string; detail?: string }
  /** gol em outro jogo do dia: bolinha embaixo + placar daquele jogo */
  | { name: 'otherGoal'; home: string; away: string; homeShort?: string; awayShort?: string; homeLogo?: string; awayLogo?: string; homeScore: number; awayScore: number; side: Side };

/** prêmios individuais da Copa */
export type AwardKind = 'mvp' | 'goleiro' | 'artilheiro' | 'tecnico' | 'revelacao';

/** um time no chaveamento do mata-mata */
export interface BracketTeam { name: string; short?: string; logo?: string; score?: number | null; win?: boolean }
/** um jogo do mata-mata (`quando` = "DOM 01/11 · 16:00" se ainda não acabou) */
export interface BracketJogo { home: BracketTeam; away: BracketTeam; quando?: string; fim: boolean; aoVivo?: boolean; penaltis?: boolean }
export interface BracketFase { nome: string; jogos: BracketJogo[] }

/** uma linha da tabela (classificação) */
export interface TableRow {
  id: number;
  name: string;
  short?: string;
  logo?: string;
  pts: number;
  j: number;
  v: number;
  sg: number;
  /** jogando agora (placar ao vivo entrou na conta) */
  live?: boolean;
}

export type CueName = Cue['name'];

/* ─────────────── MOMENTOS DO JOGO (pacotes de ações) ─────────────── */

export type PeriodMoment = 'kickoff' | 'halftime' | 'second_half' | 'fulltime';

/**
 * Um acontecimento do jogo. O servidor transforma cada um num PACOTE de ações
 * (ex: intervalo = pausa o relógio + tela "INTERVALO" com o placar + placar sai).
 * Vem do botão do operador ou de uma SUGESTÃO do ouvinte do narrador (confirmada).
 */
export type MatchEvent =
  | { kind: PeriodMoment }
  | { kind: 'goal'; team: Side; player?: string; number?: number }
  /** o árbitro anulou o gol: tira 1 do placar desse time */
  | { kind: 'goal_cancel'; team: Side }
  /** cobrança na disputa de pênaltis (team ausente = quem está na vez) */
  | { kind: 'pen_kick'; team?: Side; scored: boolean }
  | { kind: 'card'; team: Side; card: 'yellow' | 'red'; player?: string; number?: number }
  | { kind: 'sub'; team: Side; playerIn?: string; numberIn?: number; playerOut?: string; numberOut?: number }
  | { kind: 'lineup'; team: Side };

/** sugestão do ouvinte do narrador, esperando o operador confirmar */
export interface Suggestion {
  id: string;
  event: MatchEvent;
  /** texto pronto pro botão (ex: "⚽ GOL do Aranãs — 9 Cauê") */
  label: string;
  /** o trecho que o narrador falou */
  heard: string;
  createdAt: number;
  /** epoch ms em que vai sozinha pro ar (modo automático) — null = só confirmando */
  autoAt: number | null;
}

export interface NarradorStatus {
  running: boolean;
  /** de onde vem o áudio (nome do microfone ou arquivo de teste) */
  source: string;
  /** motor usado no último trecho: groq (nuvem grátis) ou local */
  engine: string;
  error: string;
  /** contadores pro limite do plano grátis do Groq */
  groqReqLastMin: number;
  groqAudioSecLastHour: number;
  /** tipos de evento que vão sozinhos (com alguns segundos pra cancelar) */
  auto: Partial<Record<MatchEvent['kind'], boolean>>;
}

/* ─────────────────────── AÇÕES DO CRONÔMETRO ─────────────────────── */

export type ClockAction =
  | { action: 'start' }
  | { action: 'pause' }
  | { action: 'set'; ms: number } // decorrido da fase atual
  | { action: 'period'; period: Period }
  | { action: 'stoppage'; minutes: number };

/* ─────────────── IMPORTAÇÃO DO GOOGLE SHEETS ─────────────── */

export type ImportPart = 'config' | 'lineup:home' | 'lineup:away';

export interface ImportSummary {
  competition?: string;
  home?: { name: string; players: number };
  away?: { name: string; players: number };
}

/* ─────────────── REPLAY STUDIO (espelho em tempo real) ─────────────── */

/**
 * O que o Replay Studio (/replay-studio) está mostrando AGORA. A página de saída
 * (/replay-out, fonte navegador no OBS) copia isto quadro a quadro.
 * `t` = posição (s) no momento do envio; tocando, a saída anda `rate` por segundo a partir dali.
 */
export interface StudioState {
  /** id do clipe (rota /studio-media/:id) ou null = tela preta */
  clip: string | null;
  t: number;
  paused: boolean;
  /** 1 = normal, 0.5 = câmera lenta ½x… (0.1–2) */
  rate: number;
  /** zoom: s = escala (1 = sem zoom), x/y = centro da janela visível (0–1) */
  zoom: { s: number; x: number; y: number };
  /** zoom anda suave (true) ou corta seco */
  smooth: boolean;
  /** som na saída: 'off' mudo · 'normal' só em velocidade 1x · 'on' sempre */
  audio: 'off' | 'normal' | 'on';
  /** linha de impedimento (desenhada por cima do vídeo — ver server/public/offside.js) */
  lines?: StudioLines;
}

/**
 * Linha de impedimento pelo método do ponto de fuga. Coordenadas em vídeo normalizado (0–1).
 * `ref` = 2 linhas do campo paralelas à linha de fundo (4 pontos: A0, A1, B0, B1).
 * `marks` = pé de cada jogador marcado. A saída só mostra com o vídeo PAUSADO.
 */
export interface StudioLines {
  show: boolean;
  ref: Array<[number, number]>;
  marks: Array<{ x: number; y: number; role: 'def' | 'atk' }>;
  /** pinta a faixa entre o último defensor e o atacante */
  band: boolean;
  /** opcional: ponto na lateral do outro lado — as linhas param ali (senão vão até a borda) */
  limit?: [number, number] | null;
}

/* ─────────────────── CLIENTE -> SERVIDOR ─────────────────── */

export type InboundMessage =
  | { type: 'hello'; role: Role; label?: string }
  | { type: 'state:request' } // pede snapshot completo
  | { type: 'state:patch'; patch: StatePatch }
  | { type: 'score'; team: Side; delta?: number; value?: number } // atalho p/ placar
  | { type: 'clock'; op: ClockAction }
  | { type: 'cue'; cue: Cue }
  | { type: 'sheets:import'; parts?: ImportPart[] }
  | { type: 'studio:sub' } // quero receber o estado do Replay Studio (saída / outro Studio)
  | { type: 'studio'; s: StudioState } // o Studio mudou algo -> repassa pra quem assinou
  /* ── intercom (celulares da equipe): WebRTC de áudio, o servidor só repassa a negociação ── */
  | { type: 'ic:join'; name: string; posto?: string }
  | { type: 'ic:leave' }
  | { type: 'ic:signal'; to: string; data: unknown }
  | { type: 'ic:talk'; on: boolean; to?: string } // to = falando só com essa pessoa
  /* ── câmera de celular → OBS (WebRTC de vídeo; o servidor só repassa a negociação) ── */
  | { type: 'cel:pub'; cam: string } // o celular avisa: "eu sou a câmera X"
  | { type: 'cel:sub'; cam: string } // a tela dentro do OBS: "quero a imagem da câmera X"
  | { type: 'cel:signal'; to: string; data: unknown };

/* ─────────────────── SERVIDOR -> CLIENTE ─────────────────── */

export type OutboundMessage =
  | { type: 'state:snapshot'; state: OverlayState }
  | { type: 'cue'; cue: Cue; id: string; ts: number } // ts = Date.now() do servidor
  | { type: 'sheets:result'; ok: boolean; error?: string; summary?: ImportSummary }
  | { type: 'clients'; overlay: number; control: number }
  | { type: 'studio'; s: StudioState }
  | { type: 'ic:hello'; id: string }
  | { type: 'ic:peers'; peers: IntercomPeer[] }
  | { type: 'ic:signal'; from: string; data: unknown }
  | { type: 'atem'; status: AtemStatusMsg }
  | { type: 'cel:viewer'; viewer: string } // pro celular: uma tela do OBS quer a imagem → mande a oferta
  | { type: 'cel:signal'; from: string; data: unknown }
  | {
      type: 'narrador';
      status: NarradorStatus;
      suggestions: Suggestion[];
      /** últimas frases ouvidas (mais recente no fim) */
      heard: Array<{ t: number; text: string; engine: string; did?: string[] }>;
    }
  | { type: 'error'; message: string };

/* ─────────────────────── helpers de tipo ─────────────────────── */

export function isInbound(msg: unknown): msg is InboundMessage {
  return !!msg && typeof msg === 'object' && typeof (msg as any).type === 'string';
}

/* ─────────────── celulares da equipe ─────────────── */

export interface IntercomPeer {
  id: string;
  name: string;
  posto?: string;
  talking: boolean;
  /** falando só com essa pessoa (id) — sem = com todo mundo */
  to?: string;
}

/** mesa de corte (ATEM): o que está no ar, pra luz de "no ar" dos celulares */
export interface AtemStatusMsg {
  ip: string;
  connected: boolean;
  model: string;
  program: number | null;
  preview: number | null;
  inputs: Array<{ id: number; name: string; short: string }>;
  error: string;
}
