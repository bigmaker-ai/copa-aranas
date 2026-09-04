import {
  AbsoluteFill,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type { GoalStingerProps } from './props.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

export const GOAL_DURATION = 108; // ~3.6s @ 30fps

/* a animação ocupa o CANTO do placar — mesma âncora/escala — e "vira" o placar:
   painel facetado entra por cima → escudo do time + "GOOOOL" + bolas → sai,
   revelando o placar já atualizado embaixo. */

const P = (pts: Array<[number, number]>) => pts.map((p) => p.join(',')).join(' ');
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const asset = (url?: string) => {
  if (!url) return undefined;
  if (/^(https?:|blob:|data:)/.test(url)) return url;
  try {
    return staticFile(url.replace(/^\/+/, ''));
  } catch {
    return url;
  }
};

/* bola estilizada */
const Ball: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 100 100" style={{ display: 'block' }}>
    <defs>
      <radialGradient id="ball-sh" cx="38%" cy="34%" r="72%">
        <stop offset="0" stopColor="rgba(255,255,255,0)" />
        <stop offset="1" stopColor="rgba(0,0,0,0.3)" />
      </radialGradient>
    </defs>
    <circle cx="50" cy="50" r="46" fill="#ffffff" stroke="#0a0f0c" strokeWidth="3" />
    <polygon points={P([[50, 28], [68, 41], [61, 63], [39, 63], [32, 41]])} fill="#0a0f0c" />
    <path
      d="M50 2 L50 28 M10 39 L32 41 M90 39 L68 41 M28 92 L39 63 M72 92 L61 63"
      stroke="#0a0f0c"
      strokeWidth="3"
      fill="none"
    />
    <circle cx="50" cy="50" r="46" fill="url(#ball-sh)" />
  </svg>
);

