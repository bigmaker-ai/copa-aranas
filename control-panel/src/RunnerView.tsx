import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useControlSocket } from './useControlSocket.js';
import { clearBase, httpBase, isNative, overlayBase } from './serverAddr.js';

type PreviewView = 'lineup' | 'score' | 'referee' | 'all';
const VIEW_QS: Record<PreviewView, string> = {
  lineup: '?view=lineup',
  score: '',
  referee: '?view=referee',
  all: '?view=all',
};
const VIEW_LABEL: Record<PreviewView, string> = {
  lineup: 'escalação',
  score: 'placar',
  referee: 'arbitragem',
  all: 'tudo',
};

async function stepOp(op: 'next' | 'prev' | 'reset' | 'end') {
  await fetch(`${httpBase()}/api/lineup/step`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op }),
  }).catch(() => {});
}

async function lineupSide(side: 'home' | 'away') {
  await fetch(`${httpBase()}/api/lineup/side`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ side }),
  }).catch(() => {});
}

async function refereeVisible(visible: boolean) {
  await fetch(`${httpBase()}/api/referee/visible`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ visible }),
  }).catch(() => {});
}

async function replayPost(path: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch(`${httpBase()}${path}`, { method: 'POST' });
    return await r.json();
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
}

/** iframe do overlay escalado p/ caber numa caixa; opcionalmente girado 90° */
function OverlayFrame({ view, rotate, fit }: { view: PreviewView; rotate: boolean; fit: boolean }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.2);

  useLayoutEffect(() => {
    const measure = () => {
      const el = boxRef.current;
      if (!el) return;
      const w = rotate ? el.clientHeight : el.clientWidth;
      const h = rotate ? el.clientWidth : el.clientHeight;
      const s = fit ? Math.min(w / 1920, h / 1080) : w / 1920;
      if (s > 0) setScale(s);
    };
    const ro = new ResizeObserver(measure);
    if (boxRef.current) ro.observe(boxRef.current);
    measure();
    const t = setTimeout(measure, 250);
    return () => {
      ro.disconnect();
      clearTimeout(t);
    };
  }, [rotate, fit, view]);

  return (
    <div className="of-box" ref={boxRef}>
      <iframe
        key={view}
        className="of-frame"
        style={{
          transform: rotate
            ? `translate(-50%, -50%) rotate(90deg) scale(${scale})`
            : `translate(-50%, -50%) scale(${scale})`,
        }}
        src={`${overlayBase()}/${VIEW_QS[view]}${VIEW_QS[view] ? '&' : '?'}lite=1`}
        title="prévia"
      />
    </div>
  );
}

