import { useEffect, useRef, useState } from 'react';
import { useControlSocket } from './useControlSocket.js';
import { clearBase, httpBase, isNative, overlayBase } from './serverAddr.js';

type PreviewView = 'lineup' | 'score' | 'all';
const VIEW_QS: Record<PreviewView, string> = {
  lineup: '?view=lineup',
  score: '',
  all: '?view=all',
};

/** prévia ao vivo: espelha o que está no OBS, escalado p/ o celular */
function LivePreview() {
  const [on, setOn] = useState(true);
  const [view, setView] = useState<PreviewView>('lineup');
  const [full, setFull] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.2);

  useEffect(() => {
    if (!on) return;
    const measure = () => {
      const el = boxRef.current;
      if (el && el.clientWidth) setScale(el.clientWidth / 1920);
    };
    const ro = new ResizeObserver(measure);
    if (boxRef.current) ro.observe(boxRef.current);
    measure();
    const t = setTimeout(measure, 200);
    return () => {
      ro.disconnect();
      clearTimeout(t);
    };
  }, [on, full, view]);

  const src = `${overlayBase()}/${VIEW_QS[view]}`;

  const frame = (
    <div className={`preview-stage${full ? ' full' : ''}`} ref={boxRef} onClick={() => setFull((v) => !v)}>
      <iframe
        key={view}
        className="preview-frame"
        style={{ transform: `scale(${scale})` }}
        src={src}
        title="prévia"
      />
      <span className="preview-zoom">{full ? '✕ fechar' : '⤢ ampliar'}</span>
    </div>
  );

  return (
    <div className="preview">
      <div className="preview-head">
        <div className="preview-tabs">
          {(['lineup', 'score', 'all'] as PreviewView[]).map((v) => (
            <button
              key={v}
              className={view === v ? 'active' : ''}
              onClick={() => setView(v)}
            >
              {v === 'lineup' ? 'escalação' : v === 'score' ? 'placar' : 'tudo'}
            </button>
          ))}
        </div>
        <button className="preview-toggle" onClick={() => setOn((v) => !v)}>
          {on ? 'ocultar' : 'mostrar'}
        </button>
      </div>
      {on && (full ? <div className="preview-fullwrap">{frame}</div> : frame)}
    </div>
  );
}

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

/** modo operador — avança o "slide" da escalação + controles rápidos de placar. Pra celular. */
export function RunnerView({ onSwitchMode }: { onSwitchMode?: () => void }) {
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
        {onSwitchMode ? (
          <button className="mode-switch" onClick={onSwitchMode}>
            ✎ editor
          </button>
        ) : (
          <span className="pill">{b?.formation || '—'}</span>
        )}
      </header>

      <LivePreview />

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
