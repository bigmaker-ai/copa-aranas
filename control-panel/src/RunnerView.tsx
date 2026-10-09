import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Replay } from '@aranas/shared';
import { useControlSocket } from './useControlSocket.js';
import { SuggestionBar } from './Narrador.js';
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

interface RefData {
  main?: string;
  assistant1?: string;
  assistant2?: string;
  fourth?: string;
}

/** edição rápida da arbitragem no operador (aparece na aba "arbitragem" da prévia) */
function RefereeQuick({ data: r, on }: { data: RefData; on: boolean }) {
  const [f, setF] = useState<RefData>({
    main: r.main ?? '',
    assistant1: r.assistant1 ?? '',
    assistant2: r.assistant2 ?? '',
    fourth: r.fourth ?? '',
  });
  const [saved, setSaved] = useState(true);

  const fields: [keyof RefData, string][] = [
    ['main', 'Árbitro'],
    ['assistant1', 'Assistente 1'],
    ['assistant2', 'Assistente 2'],
    ['fourth', '4º árbitro'],
  ];

  const save = async () => {
    await fetch(`${httpBase()}/api/referee`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(f),
    }).catch(() => {});
    setSaved(true);
  };

  return (
    <div className="ref-quick">
      {fields.map(([k, label]) => (
        <input
          key={k}
          placeholder={label}
          value={f[k] ?? ''}
          onChange={(e) => {
            setF({ ...f, [k]: e.target.value });
            setSaved(false);
          }}
          onBlur={save}
        />
      ))}
      <div className="runner-row">
        <button className={saved ? '' : 'primary'} onClick={save}>
          {saved ? 'salvo ✓' : 'salvar'}
        </button>
        <button
          className={on ? 'bad' : 'good'}
          onClick={async () => {
            if (!saved) await save();
            refereeVisible(!on);
          }}
        >
          {on ? '■ tirar do ar' : '▶ colocar no ar'}
        </button>
      </div>
    </div>
  );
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
  referee,
}: {
  step: number;
  total: number;
  done: boolean;
  activeSide: 'home' | 'away';
  refereeOn: boolean;
  referee: RefData;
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

  // sub-seletor conforme a aba: casa/visitante na escalação
  const sideSel = (view === 'lineup' || view === 'all') && (
    <div className="preview-tabs">
      <button className={activeSide === 'home' ? 'active' : ''} onClick={() => lineupSide('home')}>
        casa
      </button>
      <button className={activeSide === 'away' ? 'active' : ''} onClick={() => lineupSide('away')}>
        visitante
      </button>
    </div>
  );
  const refToggle = view === 'referee' && (
    <div className="preview-tabs">
      <button className={refereeOn ? 'active' : ''} onClick={() => refereeVisible(!refereeOn)}>
        {refereeOn ? '■ tirar do ar' : '▶ colocar no ar'}
      </button>
    </div>
  );

  if (full) {
    return (
      <div className={`pv-full${rot ? ' rot' : ''}`}>
        <div className="pv-full-top">
          {tabs}
          {sideSel}
          {refToggle}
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
      {on && sideSel && <div className="preview-head" style={{ paddingTop: 0 }}>{sideSel}</div>}
      {on && view === 'referee' && (
        <div className="preview-head" style={{ paddingTop: 0, display: 'block' }}>
          <RefereeQuick data={referee} on={refereeOn} />
        </div>
      )}
      {on && (
        <div className="preview-stage" onClick={() => setFull(true)}>
          <OverlayFrame view={view} rotate={false} fit={false} />
        </div>
      )}
    </div>
  );
}

interface CamInfo {
  id: string;
  label: string;
  recording: boolean;
}
interface TargetInfo {
  id: string;
  name: string;
  speed: number;
}
interface SeqInfo {
  id: string;
  name: string;
}

function fmtClip(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** operar o replay que está no ar: pausar · câmera lenta na hora · avançar/voltar */
function ReplayJog({ api }: { api: ReturnType<typeof useControlSocket>['api'] }) {
  const [st, setSt] = useState({ paused: false, cursorMs: 0, durationMs: 0, speed: 100 });
  const [scrubbing, setScrubbing] = useState(false);

  useEffect(() => {
    let alive = true;
    const tick = () =>
      fetch(`${httpBase()}/api/replay/status`)
        .then((r) => r.json())
        .then((d) => {
          if (alive && d && d.ok && !scrubbing)
            setSt({
              paused: !!d.paused,
              cursorMs: d.cursorMs || 0,
              durationMs: d.durationMs || 0,
              speed: d.speed || 100,
            });
        })
        .catch(() => {});
    tick();
    const t = setInterval(tick, 350);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [scrubbing]);

  const dur = st.durationMs || 1;
  const ctrl = (b: Parameters<typeof api.replayControl>[0]) => api.replayControl(b);

  return (
    <div className="runner-sec">
      <span className="field">operar replay no ar</span>
      <div className="runner-row" style={{ gap: 8 }}>
        <span className="mono" style={{ fontSize: 13, minWidth: 92 }}>
          {fmtClip(st.cursorMs)} / {fmtClip(st.durationMs)}
        </span>
        <input
          type="range"
          min={0}
          max={dur}
          value={Math.min(st.cursorMs, dur)}
          style={{ flex: 1 }}
          onChange={(e) => {
            setScrubbing(true);
            setSt((s) => ({ ...s, cursorMs: Number(e.target.value) }));
          }}
          onMouseUp={(e) => {
            ctrl({ action: 'seek', toMs: Number((e.target as HTMLInputElement).value) });
            setScrubbing(false);
          }}
          onTouchEnd={() => {
            ctrl({ action: 'seek', toMs: st.cursorMs });
            setScrubbing(false);
          }}
        />
      </div>
      <div className="runner-row">
        <button onClick={() => ctrl({ action: 'seek', offsetMs: -2000 })}>◀◀ 2s</button>
        <button onClick={() => ctrl({ action: 'seek', offsetMs: -500 })}>◀ ½s</button>
        <button
          className={st.paused ? 'good' : 'bad'}
          onClick={() => ctrl({ action: st.paused ? 'play' : 'pause' })}
        >
          {st.paused ? '▶ seguir' : '⏸ pausar'}
        </button>
        <button onClick={() => ctrl({ action: 'seek', offsetMs: 500 })}>½s ▶</button>
        <button onClick={() => ctrl({ action: 'seek', offsetMs: 2000 })}>2s ▶▶</button>
      </div>
      <div className="runner-row">
        <label className="field" style={{ margin: 0, flex: 1 }}>
          velocidade
        </label>
        {[100, 65, 50, 25].map((v) => (
          <button
            key={v}
            className={st.speed === v ? 'primary' : ''}
            onClick={() => ctrl({ action: 'speed', speed: v })}
          >
            {v}%
          </button>
        ))}
      </div>
    </div>
  );
}

/** controles de replay no operador: grava takes → fila/câmera lenta → no ar */
function ReplayControls({
  state,
  api,
}: {
  state: ReturnType<typeof useControlSocket>['state'];
  api: ReturnType<typeof useControlSocket>['api'];
}) {
  const r: Replay = state.replay ?? {
    active: false,
    label: 'REPLAY',
    takes: [],
    queue: [],
    speed: 100,
    nowPlaying: null,
  };
  const active = !!r.active;
  const takes = (r.takes ?? []).slice(0, 6);
  const [obs, setObs] = useState<{ connected: boolean } | null>(null);
  const [cams, setCams] = useState<CamInfo[]>([]);
  const [targets, setTargets] = useState<TargetInfo[]>([]);
  const [sequences, setSequences] = useState<SeqInfo[]>([]);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const load = () =>
      fetch(`${httpBase()}/api/obs/status`)
        .then((x) => x.json())
        .then((d) => {
          setObs({ connected: !!d.connected });
          setCams(Array.isArray(d.cams) ? d.cams : []);
          setTargets(Array.isArray(d.replayTargets) ? d.replayTargets : []);
          setSequences(Array.isArray(d.replaySequences) ? d.replaySequences : []);
        })
        .catch(() => setObs({ connected: false }));
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);

  const flash = async (p: Promise<{ ok: boolean; error?: string }>, okMsg: string) => {
    setMsg('…');
    const res = await p;
    setMsg(res.ok ? okMsg : res.error || 'falhou');
  };
  const sponsor = () => flash(replayPost('/api/sponsor/frame'), 'patrocínio no ar');
  const air = (t: TargetInfo) => flash(api.replayAir({ target: t.id }), `${t.name} no ar`);

  return (
    <>
      <div className="runner-row">
        <button onClick={sponsor}>🏷️ PATROCÍNIO</button>
        <button className="primary" onClick={() => flash(api.replaySave(), 'take gravado ✓')}>
          ● GRAVAR
        </button>
      </div>

      <div className="runner-row">
        {active ? (
          <button className="bad" onClick={() => flash(api.replayLive(), 'ao vivo')}>
            ◀ AO VIVO
          </button>
        ) : targets.length ? (
          targets.map((t, i) => (
            <button key={t.id} className={i === 0 ? 'good' : ''} onClick={() => air(t)}>
              ▶ {t.name}
            </button>
          ))
        ) : (
          <button disabled>sem estilo de replay</button>
        )}
      </div>

      {active && <ReplayJog api={api} />}

      {!active && sequences.length > 0 && (
        <div className="runner-row">
          {sequences.map((s) => (
            <button
              key={s.id}
              className="primary"
              onClick={() => flash(api.replaySequence(s.id), `${s.name} no ar`)}
            >
              ▶▶ {s.name}
            </button>
          ))}
        </div>
      )}

      {takes.length > 0 && (
        <div className="runner-takes">
          {takes.map((t) => (
            <div className="runner-row" key={t.id} style={{ fontSize: 13, alignItems: 'center' }}>
              <div
                style={{
                  width: 52,
                  height: 30,
                  borderRadius: 4,
                  flex: 'none',
                  background: t.thumb
                    ? `center/cover no-repeat url(${httpBase()}${t.thumb})`
                    : '#0c1512',
                  border: '1px solid #244',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {!t.thumb && (t.kind === 'cam' ? '🎥' : '📼')}
              </div>
              <span style={{ flex: 1 }}>
                {t.label}
                {t.recording ? ' · gravando' : ''}
                {r.nowPlaying === t.id ? ' · NO AR' : ''}
              </span>
              <button
                className="good"
                disabled={active || t.recording}
                onClick={() => flash(api.replayAir({ ids: [t.id] }), `${t.label} no ar`)}
              >
                ▶
              </button>
              <button className="bad" onClick={() => api.replayDeleteTake(t.id)}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {cams.map((c) => (
        <div className="runner-row" key={c.id}>
          <span style={{ flex: 1, fontSize: 13 }}>
            <span className={`dot ${c.recording ? 'on' : 'off'}`} style={{ marginRight: 6 }} />
            {c.label}
          </span>
          <button
            className={c.recording ? 'bad' : 'good'}
            onClick={() => flash(api.camRec(c.id, !c.recording), c.recording ? 'take salvo ✓' : 'gravando')}
          >
            {c.recording ? '■ parar' : '● gravar'}
          </button>
        </div>
      ))}

      <p className="hint" style={{ textAlign: 'center', margin: 0 }}>
        {obs && !obs.connected ? '⚠️ OBS não conectado' : msg}
      </p>
    </>
  );
}

/** o que o passo N revela */
function stepLabel(step: number, starters: { number: number; name: string }[]): string {
  if (step <= 0) return 'nada no ar';
  if (step === 1) return 'campo + comissão + reservas';
  const p = starters[step - 2];
  return p ? `+ ${p.number} ${p.name}` : 'completo';
}

/** modo operador — avança o "slide" da escalação + controles rápidos de placar. Pra celular. */
export function RunnerView({ onSwitchMode }: { onSwitchMode?: () => void }) {
  const ctl = useControlSocket();
  const { state, connected, api } = ctl;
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

      <SuggestionBar ctl={ctl} />

      <LivePreview
        step={step}
        total={total}
        done={done}
        activeSide={activeSide}
        refereeOn={!!state.referee?.visible}
        referee={state.referee ?? {}}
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
        <span className="field">momentos do jogo</span>
        <div className="runner-row">
          <button onClick={() => api.matchEvent({ kind: 'kickoff' })}>▶ início</button>
          <button onClick={() => api.matchEvent({ kind: 'halftime' })}>⏸ intervalo</button>
          <button onClick={() => api.matchEvent({ kind: 'second_half' })}>▶ 2º tempo</button>
          <button onClick={() => api.matchEvent({ kind: 'fulltime' })}>🏁 fim</button>
        </div>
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
        <ReplayControls state={state} api={api} />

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

        <div className="runner-row">
          <label className="field" style={{ margin: 0, flex: 1 }}>
            acréscimos
          </label>
          <select
            value={state.clock.stoppageMin}
            onChange={(e) => api.clock({ action: 'stoppage', minutes: Number(e.target.value) })}
            style={{ flex: 1, fontSize: 16, padding: '12px 10px' }}
          >
            <option value={0}>sem acréscimo</option>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15].map((n) => (
              <option key={n} value={n}>
                +{n} min
              </option>
            ))}
          </select>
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
