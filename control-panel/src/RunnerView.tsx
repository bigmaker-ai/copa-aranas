import { useControlSocket } from './useControlSocket.js';
import { clearBase, httpBase, isNative } from './serverAddr.js';

async function stepOp(op: 'next' | 'prev' | 'reset' | 'end') {
  await fetch(`${httpBase()}/api/lineup/step`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op }),
  }).catch(() => {});
}

/** o que o passo N revela */
function stepLabel(step: number, starters: { number: number; name: string }[]): string {
  if (step <= 0) return 'nada no ar';
  if (step === 1) return 'campo + cabeçalho';
  if (step === 2) return '+ técnico';
  if (step === 3) return '+ reservas';
  const p = starters[step - 4];
  return p ? `+ ${p.number} ${p.name}` : 'completo';
}

/** ?role=operator — só avança o "slide" da escalação. Feito pra celular. */
export function RunnerView() {
  const { state, connected, api } = useControlSocket();
  const b = state.lineupBoard;
  const total = 3 + (b?.starters?.length ?? 0);
  const step = b?.step ?? 0;
  const done = step >= total && total > 0;

  return (
    <div className="runner">
      <header>
        <span className="pill">
          <span className={`dot ${connected ? 'on' : 'off'}`} />
          {connected ? 'ligado' : 'sem servidor'}
        </span>
        <strong>{b?.teamName || 'Escalação'}</strong>
        <span className="pill">{b?.formation || '—'}</span>
      </header>

      <div className="stepbox">
        <div className="count">
          {step} <span>/ {total || '—'}</span>
        </div>
        <div className="now">{stepLabel(step, b?.starters ?? [])}</div>
        {step + 1 <= total && (
          <div className="next">a seguir: {stepLabel(step + 1, b?.starters ?? [])}</div>
        )}
      </div>

      <button
        className="big-next"
        disabled={!b || total === 0 || done}
        onClick={() => stepOp('next')}
      >
        {step === 0 ? '▶ COMEÇAR' : done ? 'FIM' : 'PRÓXIMO ▶'}
      </button>

      <div className="runner-row">
        <button onClick={() => stepOp('prev')} disabled={step <= 0}>
          ◀ voltar
        </button>
        <button onClick={() => stepOp('end')} disabled={done || total === 0}>
          revelar tudo
        </button>
        <button className="bad" onClick={() => stepOp('reset')}>
          ✕ tirar do ar
        </button>
      </div>

      <div className="runner-sec">
        <span className="field">placar / jogo</span>
        <div className="runner-row">
          <button
            className={state.visibility.scoreboard ? 'good' : ''}
            onClick={() =>
              api.cue({ name: state.visibility.scoreboard ? 'scoreboard:hide' : 'scoreboard:show' })
            }
          >
            {state.visibility.scoreboard ? 'esconder placar' : 'mostrar placar'}
          </button>
        </div>
        <div className="runner-row">
          <button className="good" onClick={() => api.score('home', { delta: 1 })}>
            + {state.teams.home.shortName}
          </button>
          <span className="mono" style={{ fontSize: 22, fontWeight: 700 }}>
            {state.score.home} - {state.score.away}
          </span>
          <button className="good" onClick={() => api.score('away', { delta: 1 })}>
            + {state.teams.away.shortName}
          </button>
        </div>
      </div>

      <p className="hint" style={{ textAlign: 'center' }}>
        {isNative ? 'App do operador' : 'Modo operador'}
        {' · '}
        <button
          className="pair-link"
          style={{ display: 'inline', padding: 0 }}
          onClick={() => {
            clearBase();
            location.reload();
          }}
        >
          trocar servidor
        </button>
      </p>
    </div>
  );
}
