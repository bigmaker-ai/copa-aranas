import { Player, type PlayerRef } from '@remotion/player';
import { useEffect, useRef, useState } from 'react';
import { CANVAS, type OverlayState } from '@aranas/shared';
import { ReplaySting, REPLAY_STING_DURATION } from './remotion/ReplaySting.js';
import type { CueEvent } from './useOverlaySocket.js';

/**
 * Replay:
 *  - wipe one-shot quando chega `replay:enter` ou `replay:exit`
 *  - selo de canto "REPLAY" enquanto `state.replay.active`
 */
export function ReplayLayer({ event, state }: { event: CueEvent | null; state: OverlayState }) {
  const ref = useRef<PlayerRef>(null);
  const lastId = useRef<string>('');
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!event || event.id === lastId.current) return;
    if (
      event.cue.name !== 'replay:enter' &&
      event.cue.name !== 'replay:seam' &&
      event.cue.name !== 'replay:exit'
    )
      return;
    lastId.current = event.id;
    setPlaying(true);
  }, [event]);

  useEffect(() => {
    const p = ref.current;
    if (!p || !playing) return;
    p.seekTo(0);
    p.play();
    const onEnded = () => {
      p.pause();
      p.seekTo(0);
      setPlaying(false);
    };
    p.addEventListener('ended', onEnded);
    return () => p.removeEventListener('ended', onEnded);
  }, [playing]);

  const active = !!state.replay?.active;
  const label = state.replay?.label || 'REPLAY';

  return (
    <>
      {/* selo de canto */}
      <div
        style={{
          position: 'absolute',
          top: 42,
          right: 46,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '10px 20px 10px 16px',
          borderRadius: 10,
          background: 'linear-gradient(180deg, rgba(9,17,13,0.92), rgba(4,10,7,0.92))',
          border: '2px solid #33E02A',
          boxShadow: '0 0 22px rgba(51,224,42,0.35)',
          opacity: active ? 1 : 0,
          transform: active ? 'translateX(0)' : 'translateX(40px)',
          transition: 'opacity 320ms ease, transform 380ms cubic-bezier(0.16,1,0.3,1)',
          pointerEvents: 'none',
        }}
      >
        <span
          style={{
            width: 12,
            height: 12,
            borderRadius: '50%',
            background: '#33E02A',
            boxShadow: '0 0 10px #33E02A',
          }}
        />
        <span
          style={{
            fontFamily: "'Anton', sans-serif",
            fontSize: 30,
            letterSpacing: 3,
            color: '#fff',
          }}
        >
          {label}
        </span>
      </div>

      {/* wipe */}
      <Player
        ref={ref}
        component={ReplaySting}
        inputProps={{}}
        durationInFrames={REPLAY_STING_DURATION}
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
          opacity: playing ? 1 : 0,
        }}
        controls={false}
        clickToPlay={false}
        doubleClickToFullscreen={false}
        spaceKeyToPlayOrPause={false}
        loop={false}
      />
    </>
  );
}
