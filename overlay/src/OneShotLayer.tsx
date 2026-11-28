import { Player, type PlayerRef } from '@remotion/player';
import { useEffect, useRef, useState } from 'react';
import { CANVAS, type Cue, type OverlayState } from '@aranas/shared';
import type { CueEvent } from './useOverlaySocket.js';

/**
 * Camada "toca uma vez": quando chega um cue que `match` aceita, toca a animação do
 * começo ao fim e some. Lê a FILA de cues (não perde cue que chega colado em outro).
 * Se chegar outro do mesmo tipo durante a animação, ele toca em seguida.
 */
export function OneShotLayer<C extends Cue>({
  cues,
  state,
  match,
  component,
  duration,
  toProps,
  stop,
  stopAt,
}: {
  cues: CueEvent[];
  state: OverlayState;
  match: (c: Cue) => c is C;
  component: React.FC<any>;
  duration: number;
  toProps: (cue: C, state: OverlayState) => Record<string, unknown>;
  /** cue que corta a animação no ar (e a fila) */
  stop?: (c: Cue) => boolean;
  /** quadro onde começa a saída — o corte pula pra lá (sai suave); sem isso, some na hora */
  stopAt?: number;
}) {
  const ref = useRef<PlayerRef>(null);
  const seen = useRef(new Set<string>());
  const [queue, setQueue] = useState<C[]>([]);
  const [cur, setCur] = useState<C | null>(null);

  useEffect(() => {
    const fresh = cues.filter((e) => (match(e.cue) || stop?.(e.cue)) && !seen.current.has(e.id));
    if (!fresh.length) return;
    fresh.forEach((e) => seen.current.add(e.id));
    // o que veio depois do último "tirar do ar" entra na fila; o resto é cortado
    const lastStop = fresh.map((e) => !!stop?.(e.cue)).lastIndexOf(true);
    const novos = fresh.slice(lastStop + 1).filter((e) => match(e.cue)).map((e) => e.cue as C);
    if (lastStop >= 0) {
      const p = ref.current;
      if (p && cur && stopAt != null && p.getCurrentFrame() < stopAt) { p.seekTo(stopAt); p.play(); }
      else if (cur) { p?.pause(); p?.seekTo(0); setCur(null); }
      setQueue(novos);
      return;
    }
    setQueue((q) => [...q, ...novos]);
  }, [cues, match, stop, stopAt, cur]);

  useEffect(() => {
    if (!cur && queue.length) {
      setCur(queue[0]);
      setQueue((q) => q.slice(1));
    }
  }, [cur, queue]);

  useEffect(() => {
    const p = ref.current;
    if (!p || !cur) return;
    p.seekTo(0);
    p.play();
    const onEnded = () => {
      p.pause();
      p.seekTo(0);
      setCur(null);
    };
    p.addEventListener('ended', onEnded);
    return () => p.removeEventListener('ended', onEnded);
  }, [cur]);

  return (
    <Player
      ref={ref}
      className="overlay-layer"
      component={component}
      inputProps={cur ? toProps(cur, state) : toProps(queue[0] ?? ({} as C), state)}
      durationInFrames={duration}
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
        opacity: cur ? 1 : 0,
      }}
      controls={false}
      clickToPlay={false}
      doubleClickToFullscreen={false}
      spaceKeyToPlayOrPause={false}
      loop={false}
    />
  );
}
