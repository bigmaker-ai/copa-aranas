import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

/**
 * Curva de presença 0→1→0 usada por todos os overlays com entrada/saída.
 * - frames [0, inFrames]                      -> entrada (spring)
 * - frames [inFrames, duration - outFrames]   -> "hold" (presença = 1)
 * - frames [duration - outFrames, duration]   -> saída
 *
 * O `PlayerLayer` pausa a reprodução no frame `inFrames` para segurar o hold,
 * e retoma a partir daí para tocar a saída.
 */
export function usePresence(inFrames: number, outFrames: number): number {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 200, mass: 0.6 },
    durationInFrames: inFrames,
  });

  const exitStart = durationInFrames - outFrames;
  const exit =
    frame < exitStart
      ? 0
      : interpolate(frame, [exitStart, durationInFrames - 1], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });

  return enter * (1 - exit);
}
