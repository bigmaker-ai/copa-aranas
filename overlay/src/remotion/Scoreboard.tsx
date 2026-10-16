import { useRef } from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type { ScoreboardProps } from './props.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';
import { sponsorArt } from '../sponsorArts.js';

export const SCOREBOARD_IN = 44;
export const SCOREBOARD_OUT = 20;

/* ─────────── layout (coords locais do bloco; origem = canto sup. esq.) ─────────── */

const CREST = 238;
const BAR_H = 176;
const BAR_X = CREST / 2 - 6;
/** sem cabeçalho: a barra fica centrada no escudo, que encosta no topo do bloco */
const BAR_Y = (CREST - BAR_H) / 2;
const CREST_CY = BAR_Y + BAR_H / 2;

const EDGE_PAD = 20;
const CREST_SLOT = 154;
const NAME_MARGIN = 26;

/* cunha central — trapézio sutil (topo um pouco mais largo) */
const CENTER_TOP_W = 350;
const CENTER_BOT_W = 312;

/* aba do tempo (extensão da cunha, pendurada abaixo) — o rodapé é a informação de
   apoio agora que o cabeçalho saiu: bloco bem maior p/ leitura */
const TIMER_W = 780;
const TIMER_H = 196;
const TIMER_SIDE = 62;
const TIMER_CHAMFER = 28;
const TIMER_OVERLAP = 24;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** tamanho do nome do time — na altura dos números do placar */
const nameSize = (s: string) => (s.length <= 4 ? 132 : s.length > 14 ? 82 : s.length > 10 ? 96 : 110);
/** os dois lados usam o MESMO corpo — o mais restritivo dos dois */
const pairSize = (a: string, b: string) => Math.min(nameSize(a), nameSize(b));
const P = (pts: Array<[number, number]>) => pts.map((p) => p.join(',')).join(' ');

/** cor do time clareada o suficiente pra ler sobre a barra escura */
const readableAccent = (hex?: string): string => {
  const c = (hex ?? '').replace('#', '');
  if (c.length !== 6) return copa.ink;
  let r = parseInt(c.slice(0, 2), 16);
  let g = parseInt(c.slice(2, 4), 16);
  let b = parseInt(c.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum < 0.55) {
    const t = ((0.55 - lum) / 0.55) * 0.72; // mistura até 72% de branco
    r = Math.round(r + (255 - r) * t);
    g = Math.round(g + (255 - g) * t);
    b = Math.round(b + (255 - b) * t);
  }
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};

function estNameWidth(name: string, fontSize: number): number {
  let u = 0;
  for (const ch of name) u += ch === ' ' ? 0.3 : ch === 'I' || ch === '1' ? 0.34 : 0.56;
  return u * fontSize;
}

const asset = (url?: string) => {
  if (!url) return undefined;
  if (/^(https?:|blob:|data:)/.test(url)) return url;
  try {
    return staticFile(url.replace(/^\/+/, ''));
  } catch {
    return url;
  }
};

/* ─────────────────────────── forma neon genérica ─────────────────────────── */

