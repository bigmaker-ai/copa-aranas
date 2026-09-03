import { AbsoluteFill, interpolate } from 'remotion';
import { PERIOD_LABEL, displayMs, formatClock } from '@aranas/shared';
import { usePresence } from './presence.js';
import type { GameClockProps } from './props.js';
import { FONT_STACK, palette, shadow } from './theme.js';

export const CLOCK_IN = 18;
export const CLOCK_OUT = 12;

export const GameClock: React.FC<GameClockProps> = ({ clock, now }) => {
  const p = usePresence(CLOCK_IN, CLOCK_OUT);
  const y = interpolate(p, [0, 1], [-40, 0]);
  const time = formatClock(displayMs(clock, now));

  return (
    <AbsoluteFill style={{ fontFamily: FONT_STACK }}>
      <div
        style={{
          position: 'absolute',
          top: 138,
          left: '50%',
          transform: `translateX(-50%) translateY(${y}px)`,
          opacity: p,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          background: palette.panel,
          border: `1px solid ${palette.stroke}`,
          borderRadius: 10,
          padding: '8px 18px',
          filter: `drop-shadow(${shadow})`,
        }}
      >
        <span
          style={{
            fontSize: 13,
            fontWeight: 800,
            letterSpacing: 2,
            color: palette.accent,
          }}
        >
          {PERIOD_LABEL[clock.period]}
        </span>
        <span
          style={{
            fontSize: 30,
            fontWeight: 800,
            color: palette.text,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {time}
        </span>
        {clock.stoppageMin > 0 && (
          <span
            style={{
              fontSize: 16,
              fontWeight: 800,
              color: '#0d1117',
              background: palette.accent,
              borderRadius: 5,
              padding: '2px 7px',
            }}
          >
            +{clock.stoppageMin}
          </span>
        )}
      </div>
    </AbsoluteFill>
  );
};
