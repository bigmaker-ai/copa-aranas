import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { copa } from './theme.js';

export const REPLAY_STING_DURATION = 18; // 0,6 s a 30 fps — rápido

/**
 * Transição do replay: barras diagonais cruzam a tela (esquerda → direita), em escadinha.
 * No meio (frames ~7–10) elas se sobrepõem e cobrem a tela inteira — é ali que o corte
 * de cena acontece por baixo, sem aparecer. Sem texto: o "REPLAY" fica no selo do canto.
 */
const BARS: Array<{ color: string; w: number; delay: number }> = [
  { color: '#04140a', w: 0.42, delay: 0 },
  { color: copa.green, w: 0.3, delay: 1 },
  { color: '#eafff0', w: 0.05, delay: 2 },
  { color: '#0a3d16', w: 0.38, delay: 2.5 },
  { color: copa.greenGlow, w: 0.12, delay: 3.5 },
  { color: '#04140a', w: 0.4, delay: 4 },
];

export const ReplaySting: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const skew = height * 0.55; // inclinação da diagonal

  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      {BARS.map((b, i) => {
        // cada barra atravessa: começa fora à esquerda, termina fora à direita
        const t = interpolate(frame - b.delay, [0, 13], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
        const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // ease in-out
        const bw = width * b.w + skew;
        const x = interpolate(e, [0, 1], [-bw - skew, width + skew]);
        return (
          <div key={i} style={{
            position: 'absolute', top: 0, left: 0, width: bw, height,
            background: b.color,
            clipPath: `polygon(${skew}px 0, 100% 0, calc(100% - ${skew}px) 100%, 0 100%)`,
            transform: `translateX(${x}px)`,
            boxShadow: b.color === copa.greenGlow ? `0 0 30px ${b.color}` : undefined,
          }} />
        );
      })}
      {/* cobertura sólida no pico (garante que o corte nunca aparece entre as barras) */}
      <AbsoluteFill style={{
        background: '#04140a',
        opacity: interpolate(frame, [6, 8, 9, 11], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
      }} />
    </AbsoluteFill>
  );
};