const NeonShape: React.FC<{
  w: number;
  h: number;
  poly: Array<[number, number]>;
  id: string;
  fillFrom?: string;
  fillTo?: string;
  hatch?: boolean;
  /** se dado, contorna só estes segmentos (ex.: só as diagonais da cunha) */
  strokeEdges?: Array<[[number, number], [number, number]]>;
  reveal?: number;
  glow?: number;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({
  w,
  h,
  poly,
  id,
  fillFrom = copa.panelBar,
  fillTo = copa.panelBarLow,
  hatch = true,
  strokeEdges,
  reveal = 1,
  glow = 1,
  style,
  children,
}) => {
  const inset = (1 - reveal) * 50;
  const polyStr = P(poly);
  return (
    <div
      style={{
        position: 'absolute',
        width: w,
        height: h,
        clipPath: `inset(0 ${inset}% 0 ${inset}%)`,
        ...style,
      }}
    >
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'visible',
          filter: `drop-shadow(0 0 ${5 * glow}px ${copa.green}) drop-shadow(0 0 ${
            16 * glow
          }px rgba(51,224,42,0.4))`,
        }}
      >
        <defs>
          <linearGradient id={`${id}-f`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={fillFrom} />
            <stop offset="1" stopColor={fillTo} />
          </linearGradient>
          {hatch && (
            <pattern
              id={`${id}-h`}
              width="32"
              height="32"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(-24)"
            >
              <rect width="32" height="32" fill="transparent" />
              <rect width="2" height="32" fill="rgba(255,255,255,0.03)" />
            </pattern>
          )}
        </defs>
        <polygon points={polyStr} fill={`url(#${id}-f)`} />
        {hatch && <polygon points={polyStr} fill={`url(#${id}-h)`} />}
        {strokeEdges ? (
          strokeEdges.map(([a, b], i) => (
            <g key={i}>
              <line
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke={copa.green}
                strokeWidth={2.5}
                strokeLinecap="round"
              />
              <line
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke={copa.greenGlow}
                strokeWidth={1}
                strokeLinecap="round"
                opacity={0.8}
              />
            </g>
          ))
        ) : (
          <>
            <polygon
              points={polyStr}
              fill="none"
              stroke={copa.green}
              strokeWidth={2.5}
              strokeLinejoin="round"
            />
            <polygon
              points={polyStr}
              fill="none"
              stroke={copa.greenGlow}
              strokeWidth={1}
              strokeLinejoin="round"
              opacity={0.75}
            />
          </>
        )}
      </svg>
      {children && <div style={{ position: 'absolute', inset: 0 }}>{children}</div>}
    </div>
  );
};

/* ─────────────────────────── asa decorativa ─────────────────────────── */

const Wing: React.FC<{ side: 'left' | 'right'; opacity: number; style: React.CSSProperties }> = ({
  side,
  opacity,
  style,
}) => {
  const w = 96;
  const h = 46;
  const poly: Array<[number, number]> =
    side === 'left'
      ? [
          [34, 0],
          [w, 0],
          [w - 34, h],
          [0, h],
        ]
      : [
          [0, 0],
          [w - 34, 0],
          [w, h],
          [34, h],
        ];
  return (
    <div style={{ position: 'absolute', width: w, height: h, opacity, ...style }}>
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'visible',
          filter: `drop-shadow(0 0 6px rgba(51,224,42,0.6))`,
        }}
      >
        <polygon points={P(poly)} fill={copa.panelWing} />
        <polygon points={P(poly)} fill="none" stroke={copa.green} strokeWidth={2.5} strokeLinejoin="round" />
      </svg>
    </div>
  );
};

/* ─────────────────────────── escudo ─────────────────────────── */

const Crest: React.FC<{ url?: string; fallback: string; scale: number; enter: number; shock: number }> = ({
  url,
  fallback,
  scale,
  enter,
  shock,
}) => {
  const src = asset(url);
  const s = interpolate(enter, [0, 1], [0.68, 1]) * scale;
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        opacity: interpolate(enter, [0, 0.4], [0, 1], { extrapolateRight: 'clamp' }),
      }}
    >
      <div
        style={{
          position: 'absolute',
          width: '76%',
          height: '76%',
          borderRadius: '50%',
          border: `2px solid ${copa.greenGlow}`,
          transform: `scale(${interpolate(shock, [0, 1], [0.7, 1.8])})`,
          opacity: interpolate(shock, [0, 0.2, 1], [0, 0.45, 0], { extrapolateRight: 'clamp' }),
        }}
      />
      <div
        style={{
          position: 'absolute',
          width: '66%',
          height: '66%',
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(51,224,42,0.26) 0%, rgba(51,224,42,0) 70%)',
        }}
      />
      <div
        style={{
          width: '100%',
          height: '100%',
          transform: `scale(${s})`,
          filter: 'drop-shadow(0 0 15px rgba(51,224,42,0.42)) drop-shadow(0 6px 10px rgba(0,0,0,0.55))',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        {src ? (
          <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        ) : (
          <span style={{ fontFamily: FONT_DISPLAY, fontSize: 58, color: copa.ink }}>{fallback}</span>
        )}
      </div>
    </div>
  );
};

/* ─────────────────────────── textos ─────────────────────────── */

