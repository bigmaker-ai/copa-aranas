import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { usePresence } from './presence.js';
import type { LineupProps } from './props.js';
import { FONT_STACK, palette, readableOn, shadow } from './theme.js';

export const LINEUP_IN = 26;
export const LINEUP_OUT = 18;

export const Lineup: React.FC<LineupProps> = ({ team, lineup }) => {
  const p = usePresence(LINEUP_IN, LINEUP_OUT);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const x = interpolate(p, [0, 1], [-120, 0]);

  const starters = lineup.players.filter((pl) => pl.starter).slice(0, 11);
  const fg = readableOn(team.color);

  return (
    <AbsoluteFill style={{ fontFamily: FONT_STACK }}>
      <div
        style={{
          position: 'absolute',
          top: 90,
          left: 90,
          width: 520,
          opacity: p,
          transform: `translateX(${x}px)`,
          background: palette.panel,
          border: `1px solid ${palette.stroke}`,
          borderRadius: 16,
          overflow: 'hidden',
          filter: `drop-shadow(${shadow})`,
        }}
      >
        <div
          style={{
            background: team.color,
            color: fg,
            padding: '18px 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span style={{ fontSize: 30, fontWeight: 800, letterSpacing: 1 }}>{team.name}</span>
          <span style={{ fontSize: 18, fontWeight: 700, opacity: 0.8 }}>{lineup.formation}</span>
        </div>

        <div style={{ padding: '10px 0' }}>
          {starters.map((pl, i) => {
            const rowSpring = spring({
              frame: frame - 4 - i * 2,
              fps,
              config: { damping: 200 },
              durationInFrames: 16,
            });
            return (
              <div
                key={`${pl.number}-${pl.name}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 16,
                  padding: '9px 24px',
                  opacity: rowSpring,
                  transform: `translateX(${interpolate(rowSpring, [0, 1], [-24, 0])}px)`,
                }}
              >
                <span
                  style={{
                    width: 38,
                    textAlign: 'center',
                    fontSize: 20,
                    fontWeight: 800,
                    color: palette.accent,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {pl.number}
                </span>
                <span style={{ fontSize: 21, fontWeight: 600, color: palette.text, flex: 1 }}>
                  {pl.name}
                  {pl.captain ? '  (C)' : ''}
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, color: palette.textDim }}>
                  {pl.position}
                </span>
              </div>
            );
          })}
        </div>

        {lineup.coach && (
          <div
            style={{
              borderTop: `1px solid ${palette.stroke}`,
              padding: '12px 24px',
              display: 'flex',
              gap: 12,
              color: palette.textDim,
              fontSize: 16,
            }}
          >
            <span style={{ fontWeight: 800, letterSpacing: 1 }}>TÉCNICO</span>
            <span style={{ color: palette.text, fontWeight: 600 }}>{lineup.coach}</span>
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};
