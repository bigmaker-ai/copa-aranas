import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { FONT_DISPLAY, copa } from './theme.js';

export const REPLAY_STING_DURATION = 30; // ~1s a 30fps

/**
 * Wipe de replay: uma lâmina diagonal verde varre a tela da esquerda pra direita,
 * cobrindo o corte, com "REPLAY" montado nela.
 *   frames 0–10  → entra (cobre a tela por volta do frame 9)
 *   frames 10–13 → segura coberto
 *   frames 13–28 → sai revelando
 */
export const ReplaySting: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();

  // -1 = totalmente fora à esquerda · 0 = centralizada (cobre tudo) · 1 = fora à direita
  const pos =
    frame <= 13
      ? interpolate(frame, [0, 10, 13], [-1, 0, 0], { extrapolateRight: 'clamp' })
      : interpolate(frame, [13, 28], [0, 1], { extrapolateRight: 'clamp' });

  // fácil de entrar, fácil de sair (ease)
  const ease = (x: number) => (x < 0 ? -((-x) ** 0.72) : x ** 0.72);
  const travel = width * 1.9;
  const x = ease(pos) * travel;

  const blade = (fill: string, offset: number, extra = 0): React.CSSProperties => ({
    position: 'absolute',
    top: -80,
    left: -width,
    width: width * 2.3 + extra,
    height: height + 160,
    background: fill,
    transform: `translateX(${x + offset}px) skewX(-16deg)`,
  });

  const textOpacity = interpolate(frame, [1, 6, 15, 24], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      {/* base verde-escura (cobre tudo no pico) */}
      <div style={{ ...blade('#062b12', -width * 0.5, width) }} />
      {/* borda escura da frente */}
      <div style={{ ...blade('#04140a', -110, 30) }} />
      {/* corpo verde vivo */}
      <div style={{ ...blade(copa.green, 130) }} />
      {/* fio branco de trás */}
      <div style={{ ...blade('#eafff0', 130 + width * 0.62, -width * 2.18) }} />

      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 28,
            transform: `translateX(${x * 0.55}px) skewX(-8deg)`,
            opacity: textOpacity,
          }}
        >
          <span style={{ fontSize: 96, color: '#04140a', lineHeight: 1 }}>⧉</span>
          <span
            style={{
              fontFamily: FONT_DISPLAY,
              fontSize: 170,
              letterSpacing: 4,
              color: '#04140a',
            }}
          >
            REPLAY
          </span>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