const Digits: React.FC<{ value: number; side: string; flash: number }> = ({ value, side, flash }) => (
  <span
    style={{
      fontFamily: FONT_DISPLAY,
      fontSize: 132,
      color: copa.ink,
      lineHeight: 1,
      display: 'inline-flex',
      textShadow: `0 2px 10px rgba(0,0,0,0.55), 0 0 ${16 + flash * 40}px rgba(89,255,77,${
        0.14 + flash * 0.6
      })`,
    }}
  >
    {String(value)
      .split('')
      .map((ch, i) => (
        <span
          key={`${side}-${value}-${i}`}
          className="digit-pop"
          style={{ display: 'inline-block', minWidth: '0.56em', textAlign: 'center' }}
        >
          {ch}
        </span>
      ))}
  </span>
);

const NameCol: React.FC<{
  name: string;
  city?: string;
  /** cor do time (já clareada) — cor da cidade no rodízio */
  cityColor: string;
  side: 'home' | 'away';
  width: number;
  /** corpo do texto (nome e cidade usam o mesmo, animado no rodízio) */
  fontSize: number;
  reveal: number;
  /** rodízio nome<->cidade ligado */
  swap: boolean;
  /** o que está no ar agora (quando swap) */
  mode: 'name' | 'city';
}> = ({ name, city, cityColor, side, width, fontSize, reveal, swap, mode }) => {
  const align = side === 'home' ? 'flex-start' : 'flex-end';
  const nSize = fontSize;
  const revealClip =
    side === 'home'
      ? `inset(-40% ${(1 - reveal) * 100}% -40% 0)`
      : `inset(-40% 0 -40% ${(1 - reveal) * 100}%)`;

  const baseSpan: React.CSSProperties = {
    fontFamily: FONT_DISPLAY,
    fontSize: nSize,
    lineHeight: 1.1,
    whiteSpace: 'nowrap',
  };

  // rodízio LIGADO: nome e cidade se revezam na MESMA linha, MESMO tamanho,
  // com a cor do time na cidade. (a cidade só aparece quando ativado no painel)
  if (swap && city) {
    const showCity = mode === 'city';
    return (
      <div
        style={{
          width,
          flexShrink: 0,
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: align,
          clipPath: revealClip,
        }}
      >
        <span
          style={{
            ...baseSpan,
            color: copa.ink,
            textShadow: '0 2px 8px rgba(0,0,0,0.6)',
            opacity: showCity ? 0 : 1,
            transition: 'opacity 300ms ease',
          }}
        >
          {name}
        </span>
        <span
          style={{
            ...baseSpan,
            position: 'absolute',
            top: '50%',
            [side === 'home' ? 'left' : 'right']: 0,
            transform: 'translateY(-50%)',
            color: cityColor,
            textShadow: `0 2px 8px rgba(0,0,0,0.6), 0 0 18px ${cityColor}59`,
            opacity: showCity ? 1 : 0,
            transition: 'opacity 300ms ease',
          }}
        >
          {city}
        </span>
      </div>
    );
  }

  // padrão: só o nome, centralizado na vertical da barra, sem cidade
  return (
    <div
      style={{
        width,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: align,
        clipPath: revealClip,
      }}
    >
      <span style={{ ...baseSpan, color: copa.ink, textShadow: '0 2px 8px rgba(0,0,0,0.6)' }}>
        {name}
      </span>
    </div>
  );
};

/* ─────────────────────────── composição ─────────────────────────── */