/** prévia ao vivo — inline ou em tela cheia com controles */
function LivePreview({
  step,
  total,
  done,
  activeSide,
  refereeOn,
}: {
  step: number;
  total: number;
  done: boolean;
  activeSide: 'home' | 'away';
  refereeOn: boolean;
}) {
  const [on, setOn] = useState(true);
  const [view, setView] = useState<PreviewView>('lineup');
  const [full, setFull] = useState(false);
  const [rot, setRot] = useState(false);

  const tabs = (
    <div className="preview-tabs">
      {(['lineup', 'score', 'referee', 'all'] as PreviewView[]).map((v) => (
        <button key={v} className={view === v ? 'active' : ''} onClick={() => setView(v)}>
          {VIEW_LABEL[v]}
        </button>
      ))}
    </div>
  );

  // sub-seletor conforme a aba: casa/visitante na escalação, no ar/fora na arbitragem
  const subSel =
    view === 'lineup' || view === 'all' ? (
      <div className="preview-tabs">
        <button className={activeSide === 'home' ? 'active' : ''} onClick={() => lineupSide('home')}>
          casa
        </button>
        <button className={activeSide === 'away' ? 'active' : ''} onClick={() => lineupSide('away')}>
          visitante
        </button>
      </div>
    ) : view === 'referee' ? (
      <div className="preview-tabs">
        <button className={refereeOn ? 'active' : ''} onClick={() => refereeVisible(!refereeOn)}>
          {refereeOn ? '■ tirar do ar' : '▶ colocar no ar'}
        </button>
      </div>
    ) : null;

  if (full) {
    return (
      <div className={`pv-full${rot ? ' rot' : ''}`}>
        <div className="pv-full-top">
          {tabs}
          {subSel}
          <button onClick={() => setRot((v) => !v)}>⟳ girar</button>
          <button onClick={() => setFull(false)}>✕ fechar</button>
        </div>
        <div className="pv-full-stage">
          <OverlayFrame view={view} rotate={rot} fit />
        </div>
        <div className="pv-full-ctrl">
          <button onClick={() => stepOp('prev')} disabled={step <= 0}>
            ◀
          </button>
          <button className="pv-next" onClick={() => stepOp('next')} disabled={total === 0 || done}>
            {step === 0 ? '▶ COMEÇAR' : done ? 'FIM' : 'PRÓXIMO ▶'}
          </button>
          <span className="pv-count">
            {step}/{total || '—'}
          </span>
          <button onClick={() => stepOp('end')} disabled={done || total === 0}>
            tudo
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="preview">
      <div className="preview-head">
        {tabs}
        <div style={{ display: 'flex', gap: 6 }}>
          {on && (
            <button className="preview-toggle" onClick={() => setFull(true)}>
              ⤢ ampliar
            </button>
          )}
          <button className="preview-toggle" onClick={() => setOn((v) => !v)}>
            {on ? 'ocultar' : 'mostrar'}
          </button>
        </div>
      </div>
      {on && subSel && <div className="preview-head" style={{ paddingTop: 0 }}>{subSel}</div>}
      {on && (
        <div className="preview-stage" onClick={() => setFull(true)}>
          <OverlayFrame view={view} rotate={false} fit={false} />
        </div>
      )}
    </div>
  );
}

/** controles de replay (grava no OBS → coloca no ar → volta ao vivo) */
function ReplayControls({ replayActive }: { replayActive: boolean }) {
  const [obs, setObs] = useState<{ connected: boolean } | null>(null);
  const [msg, setMsg] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const load = () =>
      fetch(`${httpBase()}/api/obs/status`)
        .then((r) => r.json())
        .then((d) => setObs({ connected: !!d.connected }))
        .catch(() => setObs({ connected: false }));
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  const run = async (path: string, okMsg: string) => {
    setMsg('…');
    const r = await replayPost(path);
    setMsg(r.ok ? okMsg : r.error || 'falhou');
    if (r.ok && path === '/api/replay/save') setSaved(true);
    if (r.ok && path === '/api/replay/live') setSaved(false);
  };

  return (
    <>
      <div className="runner-row">
        <button className="primary" onClick={() => run('/api/replay/save', 'replay gravado ✓')}>
          ● GRAVAR REPLAY
        </button>
      </div>
      <div className="runner-row">
        {replayActive ? (
          <button className="bad" onClick={() => run('/api/replay/live', 'ao vivo')}>
            ◀ AO VIVO
          </button>
        ) : (
          <button
            className={saved ? 'good' : ''}
            onClick={() => run('/api/replay/air', 'replay no ar')}
          >
            ▶ REPLAY NO AR
          </button>
        )}
      </div>
      <p className="hint" style={{ textAlign: 'center', margin: 0 }}>
        {obs && !obs.connected ? '⚠️ OBS não conectado' : msg}
      </p>
    </>
  );
}

/** o que o passo N revela */
function stepLabel(step: number, starters: { number: number; name: string }[]): string {
  if (step <= 0) return 'nada no ar';
  if (step === 1) return 'campo + técnico + reservas';
  const p = starters[step - 2];
  return p ? `+ ${p.number} ${p.name}` : 'completo';
}

/** modo operador — avança o "slide" da escalação + controles rápidos de placar. Pra celular. */
export function RunnerView({ onSwitchMode }: { onSwitchMode?: () => void }) {
  const { state, connected, api } = useControlSocket();
  const b = state.lineupBoard;
  const total = 1 + (b?.starters?.length ?? 0);
  const step = b?.step ?? 0;
  const done = step >= total && total > 0;
  const activeSide: 'home' | 'away' = b?.side === 'away' ? 'away' : 'home';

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

      <LivePreview
        step={step}
        total={total}
        done={done}
        activeSide={activeSide}
        refereeOn={!!state.referee?.visible}
      />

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
        <ReplayControls replayActive={!!state.replay?.active} />

        <div className="runner-row">
          <button className="bad" onClick={() => api.score('home', { delta: -1 })}>
            –
          </button>
          <button className="good" onClick={() => api.score('home', { delta: 1 })}>
            + {state.teams.home.shortName}
          </button>
          <span className="mono" style={{ fontSize: 24, fontWeight: 800 }}>
            {state.score.home} - {state.score.away}
          </span>
          <button className="good" onClick={() => api.score('away', { delta: 1 })}>
            + {state.teams.away.shortName}
          </button>
          <button className="bad" onClick={() => api.score('away', { delta: -1 })}>
            –
          </button>
        </div>

        <div className="runner-row" style={{ flexWrap: 'wrap' }}>
          <span className="mono muted" style={{ minWidth: 62 }}>
            acrésc. +{state.clock.stoppageMin}
          </span>
          {[1, 2, 3, 4, 5, 6, 7].map((n) => (
            <button
              key={n}
              className={state.clock.stoppageMin === n ? 'good' : ''}
              style={{ flex: '0 0 auto', minWidth: 40, padding: '12px 8px' }}
              onClick={() => api.clock({ action: 'stoppage', minutes: n })}
            >
              +{n}
            </button>
          ))}
          <button
            className="bad"
            style={{ flex: '0 0 auto', minWidth: 40 }}
            onClick={() => api.clock({ action: 'stoppage', minutes: 0 })}
          >
            ✕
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
