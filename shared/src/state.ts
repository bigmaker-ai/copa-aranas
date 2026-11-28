/**
 * ESTADO CANÔNICO DO OVERLAY
 * -------------------------------------------------------------
 * O servidor mantém UMA instância deste objeto na memória (a "fonte da verdade").
 * O painel de controle envia patches; o servidor faz merge, incrementa `rev`
 * e transmite um snapshot completo para todos os overlays conectados.
 *
 * Regras de ouro:
 *  - Tudo que precisa SOBREVIVER a um refresh do Browser Source do OBS mora aqui.
 *  - Animações efêmeras (vinheta de gol, etc.) NÃO moram aqui — são "cues"
 *    (ver messages.ts). O estado guarda só o resultado persistente (ex: visibilidade).
 *  - O cronômetro é guardado como âncora + timestamp para não precisar
 *    transmitir 60 vezes por segundo (ver clock.ts).
 */

export type Side = 'home' | 'away';

export type Position = 'GK' | 'DF' | 'MF' | 'FW';

/** Fases da partida. O offset de exibição (2T começa em 45:00) vem de clock.ts */
export type Period =
  | 'PRE' // pré-jogo
  | '1H' // 1º tempo
  | 'HT' // intervalo
  | '2H' // 2º tempo
  | 'ET1' // prorrogação 1
  | 'ET2' // prorrogação 2
  | 'PEN' // pênaltis
  | 'FT'; // fim de jogo

export interface TeamInfo {
  id: string;
  /** Nome completo exibido no placar expandido / escalação */
  name: string;
  /** Sigla de 3 letras para o placar compacto (ex: "ARA") */
  shortName: string;
  /** Cidade/UF exibida como subtítulo no placar oficial (ex: "CAPELINHA-MG") */
  city?: string;
  /** Cor primária (hex) — usada em faixas/realces do placar */
  color: string;
  /** Cor secundária (hex) — texto sobre a cor primária */
  secondaryColor: string;
  /** URL do escudo (PNG com transparência). Pode ser caminho local servido pelo overlay. */
  logoUrl?: string;
  /** Multiplicador do tamanho do escudo no placar (1 = padrão). Útil quando a logo vem pequena. */
  logoScale?: number;
  /** elenco do time em rosters.json (fotos/números) — preenchido ao configurar o jogo pelo iFut */
  slug?: string;
}

export interface Player {
  number: number;
  name: string;
  position: Position;
  /** true = titular, false = banco */
  starter: boolean;
  captain?: boolean;
}

export interface Lineup {
  /** Ex: "4-3-3" */
  formation: string;
  coach: string;
  players: Player[];
}

export interface ClockState {
  period: Period;
  running: boolean;
  /** Milissegundos decorridos DENTRO da fase atual, no instante `updatedAt` */
  baseMs: number;
  /** epoch ms — quando `baseMs` foi fixado pela última vez */
  updatedAt: number;
  /** Minutos de acréscimo exibidos (+3). 0 = não exibir */
  stoppageMin: number;
}

export interface Visibility {
  scoreboard: boolean;
  clock: boolean;
  /** Centro do placar: números do jogo ou logo de patrocinador */
  centerMode: 'score' | 'sponsor';
  /** Coluna dos nomes: nome do time ou cidade do time (rodízio) */
  nameMode: 'name' | 'city';
  /** Qual escalação está no ar, ou null */
  lineup: Side | null;
  lowerThird: boolean;
}

export interface LowerThird {
  title: string;
  subtitle?: string;
}

/* ─────────────── ESCALAÇÃO TELA CHEIA (lineup board) ─────────────── */

export interface LineupSlot {
  number: number;
  /** nome curto exibido no card */
  name: string;
  /** URL da foto (servida pelo overlay, ex: /players/aranas/9.png) */
  photo?: string;
}

/** Membro da comissão técnica (técnico, auxiliar, preparador, etc). */
export interface StaffMember {
  /** nome curto exibido */
  name: string;
  /** função, se conhecida (ex: "TÉCNICO", "AUXILIAR"). Vazio = sem rótulo. */
  role?: string;
  photo?: string;
}

/** Estado do gráfico de escalação em tela cheia (rota ?view=lineup). */
export interface LineupBoard {
  visible: boolean;
  /**
   * Passo do "slide" que o operador avança:
   *  0 = nada · 1 = campo + cabeçalho + comissão técnica + reservas ·
   *  2..(1+N) = revela o titular 1..N (na ordem do array `starters`)
   */
  step: number;
  /** de qual lado essa escalação é (casa/visitante) */
  side?: Side;
  teamSlug: string;
  teamName: string;
  teamCity: string;
  teamLogoUrl?: string;
  /** Ex: "4-2-3-1" — define o posicionamento no campo */
  formation: string;
  /** técnico principal (retrocompat — = staff[0] quando há comissão) */
  coachName: string;
  coachPhoto?: string;
  /** comissão técnica completa (técnico + auxiliares); técnico é o 1º */
  staff?: StaffMember[];
  /** 11 titulares em ordem de formação: GK, depois defesa→ataque, esq→dir */
  starters: LineupSlot[];
  /** reservas exibidos na coluna (até ~12) */
  reserves: LineupSlot[];
}

