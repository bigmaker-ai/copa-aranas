import { createInitialState } from '@aranas/shared';
import { PlayerLayer } from './PlayerLayer.js';
import { useOverlaySocket } from './useOverlaySocket.js';
import {
  LineupBoard,
  LINEUPBOARD_IN,
  LINEUPBOARD_OUT,
} from './remotion/lineup/LineupBoard.js';

const EMPTY = createInitialState().lineupBoard;

/** Rota ?view=lineup — gráfico de escalação em tela cheia (Browser Source separada no OBS). */
export function LineupView() {
  const { state, connected } = useOverlaySocket();
  const b = state.lineupBoard ?? EMPTY;

  return (
    <>
      <PlayerLayer
        component={LineupBoard}
        visible={!!b.visible && (b.step ?? 0) > 0 && b.starters.length >= 11}
        inFrames={LINEUPBOARD_IN}
        outFrames={LINEUPBOARD_OUT}
        extraHoldFrames={30}
        inputProps={{
          teamName: b.teamName,
          teamCity: b.teamCity,
          teamLogoUrl: b.teamLogoUrl,
          formation: b.formation || '4-3-3',
          coachName: b.coachName,
          coachPhoto: b.coachPhoto,
          staff: b.staff,
          starters: b.starters,
          reserves: b.reserves,
          step: b.step ?? 0,
        }}
      />
      {!connected && <div className="conn-badge">escalação — sem servidor</div>}
    </>
  );
}
