import { Player, type PlayerRef } from '@remotion/player';
import { useEffect, useRef, useState } from 'react';
import { CANVAS, type OverlayState } from '@aranas/shared';
import { GoalStinger, GOAL_DURATION } from './remotion/GoalStinger.js';
import type { CueEvent } from './useOverlaySocket.js';

/** Camada one-shot: toca a vinheta de gol quando chega um cue `goal`. */
export function GoalLayer({ event, state }: { event: CueEvent | null; state: OverlayState }) {
  const ref = useRef<PlayerRef>(null);
  const lastId = useRef<string>('');
  const [data, setData] = useState<{ side: 'home' | 'away'; player?: string; assist?: string } | null>(
    null,
  );

  useEffect(() => {
    if (!event || event.cue.name !== 'goal' || event.id === lastId.current) return;
    lastId.current = event.id;
    setData({ side: event.cue.team, player: event.cue.player, assist: event.cue.assist });
  }, [event]);

  useEffect(() => {
    const p = ref.current;
    if (!p || !data) return;
    p.seekTo(0);
    p.play();
    const onEnded = () => {
      p.pause();
      p.seekTo(0);
      setData(null);
    };
    p.addEventListener('ended', onEnded);
    return () => p.removeEventListener('ended', onEnded);
  }, [data]);

  const team = state.teams[data?.side ?? 'home'];
  const score = `${state.score.home} - ${state.score.away}`;

  return (
    <Player
      ref={ref}
      className="overlay-layer"
      component={GoalStinger}
      inputProps={{
        team,
        player: data?.player,
        assist: data?.assist,
        score,
        scale: state.scoreboardScale ?? 0.28,
      }}
      durationInFrames={GOAL_DURATION}
      compositionWidth={CANVAS.width}
      compositionHeight={CANVAS.height}
      fps={CANVAS.fps}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        background: 'transparent',
        opacity: data ? 1 : 0,
      }}
      controls={false}
      clickToPlay={false}
      doubleClickToFullscreen={false}
      spaceKeyToPlayOrPause={false}
      loop={false}
    />
  );
}