export const GoalStinger: React.FC<GoalStingerProps> = ({
  team,
  player,
  scale = 0.28,
  offsetX = 52,
  offsetY = 48,
  score,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const sp = (delay: number, dur: number, cfg?: Parameters<typeof spring>[0]['config']) =>
    spring({ frame: frame - delay, fps, durationInFrames: dur, config: cfg ?? { damping: 200 } });
  const seg = (a: number, b: number, from: number, to: number) =>
    interpolate(frame, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const exit = seg(durationInFrames - 16, durationInFrames - 1, 0, 1);

  /* painel */
  const PANEL_W = 1720;
  const PANEL_H = 470;
  const panelIn = sp(2, 13, { damping: 16, mass: 0.7 });
  // entrada = clip abrindo do centro; saída = fade + subida (sem clip, pra não cortar texto)
  const inset = (1 - panelIn) * 50;

  const panelPoly: Array<[number, number]> = [
    [72, 0],
    [PANEL_W - 72, 0],
    [PANEL_W, 64],
    [PANEL_W, PANEL_H - 64],
    [PANEL_W - 72, PANEL_H],
    [72, PANEL_H],
    [0, PANEL_H - 64],
    [0, 64],
  ];

  /* escudo (centro ~[295, 235] em coords do painel) */
  const CREST = 340;
  const crestCX = 125 + CREST / 2;
  const crestCY = PANEL_H / 2 - 10;
  const crestIn = sp(6, 16, { damping: 13, mass: 0.9 });
  const shock = seg(14, 30, 0, 1);
  const crestSrc = asset(team.logoUrl);

  const letters = 'GOOOOL'.split('');

  /* bolas — saem de trás do escudo e voam pra cima/fora */
  const balls = [
    { d: 7, end: [560, -60], size: 100, spin: 470 },
    { d: 13, end: [900, -20], size: 76, spin: -540 },
    { d: 19, end: [1230, -80], size: 116, spin: 380 },
    { d: 25, end: [1500, 4], size: 84, spin: -620 },
  ];
  const ballOut = seg(86, 106, 0, 1);

  return (
    <AbsoluteFill style={{ opacity: panelIn > 0.02 ? 1 : 0 }}>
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
            top: 60,
            left: 56,
            width: PANEL_W,
            height: PANEL_H,
            transform: `translateY(${exit * -26}px) scale(${1 - exit * 0.08})`,
            transformOrigin: 'top left',
            opacity: 1 - exit,
          }}
        >
          {/* painel facetado (cobre o placar) */}
          <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${inset}% 0 ${inset}%)` }}>
            <svg
              width={PANEL_W}
              height={PANEL_H}
              viewBox={`0 0 ${PANEL_W} ${PANEL_H}`}
              preserveAspectRatio="none"
              style={{
                position: 'absolute',
                inset: 0,
                overflow: 'visible',
                filter: `drop-shadow(0 0 10px ${copa.green}) drop-shadow(0 0 34px rgba(51,224,42,0.45)) drop-shadow(0 22px 44px rgba(0,0,0,0.7))`,
              }}
            >
              <defs>
                <linearGradient id="goal-f" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#0c1a0e" />
                  <stop offset="1" stopColor="#040804" />
                </linearGradient>
              </defs>
              <polygon points={P(panelPoly)} fill="url(#goal-f)" />
              <polygon points={P(panelPoly)} fill="none" stroke={copa.green} strokeWidth={4} strokeLinejoin="round" />
              <polygon
                points={P(panelPoly)}
                fill="none"
                stroke={copa.greenGlow}
                strokeWidth={1.5}
                strokeLinejoin="round"
                opacity={0.8}
              />
            </svg>

            {/* varredura de luz */}
            <div
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: `${seg(4, 20, -0.3, 1.3) * 100}%`,
                width: 260,
                background: 'linear-gradient(90deg, transparent, rgba(89,255,77,0.16), transparent)',
                transform: 'skewX(-18deg)',
              }}
            />
          </div>

          {/* escudo do time que fez o gol */}
          <div
            style={{
              position: 'absolute',
              left: crestCX - CREST / 2,
              top: crestCY - CREST / 2,
              width: CREST,
              height: CREST,
              display: 'grid',
              placeItems: 'center',
              transform: `translateX(${interpolate(crestIn, [0, 1], [-260, 0])}px)`,
              opacity: interpolate(crestIn, [0, 0.4], [0, 1], { extrapolateRight: 'clamp' }),
            }}
          >
            <div
              style={{
                position: 'absolute',
                width: '82%',
                height: '82%',
                borderRadius: '50%',
                border: `3px solid ${copa.greenGlow}`,
                transform: `scale(${interpolate(shock, [0, 1], [0.6, 2])})`,
                opacity: interpolate(shock, [0, 0.25, 1], [0, 0.5, 0], { extrapolateRight: 'clamp' }),
              }}
            />
            <div
              style={{
                position: 'absolute',
                width: '72%',
                height: '72%',
                borderRadius: '50%',
                background: 'radial-gradient(circle, rgba(51,224,42,0.32) 0%, rgba(51,224,42,0) 70%)',
              }}
            />
            {crestSrc ? (
              <img
                src={crestSrc}
                alt=""
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  transform: `scale(${interpolate(crestIn, [0, 1], [0.7, 1])})`,
                  filter:
                    'drop-shadow(0 0 18px rgba(51,224,42,0.45)) drop-shadow(0 8px 14px rgba(0,0,0,0.6))',
                }}
              />
            ) : (
              <span style={{ fontFamily: FONT_DISPLAY, fontSize: 120, color: copa.ink }}>
                {team.name.slice(0, 3)}
              </span>
            )}
          </div>

          {/* GOOOOL */}
          <div
            style={{
              position: 'absolute',
              left: 500,
              right: 70,
              top: 70,
              height: 230,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
            }}
          >
            {letters.map((ch, i) => {
              const s = sp(8 + i * 2, 12, { damping: 10 });
              return (
                <span
                  key={i}
                  style={{
                    fontFamily: FONT_DISPLAY,
                    fontSize: 200,
                    lineHeight: 1,
                    color: copa.ink,
                    display: 'inline-block',
                    transform: `translateY(${interpolate(s, [0, 1], [70, 0])}px) scale(${s}) rotate(${interpolate(
                      s,
                      [0, 1],
                      [-14, 0],
                    )}deg)`,
                    textShadow: `0 0 26px ${copa.green}, 0 0 60px rgba(51,224,42,0.7), 0 6px 12px rgba(0,0,0,0.6)`,
                    WebkitTextStroke: `3px ${copa.green}`,
                  }}
                >
                  {ch}
                </span>
              );
            })}
          </div>

          {/* faixa inferior: time · placar · autor */}
          <div
            style={{
              position: 'absolute',
              left: 500,
              right: 70,
              bottom: 46,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 26,
              opacity: seg(20, 32, 0, 1),
            }}
          >
            <span
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: 60,
                color: copa.green,
                letterSpacing: 2,
                whiteSpace: 'nowrap',
                textShadow: '0 0 16px rgba(51,224,42,0.4)',
              }}
            >
              {team.name.toUpperCase()}
            </span>
            {score && (
              <span
                style={{
                  fontFamily: FONT_DISPLAY,
                  fontSize: 60,
                  color: '#05230a',
                  background: copa.green,
                  borderRadius: 12,
                  padding: '2px 20px 6px',
                  lineHeight: 1.1,
                  whiteSpace: 'nowrap',
                  boxShadow: '0 0 20px rgba(51,224,42,0.55)',
                }}
              >
                {score}
              </span>
            )}
            {player && (
              <span
                style={{
                  fontFamily: FONT_CONDENSED,
                  fontSize: 44,
                  color: copa.inkDim,
                  letterSpacing: 1,
                  whiteSpace: 'nowrap',
                }}
              >
                ⚽ {player}
              </span>
            )}
          </div>

          {/* bolas */}
          {balls.map((b, i) => {
            const e = sp(b.d, 15, { damping: 12, mass: 0.8 });
            const floatY = Math.sin((frame - b.d) / 8) * 12 * e;
            const x = lerp(crestCX, b.end[0], e);
            const y = lerp(crestCY - 40, b.end[1], e) + floatY - ballOut * 320;
            return (
              <div
                key={i}
                style={{
                  position: 'absolute',
                  left: x - b.size / 2,
                  top: y - b.size / 2,
                  transform: `rotate(${interpolate(e, [0, 1], [0, b.spin]) + ballOut * b.spin * 0.7}deg)`,
                  opacity: interpolate(e, [0, 0.25], [0, 1], { extrapolateRight: 'clamp' }) * (1 - ballOut),
                  filter: 'drop-shadow(0 10px 14px rgba(0,0,0,0.5))',
                }}
              >
                <Ball size={b.size} />
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
