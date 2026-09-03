/**
 * O CAMPO é a régua de tudo.
 *  - marcações e jogadores são definidos em coords NORMALIZADAS  [nx 0..1 largura] × [ny 0..1 comprimento]
 *    (ny = 0 → gol adversário/topo LONGE ; ny = 1 → gol do goleiro/base PERTO)
 *  - `projectField()` aplica UMA perspectiva suave (trapézio) a qualquer ponto
 *  - jogadores NÃO herdam a perspectiva: só posição; os cards têm tamanho ~uniforme (legibilidade > realismo)
 */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export interface FieldScreen {
  cx: number;
  topY: number;
  botY: number;
  topHalfW: number;
  botHalfW: number;
  perspPow: number;
}

/** perspectiva suave, campo mais alto na composição, mais largura útil */
export const FIELD_SCREEN: FieldScreen = {
  cx: 1096,
  topY: 316,
  botY: 1004,
  topHalfW: 430,
  botHalfW: 656,
  perspPow: 0.96,
};

export interface P2 {
  x: number;
  y: number;
}

export function projectField(nx: number, ny: number, S: FieldScreen = FIELD_SCREEN): P2 {
  const t = Math.pow(clamp(ny, 0, 1), S.perspPow);
  const y = lerp(S.topY, S.botY, t);
  const halfW = lerp(S.topHalfW, S.botHalfW, t);
  return { x: S.cx + (nx - 0.5) * 2 * halfW, y };
}

const projMany = (pts: Array<[number, number]>, S?: FieldScreen) =>
  pts.map(([nx, ny]) => projectField(nx, ny, S));

/* proporções (frações reais 105×68) — grandes áreas mais fechadas p/ o gráfico */
const BOX_D = 16.5 / 105;
const BOX_HW = 0.188; // grande área um pouco mais estreita (pedido do cliente, −6%)
const GOAL_D = 5.5 / 105;
const GOAL_HW = 0.088;
const PEN_SPOT = 11 / 105;
const R_WID = (9.15 / 68) * 1.14; // círculo/arco um pouco maiores
const R_LEN = (9.15 / 105) * 1.14;
const CORNER = 1 / 68;

function ellipsePts(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  a0: number,
  a1: number,
  n = 40,
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return out;
}

export interface Marking {
  pts: P2[];
  closed: boolean;
}

export function fieldMarkings(S: FieldScreen = FIELD_SCREEN): Marking[] {
  const m: Marking[] = [];
  const poly = (pts: Array<[number, number]>, closed = true) => m.push({ pts: projMany(pts, S), closed });
  const line = (pts: Array<[number, number]>) => m.push({ pts: projMany(pts, S), closed: false });

  poly([
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ]);
  line([
    [0, 0.5],
    [1, 0.5],
  ]);
  line(ellipsePts(0.5, 0.5, R_WID, R_LEN, 0, Math.PI * 2, 48));
  poly(ellipsePts(0.5, 0.5, 0.006, 0.004, 0, Math.PI * 2, 10));

  for (const near of [false, true]) {
    const f = (d: number) => (near ? 1 - d : d);
    poly([
      [0.5 - BOX_HW, f(0)],
      [0.5 + BOX_HW, f(0)],
      [0.5 + BOX_HW, f(BOX_D)],
      [0.5 - BOX_HW, f(BOX_D)],
    ]);
    poly([
      [0.5 - GOAL_HW, f(0)],
      [0.5 + GOAL_HW, f(0)],
      [0.5 + GOAL_HW, f(GOAL_D)],
      [0.5 - GOAL_HW, f(GOAL_D)],
    ]);
    poly(ellipsePts(0.5, f(PEN_SPOT), 0.006, 0.004, 0, Math.PI * 2, 10));

    // meia-lua: arco de raio R centrado na marca do pênalti, só a parte FORA da grande área
    const spotY = f(PEN_SPOT);
    const boxEdgeY = f(BOX_D);
    const dy = Math.abs(boxEdgeY - spotY) / R_LEN;
    const half = Math.acos(clamp(dy, 0, 1));
    const base = near ? -Math.PI / 2 : Math.PI / 2; // bojo apontando pro meio do campo
    line(ellipsePts(0.5, spotY, R_WID, R_LEN, base - half, base + half, 26));
  }

  for (const [cx, cy, a0] of [
    [0, 0, 0],
    [1, 0, Math.PI / 2],
    [1, 1, Math.PI],
    [0, 1, -Math.PI / 2],
  ] as const) {
    line(ellipsePts(cx, cy, CORNER * 1.7, CORNER, a0, a0 + Math.PI / 2, 8));
  }

  return m;
}

