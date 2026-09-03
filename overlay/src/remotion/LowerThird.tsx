import { AbsoluteFill, interpolate } from 'remotion';
import { usePresence } from './presence.js';
import type { LowerThirdProps } from './props.js';
import { FONT_STACK, palette, shadow } from './theme.js';

export const LOWER_IN = 20;
export const LOWER_OUT = 14;

export const LowerThird: React.FC<LowerThirdProps> = ({ title, subtitle, accentColor }) => {
  const p = usePresence(LOWER_IN, LOWER_OUT);
  const x = interpolate(p, [0, 1], [-80, 0]);

  return (
    <AbsoluteFill style={{ fontFamily: FONT_STACK }}>
      <div
        style={{
          position: 'absolute',
          left: 90,
          bottom: 90,
          opacity: p,
          transform: `translateX(${x}px)`,
          display: 'flex',
          filter: `drop-shadow(${shadow})`,
        }}
      >
        <div style={{ width: 10, background: accentColor, borderRadius: '6px 0 0 6px' }} />
        <div
          style={{
            background: palette.panel,
            border: `1px solid ${palette.stroke}`,
            borderLeft: 'none',
            borderRadius: '0 12px 12px 0',
            padding: '16px 30px',
          }}
        >
          <div style={{ fontSize: 34, fontWeight: 800, color: palette.text }}>{title}</div>
          {subtitle && (
            <div style={{ fontSize: 18, fontWeight: 600, color: palette.textDim, marginTop: 4 }}>
              {subtitle}
            </div>
          )}
        </div>
      </div>
    </AbsoluteFill>
  );
};