/**
 * Um "take" de replay pronto pra ir ao ar: um arquivo de vídeo no disco do PC.
 * Vem do Replay Buffer do OBS (`kind: 'buffer'`, o lance que acabou de acontecer no
 * programa) ou da gravação de uma câmera independente (`kind: 'cam'`, ex: o
 * cinegrafista com o celular). O operador escolhe um ou vários pra tocar em sequência.
 */
export interface ReplayTake {
  id: string;
  /** caminho absoluto do arquivo no PC do OBS */
  path: string;
  /** rótulo curto exibido no painel (ex: "Lance 3", "Cinegrafista") */
  label: string;
  /** de qual câmera veio (quando kind = 'cam') */
  camId?: string;
  kind: 'buffer' | 'cam';
  /** epoch ms de quando foi gravado */
  createdAt: number;
  /** ainda gravando? (câmera com o REC ligado — o arquivo fecha no "parar") */
  recording?: boolean;
  /** cena/fonte do OBS onde ESTE take deve tocar (vazio = a padrão do replay) */
  playScene?: string;
  playSource?: string;
  /** URL de uma miniatura (um frame) — servida pelo servidor */
  thumb?: string;
}

/** um gol do jogo: quem fez (se se sabe) e em que minuto */
export interface GoalEntry {
  team: Side;
  player?: string;
  number?: number;
  /** "23'" */
  minute: string;
  /** em que tempo foi ('1H' 1º tempo, '2H' 2º tempo, 'ET1'/'ET2' prorrogação) */
  period?: string;
}

/** Estado do replay: selo de canto + a "sala de edição" leve (takes + fila). */
export interface Replay {
  active: boolean;
  /** texto do selo (ex: "REPLAY", "MELHOR MOMENTO") */
  label: string;
  /** takes disponíveis, mais recente primeiro (limite ~20) */
  takes: ReplayTake[];
  /** ids dos takes na ordem em que vão ao ar quando se toca "a fila" */
  queue: string[];
  /** velocidade do último replay colocado no ar: 100 = normal, 50 = ½x, 25 = ¼x */
  speed: number;
  /** id do take tocando agora (null = nenhum) */
  nowPlaying?: string | null;
}

/** Arbitragem exibida em tela cheia (rota ?view=referee). */
export interface Referee {
  visible: boolean;
  /** árbitro principal */
  main: string;
  assistant1: string;
  assistant2: string;
  /** 4º árbitro (opcional) */
  fourth: string;
}

/** Uma logo de patrocinador disponível para o rodízio no centro do placar. */
export interface SponsorSlot {
  /** URL da imagem (servida pelo overlay, ex: /sponsors/xxx.png) */
  url: string;
  /** Nome legível (para a lista do painel) */
  name: string;
  /** Tom predominante da logo -> define a cor do card atrás dela no placar */
  tone: 'light' | 'dark';
  /** Entra no sorteio? (o operador pode desligar logos que ficaram ruins) */
  enabled: boolean;
}

/** Rodízio automático de logos de patrocinador no centro do placar. */
export interface SponsorRotation {
  enabled: boolean;
  /** Segundos entre uma aparição e a próxima */
  intervalSec: number;
  /** Segundos que cada logo fica no ar */
  holdSec: number;
  slots: SponsorSlot[];
}

/** Rodízio nome do time ⇄ cidade do time na coluna dos nomes. */
export interface NameSwap {
  enabled: boolean;
  /** Segundos com o nome antes de trocar pela cidade */
  intervalSec: number;
  /** Segundos que a cidade fica antes de voltar pro nome */
  holdSec: number;
}

/** quem ganhou um prêmio da Copa (o que vai pra animação) */
export interface AwardPick {
  person: string;
  photo?: string;
  number?: number;
  teamName: string;
  teamSlug?: string;
  teamLogo?: string;
  detail?: string;
}