/* ─────────────────── posições da formação (coords do campo) ─────────────────── */

export interface SlotPos {
  x: number;
  y: number;
  scale: number;
}

/* ─────────────── GRADE RÍGIDA da formação ───────────────
 * Regras (validadas com o cliente no 4-2-3-1, aplicadas a TODAS as formações):
 *  - cada linha tática num Y único (mesmo ny p/ todos da linha) → barras de nome alinhadas
 *  - jogadores de uma linha distribuídos simetricamente em torno do eixo central (nx 0.5)
 *  - linhas ímpares têm um jogador exatamente no eixo (nx 0.5); o GK também
 *  - GK numa banda própria, bem separado da defesa
 */

/** ny de cada banda (fundo → frente), por nº de linhas de linha */
const BAND_TABLE: Record<number, number[]> = {
  1: [0.42],
  2: [0.62, 0.14],
  3: [0.70, 0.41, 0.09],
  4: [0.70, 0.475, 0.255, 0.045],
  5: [0.72, 0.555, 0.39, 0.225, 0.06],
};
function bandsFor(n: number): number[] {
  if (BAND_TABLE[n]) return BAND_TABLE[n];
  return Array.from({ length: n }, (_, i) => lerp(0.7, 0.06, i / Math.max(1, n - 1)));
}

/**
 * ny do goleiro. Defesa ÍMPAR (3 ou 5) tem um zagueiro central exatamente no
 * eixo, logo acima do GK → o GK precisa descer mais p/ não sobrepor a placa dele.
 */
function gkNy(backLine: number): number {
  return backLine % 2 === 1 ? 0.96 : 0.89;
}

/** meia-largura (nx) que uma linha de `count` jogadores ocupa em cada lado do eixo */
const ROW_SPAN: Record<number, number> = { 1: 0, 2: 0.17, 3: 0.34, 4: 0.36, 5: 0.38 };

/** nx do jogador `i` (0..count-1) numa linha simétrica */
function rowX(count: number, i: number): number {
  if (count <= 1) return 0.5;
  const span = ROW_SPAN[count] ?? 0.38;
  return 0.5 - span + (2 * span * i) / (count - 1);
}

/** monta as 11 coords [nx,ny] a partir das linhas de linha, ex.: [4,2,3,1] */
function buildGrid(lines: number[]): Array<[number, number]> {
  const bands = bandsFor(lines.length);
  const out: Array<[number, number]> = [[0.5, gkNy(lines[0] ?? 4)]];
  lines.forEach((count, li) => {
    for (let i = 0; i < count; i++) out.push([rowX(count, i), bands[li]]);
  });
  return out;
}

const FORMATION_LINES: Record<string, number[]> = {
  '4-3-3': [4, 3, 3],
  '4-4-2': [4, 4, 2],
  '4-2-3-1': [4, 2, 3, 1],
  '4-1-4-1': [4, 1, 4, 1],
  '4-2-2-2': [4, 2, 2, 2],
  '4-5-1': [4, 5, 1],
  '4-4-1-1': [4, 4, 1, 1],
  '3-5-2': [3, 5, 2],
  '3-4-3': [3, 4, 3],
  '3-4-2-1': [3, 4, 2, 1],
  '5-3-2': [5, 3, 2],
  '5-4-1': [5, 4, 1],
};

const COORDS: Record<string, Array<[number, number]>> = Object.fromEntries(
  Object.entries(FORMATION_LINES).map(([name, lines]) => [name, buildGrid(lines)]),
);

function genericCoords(formation: string): Array<[number, number]> {
  const lines = formation.split(/[-\s]+/).map(Number).filter((n) => n > 0);
  const total = lines.reduce((a, b) => a + b, 0);
  if (total !== 10 || lines.length === 0) return COORDS['4-3-3'];
  return buildGrid(lines);
}

export function formationSlots(formation: string, S: FieldScreen = FIELD_SCREEN): SlotPos[] {
  let coords = COORDS[formation];
  if (!coords || coords.length !== 11) coords = genericCoords(formation);
  if (coords.length !== 11) coords = COORDS['4-3-3'];

  return coords.map(([nx, ny]) => {
    const p = projectField(nx, ny, S);
    // cards são elementos 2D de interface — TAMANHO IGUAL p/ os 11 (o campo tem perspectiva, os cards não)
    return { x: p.x, y: p.y, scale: 1 };
  });
}
