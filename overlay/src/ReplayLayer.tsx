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
      {/* selo de canto (em cima, à esquerda — o placar sai durante o replay e a tela fica limpa):
          faixas diagonais correndo + REPLAY + bolinha piscando */}
      <style>{`
        @keyframes rp-stripes { from { background-position: 0 0; } to { background-position: 56px 0; } }
        @keyframes rp-blink { 0%, 55% { opacity: 1; } 56%, 100% { opacity: .2; } }
        @keyframes rp-sheen { 0% { transform: translateX(-120%) skewX(-20deg); } 60%, 100% { transform: translateX(420%) skewX(-20deg); } }
      `}</style>
      <div
        style={{
          position: 'absolute',
          top: 44,
          left: 52,
          display: 'flex',
          alignItems: 'stretch',
          height: 64,
          overflow: 'hidden',
          clipPath: active
            ? 'polygon(0 0, 100% 0, calc(100% - 22px) 100%, 0 100%)'
            : 'polygon(0 0, 0 0, 0 100%, 0 100%)', // área zero: escondido não vaza nem o brilho
          // entra depois do placar sair (não encosta nele); sai na hora
          transition: active ? 'clip-path 420ms cubic-bezier(0.16,1,0.3,1) 450ms' : 'clip-path 260ms ease-in',
          filter: 'drop-shadow(0 0 14px rgba(51,224,42,0.45))',
          pointerEvents: 'none',
        }}
      >
        <span
          style={{
            width: 58,
            background: 'repeating-linear-gradient(-60deg, #33E02A 0 10px, #0b2a12 10px 28px)',
            backgroundSize: '56px 100%',
            animation: 'rp-stripes 0.9s linear infinite',
          }}
        />
        <span
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            padding: '0 40px 0 20px',
            background: 'linear-gradient(180deg, #0b130e, #040806)',
            borderTop: '3px solid #33E02A',
            borderBottom: '3px solid #33E02A',
            overflow: 'hidden',
          }}
        >
          <span
            style={{
              width: 14,
              height: 14,
              borderRadius: '50%',
              background: '#ff3b30',
              boxShadow: '0 0 12px #ff3b30',
              animation: 'rp-blink 1.1s steps(1) infinite',
            }}
          />
          <span style={{ fontFamily: "'Anton', sans-serif", fontSize: 38, letterSpacing: 5, color: '#fff', lineHeight: 1 }}>
            {label}
          </span>
          <span
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              width: 50,
              background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.22), transparent)',
              animation: 'rp-sheen 2.6s ease-in-out infinite',
            }}
          />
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