export interface OverlayState {
  /** Revisão monotônica — incrementada pelo servidor a cada alteração */
  rev: number;
  /** Nome da competição exibido no placar (ex: "COPA ARANÃS") */
  competition: string;
  /** Temporada/ano exibido em verde no cabeçalho (ex: "2026") */
  season: string;
  /** Texto do patrocinador exibido no cabeçalho (fallback se não houver logo) */
  sponsorName: string;
  /** Logo do patrocinador (branca) exibida no cabeçalho do placar */
  sponsorLogoUrl?: string;
  /** URL do brasão da competição (para vinhetas/aberturas) */
  competitionLogoUrl?: string;
  /** Logo de patrocinador (upload manual) exibida no centro quando centerMode = 'sponsor' */
  centerSponsorUrl?: string;
  /** Escala do bloco do placar no overlay (1 = tamanho de projeto). Ajustável ao vivo. */
  scoreboardScale: number;
  /** Logo que o rodízio automático está exibindo agora (null = nenhuma) */
  activeSponsor?: { url: string; tone: 'light' | 'dark' } | null;
  /** Config do rodízio de logos de patrocinador */
  sponsorRotation: SponsorRotation;
  /** Config do rodízio nome ⇄ cidade */
  nameSwap: NameSwap;
  teams: Record<Side, TeamInfo>;
  score: Record<Side, number>;
  clock: ClockState;
  lineups: Record<Side, Lineup>;
  /** gráfico de escalação em tela cheia (independente do placar) — a que está ATIVA */
  lineupBoard: LineupBoard;
  /** escalações prontas das duas equipes; `lineupBoard` é uma cópia da ativa */
  lineupStore?: Partial<Record<Side, LineupBoard>>;
  /** arbitragem em tela cheia */
  referee?: Referee;
  /** replay em andamento (selo de canto) */
  replay?: Replay;
  /** gols do jogo (nome + minuto) — aparecem na tela grande de intervalo / fim de jogo */
  goalsLog?: GoalEntry[];
  /** disputa de pênaltis (placar próprio) */
  penalties?: import('./penalties.js').Penalties;
  /** CRAQUE DO JOGO: votação dos comentaristas no canto da tela + revelação do vencedor */
  craque?: Craque;
  /** MARCA D'ÁGUA no canto superior direito durante o jogo (padrão: logo da Copa) — sem config = ligada */
  marca?: { on: boolean; url: string; size: number; opacity: number };
  /** PRÊMIOS DA COPA: quem ganhou cada prêmio (escolhido na ⚙ da aba Prêmios) — null = sem escolher */
  premios?: Partial<Record<import('./messages.js').AwardKind, AwardPick | null>>;
  /** BOLINHA DOS PATROCINADORES no canto inferior esquerdo (logos do rodízio em loop) — sem config = desligada */
  bolha?: { on: boolean; every: number; size: number };
  /** TELA DIVIDIDA no ar (jogo + drone/celular): o overlay ?view=split anima molduras e títulos */
  split?: { on: boolean; label: string; kind: 'drone' | 'cel'; at: number };
  /** BATE-PAPO / ENTREVISTA no ar (2 ou 3 imagens): as janelas (px na tela 1920×1080) pras molduras */
  bate?: { on: boolean; rects: Array<{ x: number; y: number; w: number; h: number }>; at: number };
  /** MASCOTE: animação sem fundo (WebM transparente servido pelo :4000) que toca uma vez por cima do jogo */
  mascote?: { id: string; url: string; at: number; dur: number } | null;
  /** COMENTÁRIOS DO YOUTUBE: os últimos (o overlay anima os que chegam); modo 'canto' = pequenos na tela do jogo */
  ytchat?: { modo: 'off' | 'canto'; msgs: Array<{ id: string; autor: string; texto: string; foto?: string; at: number; super?: string }> };
  /** TARJAS da aba Overlays: nome de quem aparece, @instagram… (várias ao mesmo tempo não; uma por vez) */
  tarja?: { on: boolean; titulo: string; sub?: string; tipo: 'nome' | 'instagram' | 'texto'; at: number } | null;
  /** jogo configurado pelo calendário do iFut (rodada, estádio, horário) */
  match?: MatchInfo;
  visibility: Visibility;
  lowerThird: LowerThird;
}

/** Patch parcial e recursivo aplicado sobre o estado (deep-merge). */
export type StatePatch = DeepPartial<Omit<OverlayState, 'rev'>>;

export type DeepPartial<T> = T extends (infer U)[]
  ? U[] // arrays são substituídos por completo, não mesclados item a item
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** o confronto escolhido no calendário do campeonato (iFut) */
export interface MatchInfo {
  ifutId: number;
  /** ISO, com fuso */
  date: string;
  round: string;
  field: string;
  homeName: string;
  awayName: string;
}

/* ─────────────── CRAQUE DO JOGO ─────────────── */
export interface CraqueCand {
  id: string;
  name: string;
  number?: number;
  /** foto do cadastro (/players/…) */
  photo?: string;
  team: Side;
  votes: number;
}
export interface Craque {
  /** na tela */
  on: boolean;
  /** votando → vencedor revelado */
  phase: 'votacao' | 'vencedor';
  cands: CraqueCand[];
  winnerId?: string;
  /** o último que ganhou voto (o card dele pulsa "+1") */
  lastId?: string;
  /** muda a cada voto (anima o +1 mesmo no mesmo jogador) */
  seq: number;
}
