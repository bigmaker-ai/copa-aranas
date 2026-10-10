import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { Crest } from './broadcast.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

export const BENCH_DURATION = 300; // 10 s

export interface BenchStripProps {
  teamName?: string;
  teamShort?: string;
  teamLogo?: string;
  teamColor?: string;
  reserves?: Array<{ number: number; name: string }>;
}

/**
 * RESERVAS NO RODAPÉ — faixa embaixo: escudo + "RESERVAS" + nome do time, e os reservas entrando
 * um a um (número + nome). Muitos reservas → duas linhas.
 */
export const BenchStrip: React.FC<BenchStripProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const sp = (d: number, dur = 16, cfg = { damping: 16, mass: 0.7 }) => spring({ frame: frame - d, fps, durationInFrames: dur, config: cfg });
  const seg = (a: number, b: number, x: number, y: number) =>
    interpolate(frame, [a, b], [x, y], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const team = p.teamColor && /^#[0-9a-f]{6}$/i.test(p.teamColor) ? p.teamColor : copa.green;
  const lum = (h: string) => { const n = parseInt(h.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  const numColor = lum(team) < 0.35 || team.toLowerCase() === '#ffffff' ? copa.green : team;
  const list = (p.reserves ?? []).slice(0, 14);
  const two = list.length > 7;
  const rows = two ? [list.slice(0, Math.ceil(list.length / 2)), list.slice(Math.ceil(list.length / 2))] : [list];
  const open = sp(0, 18);
  const exit = seg(durationInFrames - 16, durationInFrames - 1, 0, 1);
  const H = two ? 176 : 118;

  return (
    <AbsoluteFill>
      <div style={{
        position: 'absolute', left: 80, right: 80, bottom: 70, height: H, display: 'flex',
        opacity: 1 - exit, transform: `translateY(${exit * 40}px)`,
        clipPath: `inset(0 ${(1 - open) * 100}% 0 0)`,
        filter: `drop-shadow(0 0 14px ${team}66) drop-shadow(0 16px 30px rgba(0,0,0,.6))`,
      }}>
        {/* bloco do time */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 18, padding: '0 34px 0 26px', background: `linear-gradient(135deg, ${team}, ${team}cc)`,
          clipPath: 'polygon(0 0, 100% 0, calc(100% - 26px) 100%, 0 100%)', minWidth: 330,
        }}>
          <Crest src={p.teamLogo} size={two ? 110 : 84} />
          <div>
            <div style={{ fontFamily: FONT_CONDENSED, fontSize: 22, fontWeight: 800, letterSpacing: 5, color: lum(team) < 0.35 ? '#ffffffcc' : '#04140acc' }}>RESERVAS</div>
            <div style={{ fontFamily: FONT_DISPLAY, fontSize: 44, lineHeight: 1, color: '#fff', textShadow: '0 2px 8px rgba(0,0,0,.4)' }}>
              {(p.teamShort || p.teamName || '').toUpperCase()}
            </div>
          </div>
        </div>
        {/* nomes */}
        <div style={{
          flex: 1, marginLeft: -26, paddingLeft: 52, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 10,
          background: 'linear-gradient(180deg, rgba(14,22,16,.96), rgba(4,8,6,.96))', borderTop: `3px solid ${team}`, borderBottom: `3px solid ${team}`,
        }}>
          {rows.map((row, r) => (
            <div key={r} style={{ display: 'flex', gap: 30, flexWrap: 'nowrap', overflow: 'hidden' }}>
              {row.map((pl, i) => {
                const k = r * rows[0].length + i;
                const t = sp(14 + k * 3, 14);
                return (
                  <span key={i} style={{
                    display: 'inline-flex', alignItems: 'baseline', gap: 8, whiteSpace: 'nowrap',
                    opacity: t, transform: `translateY(${(1 - t) * 18}px)`,
                  }}>
                    <span style={{ fontFamily: FONT_DISPLAY, fontSize: 34, color: numColor }}>{pl.number || ''}</span>
                    <span style={{ fontFamily: FONT_CONDENSED, fontSize: 32, fontWeight: 800, color: '#fff', letterSpacing: 1 }}>{(pl.name || '').toUpperCase()}</span>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};
