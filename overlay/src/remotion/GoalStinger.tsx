import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type { GoalStingerProps } from './props.js';
import { FONT_STACK, readableOn } from './theme.js';

export const GOAL_DURATION = 105; // ~3.5s @ 30fps

export const GoalStinger: React.FC<GoalStingerProps> = ({ team, player, assist }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const enter = spring({ frame, fps, config: { damping: 12, mass: 0.8 }, durationInFrames: 20 });
  const exit = interpolate(frame, [durationInFrames - 14, durationInFrames - 1], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const show = enter * (1 - exit);

  const wipe = interpolate(frame, [0, 12], [-100, 0], { extrapolateRight: 'clamp' });
  const fg = readableOn(team.color);

  // letras de "GOL" surgindo
  const letters = 'GOL!'.split('');

  return (
    <AbsoluteFill
      style={{
        fontFamily: FONT_STACK,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: show,
      }}
    >
      <div
        style={{
          position: 'relative',
          background: team.color,
          color: fg,
          padding: '46px 90px',
          borderRadius: 22,
          transform: `translateX(${wipe}%) scale(${interpolate(enter, [0, 1], [0.8, 1])})`,
          boxShadow: '0 30px 90px rgba(0,0,0,0.55)',
          textAlign: 'center',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
          {letters.map((ch, i) => {
            const s = spring({
              frame: frame - 6 - i * 3,
              fps,
              config: { damping: 10 },
              durationInFrames: 14,
            });
            return (
              <span
                key={i}
                style={{
                  fontSize: 150,
                  fontWeight: 900,
                  lineHeight: 1,
                  letterSpacing: 2,
                  transform: `scale(${s}) rotate(${interpolate(s, [0, 1], [-12, 0])}deg)`,
                  display: 'inline-block',
                }}
              >
                {ch}
              </span>
            );
          })}
        </div>
        <div style={{ fontSize: 40, fontWeight: 800, marginTop: 10, letterSpacing: 2 }}>
          {team.name.toUpperCase()}
        </div>
        {player && (
          <div style={{ fontSize: 30, fontWeight: 700, marginTop: 14, opacity: 0.95 }}>
            ⚽ {player}
          </div>
        )}
        {assist && (
          <div style={{ fontSize: 20, fontWeight: 600, marginTop: 4, opacity: 0.8 }}>
            assistência: {assist}
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};
