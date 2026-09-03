import { Player, type PlayerRef } from '@remotion/player';
import { useEffect, useRef } from 'react';
import { CANVAS } from '@aranas/shared';

interface Props<T extends Record<string, unknown>> {
  component: React.FC<any>;
  inputProps: T;
  visible: boolean;
  /** frames da animação de entrada */
  inFrames: number;
  /** frames da animação de saída */
  outFrames: number;
  /** frames extras de "hold" antes do fim (ex: cascata da escalação) */
  extraHoldFrames?: number;
}

/**
 * Envolve um <Player> e o controla a partir de um booleano `visible`:
 *  - visible false -> true : toca a entrada (frame 0 -> holdFrame) e pausa no hold
 *  - visible true  -> false : toca a saída (holdFrame -> fim) e pausa no fim
 *  - montado já com visible=true (refresh do OBS) : pula direto pro hold, sem animar
 */
export function PlayerLayer<T extends Record<string, unknown>>({
  component,
  inputProps,
  visible,
  inFrames,
  outFrames,
  extraHoldFrames = 0,
}: Props<T>) {
  const ref = useRef<PlayerRef>(null);
  const holdFrame = inFrames + extraHoldFrames;
  const total = holdFrame + outFrames;

  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const prevVisible = useRef<boolean | null>(null);

  useEffect(() => {
    const p = ref.current;
    if (!p) return;

    if (prevVisible.current === null) {
      p.seekTo(visible ? holdFrame : 0);
      p.pause();
      prevVisible.current = visible;
      return;
    }
    if (visible && !prevVisible.current) {
      p.seekTo(0);
      p.play();
    } else if (!visible && prevVisible.current) {
      if (p.getCurrentFrame() < holdFrame) p.seekTo(holdFrame);
      p.play();
    }
    prevVisible.current = visible;
  }, [visible, holdFrame]);

  useEffect(() => {
    const p = ref.current;
    if (!p) return;
    const onFrame = (e: any) => {
      const f: number = e.detail.frame;
      if (visibleRef.current) {
        if (f >= holdFrame) {
          p.pause();
          p.seekTo(holdFrame);
        }
      } else if (f >= total - 1) {
        p.pause();
        p.seekTo(total - 1);
      }
    };
    p.addEventListener('frameupdate', onFrame);
    return () => p.removeEventListener('frameupdate', onFrame);
  }, [holdFrame, total]);

  return (
    <Player
      ref={ref}
      className="overlay-layer"
      component={component}
      inputProps={inputProps}
      durationInFrames={total}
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
      }}
      controls={false}
      clickToPlay={false}
      doubleClickToFullscreen={false}
      spaceKeyToPlayOrPause={false}
      loop={false}
      // esta camada controla a própria timeline (hold no fim da entrada / fim da
      // saída). Sem isto, ao chegar no último frame o Player volta pro 0 sozinho
      // e o overlay some — sobretudo no OBS, onde os frameupdate chegam grosso.
      moveToBeginningWhenEnded={false}
    />
  );
}
