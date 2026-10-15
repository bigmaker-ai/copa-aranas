import { Player, type PlayerRef } from '@remotion/player';
import { useEffect, useRef, useState } from 'react';
import { CANVAS, type OverlayState } from '@aranas/shared';
import { GoalStinger, goalDuration } from './remotion/GoalStinger.js';
import { pickSponsor, type PickedSponsor } from './sponsorPick.js';
import type { CueEvent } from './useOverlaySocket.js';

/**
 * Camada one-shot: toca a animação de gol quando chega um cue `goal`. Enquanto ela está na tela o
 * placar do canto sai (onActive) e volta já atualizado no fim. Depois do gol vira a barra do
 * patrocinador (logo sorteada do rodízio), se houver.
 */
export function GoalLayer({ event, state, onActive }: { event: CueEvent | null; state: OverlayState; onActive?: (on: boolean) => void }) {
  const ref = useRef<PlayerRef>(null);
  const lastId = useRef<string>('');
  const [data, setData] = useState<{ side: 'home' | 'away'; player?: string; assist?: string; sponsor?: PickedSponsor; key: number } | null>(null);

  useEffect(() => {
    if (!event || event.cue.name !== 'goal' || event.id === lastId.current) return;
    lastId.current = event.id;
    // cue velho (overlay reconectou): não repete o gol
    if (Date.now() - event.ts > 8000) return;
    setData({ side: event.cue.team, player: event.cue.player, assist: event.cue.assist, sponsor: pickSponsor(state), key: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event]);

  useEffect(() => { onActive?.(!!data); }, [data, onActive]);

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

  return (
    <Player
      key={data?.key ?? 0}
      ref={ref}
      className="overlay-layer"
      component={GoalStinger}
      inputProps={{
        team,
        player: data?.player,
        assist: data?.assist,
        side: data?.side ?? 'home',
        homeShort: state.teams.home.shortName || state.teams.home.name.slice(0, 3),
        awayShort: state.teams.away.shortName || state.teams.away.name.slice(0, 3),
        homeScore: state.score.home,
        awayScore: state.score.away,
        sponsor: data?.sponsor,
      }}
      durationInFrames={goalDuration(!!data?.sponsor)}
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
