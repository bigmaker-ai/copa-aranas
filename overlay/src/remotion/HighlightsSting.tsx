import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

/** 2 s: barras entram (cobrem a tela ~f12 — o corte de cena acontece ali), título, barras saem */
export const HIGHLIGHTS_STING_DURATION = 60;
/** ms até a tela estar coberta (o servidor corta a cena nesse instante) */
export const HIGHLIGHTS_COVER_MS = 430;

const BARS: Array<{ color: string; w: number; delay: number }> = [
  { color: '#04140a', w: 0.42, delay: 0 },
  { color: copa.green, w: 0.3, delay: 1 },
  { color: '#eafff0', w: 0.05, delay: 2 },
  { color: '#0a3d16', w: 0.38, delay: 2.5 },
  { color: copa.greenGlow, w: 0.12, delay: 3.5 },
  { color: '#04140a', w: 0.4, delay: 4 },
];

export const HighlightsSting: React.FC<{ competition?: string }> = ({ competition }) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const skew = height * 0.55;
  const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
  // fundo sólido do meio (cobre a troca de cena)
  const cover = interpolate(frame, [7, 10, 44, 50], [0, 1, 1, 0], clamp);
  const title = spring({ frame: frame - 12, fps, durationInFrames: 16, config: { damping: 13, mass: 0.8 } });
  const titleOut = interpolate(frame, [40, 46], [0, 1], clamp);

  const bars = (start: number) =>
    BARS.map((b, i) => {
      const t = interpolate(frame - start - b.delay, [0, 13], [0, 1], clamp);
      const bw = width * b.w + skew;
      const x = interpolate(ease(t), [0, 1], [-bw - skew, width + skew]);
      return (
        <div key={`${start}-${i}`} style={{
          position: 'absolute', top: 0, left: 0, width: bw, height, background: b.color,
          clipPath: `polygon(${skew}px 0, 100% 0, calc(100% - ${skew}px) 100%, 0 100%)`,
          transform: `translateX(${x}px)`,
          boxShadow: b.color === copa.greenGlow ? `0 0 30px ${b.color}` : undefined,
        }} />
      );
    });

  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at center, #0d2a14 0%, #04140a 70%)', opacity: cover }} />
      {/* título no meio da vinheta */}
      <AbsoluteFill style={{
        alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 10,
        opacity: title * (1 - titleOut), transform: `scale(${0.85 + 0.15 * title}) translateY(${titleOut * -20}px)`,
      }}>
        <div style={{ fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 34, letterSpacing: 14, color: copa.green }}>
          {(competition ?? '').toUpperCase()}
        </div>
        <div style={{
          fontFamily: FONT_DISPLAY, fontSize: 150, color: '#fff', letterSpacing: 6, lineHeight: 1,
          textShadow: `0 0 40px ${copa.green}88`,
        }}>MELHORES MOMENTOS</div>
        <div style={{ width: 520 * title, height: 6, background: copa.green, boxShadow: `0 0 20px ${copa.green}` }} />
      </AbsoluteFill>
      {bars(0)}
      {bars(38)}
    </AbsoluteFill>
  );
};