export const Scoreboard: React.FC<ScoreboardProps> = ({
  homeName,
  awayName,
  homeShort,
  awayShort,
  homeCity,
  awayCity,
  homeColor,
  awayColor,
  homeScore,
  awayScore,
  homeLogo,
  awayLogo,
  homeLogoScale = 1,
  awayLogoScale = 1,
  time,
  period,
  stoppage = 0,
  showClock = true,
  centerMode = 'score',
  centerSponsorUrl,
  centerSponsorTone = 'none',
  nameSwap = false,
  nameMode = 'name',
  offsetX = 52,
  offsetY = 48,
  scale = 0.55,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const sp = (delay: number, dur: number, cfg?: Parameters<typeof spring>[0]['config']) =>
    spring({ frame: frame - delay, fps, durationInFrames: dur, config: cfg ?? { damping: 200 } });
  const seg = (a: number, b: number, from: number, to: number) =>
    interpolate(frame, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const exit = interpolate(frame, [durationInFrames - SCOREBOARD_OUT, durationInFrames - 1], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  /* largura elástica e simétrica — a barra acompanha o texto QUE ESTÁ NO AR.
     No rodízio nome<->cidade a barra encolhe/cresce junto com a troca (ex.: time
     "Goiás" curto vindo de "São Bento do Jacuri" longo — a barra não pode ficar
     dimensionada pra cidade enquanto mostra o nome curto). */
  const homeAccent = readableAccent(homeColor);
  const awayAccent = readableAccent(awayColor);

  // o placar mostra a SIGLA (curta) — sobra espaço pra números/tempo maiores
  const sigla = (s: string | undefined, nome: string) =>
    (s ?? '').trim().toUpperCase() || nome.normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
  const homeLabel = sigla(homeShort, homeName);
  const awayLabel = sigla(awayShort, awayName);
  const hCity = homeCity || homeName;
  const aCity = awayCity || awayName;
  const namesFS = pairSize(homeLabel, awayLabel);
  const citiesFS = pairSize(hCity, aCity);
  const colFor = (fs: number, a: string, b: string) =>
    clamp(Math.max(estNameWidth(a, fs), estNameWidth(b, fs)) + NAME_MARGIN, 200, 660);
  const namesCol = colFor(namesFS, homeLabel, awayLabel);
  const citiesCol = colFor(citiesFS, hCity, aCity);

  /* mix 0 = nome · 1 = cidade — tween por tempo, disparado na troca de nameMode */
  const swapMix = useRef<{ mode: 'name' | 'city'; from: number; at: number; last: number }>({
    mode: nameMode,
    from: nameMode === 'city' ? 1 : 0,
    at: -999,
    last: nameMode === 'city' ? 1 : 0,
  });
  const wantCity = nameSwap && nameMode === 'city';
  const target = wantCity ? 1 : 0;
  if (swapMix.current.mode !== nameMode) {
    swapMix.current = { mode: nameMode, from: swapMix.current.last, at: frame, last: swapMix.current.last };
  }
  const mix = nameSwap
    ? interpolate(frame - swapMix.current.at, [0, 10], [swapMix.current.from, target], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      })
    : 0;
  swapMix.current.last = mix;

  const nameFS = Math.round(lerp(namesFS, citiesFS, mix));
  const nameCol = lerp(namesCol, citiesCol, mix);
  const BAR_W = Math.round(2 * (EDGE_PAD + CREST_SLOT) + 2 * nameCol + CENTER_TOP_W);
  const lCX = BAR_W / 2; // centro em coords locais da barra
  const BAR_CX = BAR_X + BAR_W / 2; // centro em coords do bloco

  /* barra: hexágono alongado e agressivo */
  const barPoly: Array<[number, number]> = [
    [58, 0],
    [BAR_W - 58, 0],
    [BAR_W - 8, 26],
    [BAR_W, BAR_H / 2],
    [BAR_W - 8, BAR_H - 26],
    [BAR_W - 58, BAR_H],
    [58, BAR_H],
    [8, BAR_H - 26],
    [0, BAR_H / 2],
    [8, 26],
  ];

  /* cunha central (trapézio pra baixo) — desenhada dentro da barra */
  const wTL: [number, number] = [lCX - CENTER_TOP_W / 2, 0];
  const wTR: [number, number] = [lCX + CENTER_TOP_W / 2, 0];
  const wBR: [number, number] = [lCX + CENTER_BOT_W / 2, BAR_H];
  const wBL: [number, number] = [lCX - CENTER_BOT_W / 2, BAR_H];
  const wedgePoly: Array<[number, number]> = [wTL, wTR, wBR, wBL];

  /* aba do tempo */
  const timerPoly: Array<[number, number]> = [
    [0, 0],
    [TIMER_W, 0],
    [TIMER_W - TIMER_SIDE, TIMER_H - TIMER_CHAMFER],
    [TIMER_W - TIMER_SIDE - TIMER_CHAMFER, TIMER_H],
    [TIMER_SIDE + TIMER_CHAMFER, TIMER_H],
    [TIMER_SIDE, TIMER_H - TIMER_CHAMFER],
  ];

  const crestLeftCX = BAR_X + 14;
  const crestRightCX = BAR_X + BAR_W - 14;

  /* animação de entrada */
  const barReveal = sp(6, 15, { damping: 15, mass: 0.7 });
  const beam = seg(0, 9, 0, 1) * (1 - seg(12, 18, 0, 1));
  const crestL = sp(16, 15, { damping: 12, mass: 0.9 });
  const crestR = sp(18, 15, { damping: 12, mass: 0.9 });
  const shockL = seg(22, 32, 0, 1);
  const shockR = seg(24, 34, 0, 1);
  const wedgeIn = sp(20, 12, { damping: 200 });
  const nameL = sp(21, 12);
  const nameR = sp(23, 12);
  const scoreIn = sp(25, 13, { damping: 14 });
  const flash = seg(28, 32, 0, 1) * (1 - seg(32, 40, 0, 1));
  const sweep = seg(24, 39, -0.35, 1.35);
  const clockEnter = sp(30, 14, { damping: 16 });

  const sponsorSrc = asset(centerSponsorUrl);
  // arte do patrocinador (4.3:1): no miolo (300x96) o corte das pontas ainda deixa a logo inteira
  const sponsorArtSrc = asset(sponsorArt(centerSponsorUrl));

  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left: offsetX,
          top: offsetY,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            transform: `translateY(${exit * -22}px) scale(${1 - exit * 0.12})`,
            transformOrigin: '28% 24%',
            opacity: 1 - exit,
          }}
        >
          {/* feixe verde inicial */}
          {beam > 0.01 && (
            <div
              style={{
                position: 'absolute',
                left: BAR_X,
                width: `${BAR_W * beam}px`,
                top: CREST_CY - 3,
                height: 6,
                background: `linear-gradient(90deg, transparent, ${copa.greenGlow}, ${copa.green}, ${copa.greenGlow}, transparent)`,
                boxShadow: '0 0 22px 6px rgba(89,255,77,0.7)',
                opacity: beam,
              }}
            />
          )}

          {/* aba do tempo — extensão da cunha central */}
          <NeonShape
            w={TIMER_W}
            h={TIMER_H}
            poly={timerPoly}
            id="tmr"
            fillFrom={copa.panelCenter}
            fillTo={copa.panelCenterLow}
            hatch={false}
            glow={0.85}
            style={{
              left: BAR_CX - TIMER_W / 2,
              top: BAR_Y + BAR_H - TIMER_OVERLAP,
              zIndex: 1,
              opacity: showClock ? clockEnter : 0,
              transform: `translateY(${showClock ? interpolate(clockEnter, [0, 1], [-40, 0]) : -40}px)`,
              transition: 'opacity 260ms ease, transform 260ms ease',
            }}
          >
            {/* marcador: a barrinha dos acréscimos (StoppageSponsor) se posiciona embaixo daqui */}
            <div data-sb="timer" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
            <div
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: TIMER_OVERLAP,
                height: TIMER_H - TIMER_OVERLAP - TIMER_CHAMFER,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 22,
              }}
            >
              <span
                style={{
                  fontFamily: FONT_DISPLAY,
                  fontSize: 96,
                  color: copa.ink,
                  letterSpacing: 1,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {time}
              </span>
              <span style={{ width: 4, height: 74, background: copa.green, opacity: 0.85, boxShadow: `0 0 10px ${copa.green}` }} />
              <span
                style={{
                  fontFamily: FONT_DISPLAY,
                  fontSize: 74,
                  color: copa.green,
                  letterSpacing: 1,
                  whiteSpace: 'nowrap',
                  textShadow: '0 0 12px rgba(51,224,42,0.35)',
                }}
              >
                {period}
              </span>
              {stoppage > 0 && (
                <span
                  style={{
                    fontFamily: FONT_DISPLAY,
                    fontSize: 56,
                    color: '#05230a',
                    background: copa.green,
                    borderRadius: 9,
                    padding: '3px 12px 4px',
                    lineHeight: 1.1,
                    whiteSpace: 'nowrap',
                    boxShadow: `0 0 14px rgba(51,224,42,0.6)`,
                  }}
                >
                  +{stoppage}
                </span>
              )}
            </div>
          </NeonShape>

          {/* barra principal + cunha central */}
          <NeonShape
            w={BAR_W}
            h={BAR_H}
            poly={barPoly}
            id="bar"
            reveal={barReveal}
            glow={interpolate(flash, [0, 1], [1, 1.7])}
            style={{
              left: BAR_X,
              top: BAR_Y,
              transform: `scaleY(${interpolate(barReveal, [0, 1], [0.5, 1])})`,
              transformOrigin: 'center',
              zIndex: 2,
            }}
          >
            {/* cunha central (SVG sobre a barra) */}
            <svg
              width={BAR_W}
              height={BAR_H}
              viewBox={`0 0 ${BAR_W} ${BAR_H}`}
              preserveAspectRatio="none"
              style={{ position: 'absolute', inset: 0, opacity: wedgeIn }}
            >
              <defs>
                <linearGradient id="wedge-f" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#040707" />
                  <stop offset="1" stopColor="#020303" />
                </linearGradient>
              </defs>
              <polygon points={P(wedgePoly)} fill="url(#wedge-f)" />
              {[
                [wTL, wBL],
                [wTR, wBR],
              ].map(([a, b], i) => {
                const dx = b[0] - a[0];
                const dy = b[1] - a[1];
                const len = Math.hypot(dx, dy);
                const ux = (dx / len) * 4;
                const uy = (dy / len) * 4;
                return (
                  <g key={i}>
                    <line
                      x1={a[0] + ux}
                      y1={a[1] + uy}
                      x2={b[0] - ux}
                      y2={b[1] - uy}
                      stroke={copa.green}
                      strokeWidth={2}
                    />
                    <line
                      x1={a[0] + ux}
                      y1={a[1] + uy}
                      x2={b[0] - ux}
                      y2={b[1] - uy}
                      stroke={copa.greenGlow}
                      strokeWidth={0.8}
                      opacity={0.8}
                    />
                  </g>
                );
              })}
            </svg>

            {/* varredura */}
            {sweep > -0.3 && sweep < 1.3 && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${sweep * 100}%`,
                  width: 200,
                  background:
                    'linear-gradient(90deg, transparent, rgba(255,255,255,0.1), transparent)',
                  transform: 'skewX(-18deg)',
                }}
              />
            )}

            {/* conteúdo */}
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center' }}>
              <div style={{ width: EDGE_PAD + CREST_SLOT, flexShrink: 0 }} />
              <NameCol
                name={homeLabel}
                city={homeCity}
                cityColor={homeAccent}
                side="home"
                width={nameCol}
                fontSize={nameFS}
                reveal={nameL}
                swap={nameSwap}
                mode={nameMode}
              />

              <div
                style={{
                  width: CENTER_TOP_W,
                  flexShrink: 0,
                  position: 'relative',
                  alignSelf: 'stretch',
                  opacity: scoreIn,
                  transform: `perspective(520px) rotateX(${interpolate(scoreIn, [0, 1], [-60, 0])}deg)`,
                }}
              >
                {/* números do jogo — "saem dando espaço" pra logo (encolhem + somem) */}
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 34,
                    opacity: centerMode === 'score' ? 1 : 0,
                    transform: centerMode === 'score' ? 'scale(1)' : 'scale(0.34)',
                    filter: centerMode === 'score' ? 'blur(0px)' : 'blur(3px)',
                    transition:
                      'opacity 300ms ease, transform 420ms cubic-bezier(0.5, 0, 0.75, 0), filter 300ms ease',
                  }}
                >
                  <Digits value={homeScore} side="h" flash={flash} />
                  <div
                    style={{
                      width: 2,
                      height: 92,
                      background: `linear-gradient(180deg, transparent, ${copa.green} 18%, ${copa.green} 82%, transparent)`,
                      boxShadow: '0 0 7px rgba(51,224,42,0.75)',
                    }}
                  />
                  <Digits value={awayScore} side="a" flash={flash} />
                </div>

                {/* logo do patrocinador — entra rápida no lugar dos números */}
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: centerMode === 'sponsor' ? 1 : 0,
                    transform: centerMode === 'sponsor' ? 'scale(1)' : 'scale(0.78)',
                    transition:
                      'opacity 300ms ease 60ms, transform 420ms cubic-bezier(0.16, 1, 0.3, 1) 60ms',
                  }}
                >
                  {sponsorArtSrc ? (
                    <div
                      style={{
                        width: CENTER_BOT_W - 12,
                        height: 96,
                        borderRadius: 14,
                        overflow: 'hidden',
                        boxSizing: 'border-box',
                        border: '2px solid rgba(51,224,42,0.5)',
                        background: '#0c1512',
                        boxShadow: '0 6px 20px rgba(0,0,0,0.45), 0 0 18px rgba(51,224,42,0.25)',
                      }}
                    >
                      <img src={sponsorArtSrc} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    </div>
                  ) : sponsorSrc ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        maxWidth: CENTER_BOT_W - 8,
                        maxHeight: BAR_H - 44,
                        padding: centerSponsorTone === 'none' ? 0 : '10px 22px',
                        borderRadius: 14,
                        // contraste: tone = brilho da LOGO → logo escura ganha card claro e vice-versa
                        background:
                          centerSponsorTone === 'dark'
                            ? '#f4f7f4'
                            : centerSponsorTone === 'light'
                              ? '#0c1512'
                              : 'transparent',
                        border:
                          centerSponsorTone === 'none'
                            ? 'none'
                            : `2px solid ${
                                centerSponsorTone === 'dark'
                                  ? 'rgba(0,0,0,0.12)'
                                  : 'rgba(51,224,42,0.5)'
                              }`,
                        boxShadow:
                          centerSponsorTone === 'none'
                            ? 'none'
                            : '0 6px 20px rgba(0,0,0,0.45), 0 0 18px rgba(51,224,42,0.25)',
                      }}
                    >
                      <img
                        src={sponsorSrc}
                        alt=""
                        style={{
                          maxWidth: CENTER_BOT_W - (centerSponsorTone === 'none' ? 20 : 52),
                          maxHeight: BAR_H - (centerSponsorTone === 'none' ? 46 : 78),
                          objectFit: 'contain',
                        }}
                      />
                    </div>
                  ) : (
                    <span
                      style={{
                        fontFamily: FONT_CONDENSED,
                        fontSize: 22,
                        letterSpacing: 4,
                        color: copa.inkDim,
                      }}
                    >
                      PATROCÍNIO
                    </span>
                  )}
                </div>
              </div>

              <NameCol
                name={awayLabel}
                city={awayCity}
                cityColor={awayAccent}
                side="away"
                width={nameCol}
                fontSize={nameFS}
                reveal={nameR}
                swap={nameSwap}
                mode={nameMode}
              />
              <div style={{ width: EDGE_PAD + CREST_SLOT, flexShrink: 0 }} />
            </div>
          </NeonShape>

          {/* escudos */}
          <div
            style={{
              position: 'absolute',
              left: crestLeftCX - CREST / 2,
              top: CREST_CY - CREST / 2,
              width: CREST,
              height: CREST,
              zIndex: 3,
              transform: `translateX(${interpolate(crestL, [0, 1], [-160, 0])}px)`,
            }}
          >
            <Crest url={homeLogo} fallback={homeName.slice(0, 3)} scale={homeLogoScale} enter={crestL} shock={shockL} />
          </div>
          <div
            style={{
              position: 'absolute',
              left: crestRightCX - CREST / 2,
              top: CREST_CY - CREST / 2,
              width: CREST,
              height: CREST,
              zIndex: 3,
              transform: `translateX(${interpolate(crestR, [0, 1], [160, 0])}px)`,
            }}
          >
            <Crest url={awayLogo} fallback={awayName.slice(0, 3)} scale={awayLogoScale} enter={crestR} shock={shockR} />
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
