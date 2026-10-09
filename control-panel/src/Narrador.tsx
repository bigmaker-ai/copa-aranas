import { useEffect, useState } from 'react';
import type { MatchEvent, OverlayState, Side } from '@aranas/shared';
import type { useControlSocket } from './useControlSocket.js';

type Ctl = ReturnType<typeof useControlSocket>;
type Api = Ctl['api'];

const KIND_NAME: Record<MatchEvent['kind'], string> = {
  goal: 'Gol', goal_cancel: 'Gol anulado', pen_kick: 'Cobrança de pênalti', card: 'Cartão', sub: 'Substituição', lineup: 'Escalação',
  kickoff: 'Começa o jogo', halftime: 'Intervalo', second_half: '2º tempo', fulltime: 'Fim de jogo',
};

/* ───────────── barra de SUGESTÕES (fica no topo, nas duas telas) ───────────── */

/** o que o ouvinte achou que aconteceu — um toque e vai pro ar */
export function SuggestionBar({ ctl }: { ctl: Ctl }) {
  const { narrador, api } = ctl;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(i);
  }, []);
  if (!narrador.suggestions.length) return null;
  return (
    <div className="sugg-bar">
      {narrador.suggestions.map((s) => {
        const left = s.autoAt ? Math.max(0, Math.ceil((s.autoAt - now) / 1000)) : null;
        return (
          <div key={s.id} className="sugg">
            <div className="sugg-txt">
              <b>{s.label}</b>
              <span className="sugg-heard">🎙 “{s.heard}”</span>
            </div>
            <button className="sugg-ok" onClick={() => api.narradorConfirm(s.id)}>
              {left !== null ? `VAI EM ${left}s · JÁ` : 'CONFIRMAR'}
            </button>
            <button className="sugg-no" title="não aconteceu" onClick={() => api.narradorDismiss(s.id)}>✕</button>
          </div>
        );
      })}
    </div>
  );
}

/* ───────────── controles do OUVINTE ───────────── */

export function NarradorCard({ ctl }: { ctl: Ctl }) {
  const { narrador, api } = ctl;
  const st = narrador.status;
  const [devices, setDevices] = useState<Array<{ name: string; default: boolean }>>([]);
  const [device, setDevice] = useState('');
  const [groq, setGroq] = useState<boolean | null>(null);
  const [msg, setMsg] = useState('');
  const [test, setTest] = useState('');

  useEffect(() => {
    api.narradorInfo().then((r) => {
      if (!r) return;
      setDevice(r.device || '');
      setGroq(r.groq);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const loadDevices = async () => {
    setMsg('procurando microfones…');
    const r = await api.narradorDevices();
    if (r.ok && r.devices) {
      setDevices(r.devices);
      setMsg('');
      if (!device) setDevice((r.devices.find((d) => d.default) ?? r.devices[0])?.name ?? '');
    } else setMsg(r.error ?? 'não consegui listar');
  };

  const auto = st?.auto ?? {};
  return (
    <section className="card">
      <h2>🎙 Ouvinte do narrador</h2>
      <p className="hint">
        Escuta o microfone do narrador e sugere gol, cartão, substituição, início, intervalo e fim. Você confirma com um toque.
      </p>
      <div className="row">
        <span className="pill">
          <span className={`dot ${st?.running ? 'on' : 'off'}`} />
          {st?.running ? `ouvindo · ${st.source}` : 'desligado'}
        </span>
        {st?.engine && <span className="pill">{st.engine.startsWith('groq') ? '☁ Groq grátis' : `💻 ${st.engine}`}</span>}
        {groq !== null && (
          <span className="pill" title="Groq: plano grátis (sem cartão). Sem chave, usa só o Whisper do PC.">
            Groq: {groq ? `ligado · ${st?.groqReqLastMin ?? 0}/18 por min` : 'sem chave (só PC)'}
          </span>
        )}
      </div>
      <div className="row">
        <select value={device} onChange={(e) => setDevice(e.target.value)} onFocus={() => !devices.length && loadDevices()} style={{ flex: 1 }}>
          {device && !devices.some((d) => d.name === device) && <option value={device}>{device}</option>}
          {!device && <option value="">microfone padrão do Windows</option>}
          {devices.map((d) => (
            <option key={d.name} value={d.name}>{d.name}{d.default ? ' (padrão)' : ''}</option>
          ))}
        </select>
        <button className="ghost" onClick={loadDevices}>↻</button>
      </div>
      <PhaseBar ctl={ctl} />
      <div className="row">
        {st?.running ? (
          <button className="bad big" onClick={() => api.narradorStop()}>⏹ PARAR DE OUVIR</button>
        ) : (
          <button className="primary big" onClick={async () => {
            setMsg('ligando… (na 1ª vez pode instalar coisas e baixar o modelo)');
            const r = await api.narradorStart(device);
            setMsg(r.ok ? '' : r.error ?? 'falhou');
          }}>▶ OUVIR O NARRADOR</button>
        )}
      </div>
      {(msg || st?.error) && <p className="hint" style={{ color: '#ff9b8f' }}>{msg || st?.error}</p>}

      {narrador.heard.length > 0 && (
        <div className="heard">
          {narrador.heard.slice(-6).map((h) => (
            <div key={h.t}>
              “{h.text}”
              {h.did?.length ? (
                <b style={{ color: h.did[0].startsWith('⚠') ? '#ffb020' : '#8dff86', marginLeft: 8 }}>→ {h.did.join(' · ')}</b>
              ) : (
                <span style={{ opacity: 0.45, marginLeft: 8 }}>→ (nada)</span>
              )}
            </div>
          ))}
        </div>
      )}

      <span className="field">vai sozinho pro ar (5 s pra cancelar)</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        {(Object.keys(KIND_NAME) as Array<MatchEvent['kind']>).map((k) => (
          <label key={k} className="check">
            <input type="checkbox" checked={auto[k] ?? k === 'pen_kick'} onChange={(e) => api.narradorAuto({ [k]: e.target.checked })} />
            {KIND_NAME[k]}
          </label>
        ))}
      </div>
      <p className="hint">Recomendado: deixar placar/cartão/substituição só confirmando — o narrador fala “quase gol”, revive lances…</p>

      <ClaudeBox base={api.httpBase} />

      <span className="field">testar uma frase (sem microfone)</span>
      <div className="row">
        <input type="text" placeholder="ex: gol do Aranãs, Barros camisa 10" value={test} onChange={(e) => setTest(e.target.value)}
          onKeyDown={async (e) => {
            if (e.key !== 'Enter') return;
            const r = await api.narradorTest(test);
            if (r.ok && Array.isArray(r.events) && r.events.length) return setMsg('');
            // as regras não entenderam: se o Claude estiver ligado, ele tenta
            const ia = await fetch(`${api.httpBase}/api/narrador/ia/test`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: test }) })
              .then((x) => x.json()).catch(() => null);
            setMsg(ia?.passes ? 'as regras não pegaram — mandei pro Claude 🤖 (se ligado), aguarde uns segundos' : 'nada reconhecido nessa frase');
          }} style={{ flex: 1 }} />
      </div>
    </section>
  );
}

/* ───────────── FASE DO JOGO (o que o narrador pode disparar depende dela) ───────────── */

const FASE: Record<string, string> = {
  PRE: '⏳ PRÉ-JOGO — esperando o início', '1H': '▶ 1º TEMPO rolando', HT: '⏸ INTERVALO — esperando o 2º tempo',
  '2H': '▶ 2º TEMPO rolando', ET1: '▶ PRORROGAÇÃO', ET2: '▶ PRORROGAÇÃO', PEN: '🥅 PÊNALTIS', FT: '🏁 FIM DE JOGO',
};
function PhaseBar({ ctl }: { ctl: Ctl }) {
  const p = ctl.state.clock.period;
  const reset = async () => {
    if (!confirm('Voltar ao PRÉ-JOGO? (placar 0×0, apaga os gols registrados, relógio parado)')) return;
    await fetch(`${ctl.api.httpBase}/api/match/reset`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  };
  return (
    <div className="phase-bar">
      <span>fase agora: <b>{FASE[p] ?? p}</b> · placar {ctl.state.score.home}×{ctl.state.score.away}</span>
      {p !== 'PRE' && <button className="ghost" onClick={reset}>↺ voltar ao pré-jogo</button>}
    </div>
  );
}

/* ───────────── CLAUDE TIRA AS DÚVIDAS (opcional) ───────────── */

interface IaInfo {
  ok: boolean;
  enabled: boolean;
  model: string;
  queue: number;
  busy: boolean;
  stats: { calls: number; phrases: number; found: number; inTok: number; outTok: number; costUsd: number; avgMs: number; lastError: string };
  recent: Array<{ at: number; text: string; kind: string }>;
}
const IA_KIND: Record<string, string> = {
  goal: '⚽ gol', goal_cancel: '❌ gol anulado', card: '🟨 cartão', sub: '🔁 substituição', pause: '⏸ parada', resume: '▶ voltou',
  kickoff: '▶ início', halftime: '⏸ intervalo', second_half: '▶ 2º tempo', fulltime: '🏁 fim',
};

function ClaudeBox({ base }: { base: string }) {
  const [d, setD] = useState<IaInfo | null>(null);
  const load = () => fetch(`${base}/api/narrador/ia`).then((r) => r.json()).then(setD).catch(() => {});
  useEffect(() => {
    load();
    const i = setInterval(load, 3000);
    return () => clearInterval(i);
  }, [base]);
  if (!d) return null;
  const set = (body: unknown) =>
    fetch(`${base}/api/narrador/ia`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(load);
  const s = d.stats;
  return (
    <div className="ia-box">
      <label className="check">
        <input type="checkbox" checked={d.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <b>🤖 Claude tira as dúvidas</b> — o que as regras não entenderem vai pro Claude (usa a conta do Claude Code deste PC)
      </label>
      {d.enabled && (
        <>
          <div className="row" style={{ alignItems: 'center' }}>
            <span className="hint" style={{ margin: 0 }}>modelo</span>
            <select value={d.model} onChange={(e) => set({ model: e.target.value })} style={{ flex: '0 0 auto' }}>
              <option value="haiku">Haiku (leve, gasta menos)</option>
              <option value="sonnet">Sonnet (mais esperto, gasta mais)</option>
            </select>
            <span className="hint" style={{ margin: 0 }}>{d.busy ? '🤖 pensando…' : d.queue ? `${d.queue} frase(s) na fila` : ''}</span>
          </div>
          <p className="hint" style={{ margin: 0 }}>
            Neste jogo: {s.calls} consulta(s) · {s.phrases} frase(s) · {s.found} acontecimento(s) achado(s)
            {s.calls > 0 && ` · ~${Math.round(s.avgMs / 100) / 10} s cada · ${((s.inTok + s.outTok) / 1000).toFixed(1)} mil tokens (≈ US$ ${s.costUsd.toFixed(3)} se fosse pago à parte)`}
          </p>
          {s.lastError && <p className="hint" style={{ margin: 0, color: '#ff9b8f' }}>⚠ {s.lastError}</p>}
          {d.recent.length > 0 && (
            <div className="heard">
              {d.recent.slice(-3).map((r) => (
                <div key={r.at}>{IA_KIND[r.kind] ?? r.kind} ← “{r.text}”</div>
              ))}
            </div>
          )}
          <p className="hint" style={{ margin: 0 }}>O que o Claude acha aparece como sugestão com 🤖 — nunca vai sozinho pro ar; você confirma.</p>
        </>
      )}
    </div>
  );
}

/* ───────────── MOMENTOS DO JOGO (botões manuais) ───────────── */

interface RP { name: string; number: number }
export function rosterSide(state: OverlayState, side: Side): RP[] {
  const st = state as OverlayState & { lineupStore?: Partial<Record<Side, { starters?: RP[]; reserves?: RP[] }>> };
  const b = st.lineupStore?.[side];
  const list: RP[] = [...(b?.starters ?? []), ...(b?.reserves ?? [])];
  for (const p of state.lineups?.[side]?.players ?? []) if (!list.some((x) => x.number === p.number)) list.push(p);
  return list.filter((p) => p.name).sort((a, b2) => a.number - b2.number);
}

export function MomentsCard({ ctl }: { ctl: Ctl }) {
  const { state, api } = ctl;
  const [side, setSide] = useState<Side>('home');
  const [out, setOut] = useState('');
  const [inn, setInn] = useState('');
  const [cardP, setCardP] = useState('');
  const [msg, setMsg] = useState('');
  const roster = rosterSide(state, side);
  const pick = (v: string) => roster.find((p) => `${p.number}|${p.name}` === v);
  const fire = async (ev: MatchEvent) => {
    const r = await api.matchEvent(ev);
    setMsg(r.ok ? '' : r.error ?? 'falhou');
  };
  const P = state.clock.period;
  const opt = (p: RP) => <option key={`${p.number}|${p.name}`} value={`${p.number}|${p.name}`}>{p.number} — {p.name}</option>;

  return (
    <section className="card">
      <h2>Momentos do jogo</h2>
      <p className="hint">Cada botão faz tudo junto: relógio + placar entrando/saindo + a tela animada.</p>
      <div className="row moments">
        <button className={P === 'PRE' ? 'primary' : ''} onClick={() => fire({ kind: 'kickoff' })}>▶ Começa o jogo</button>
        <button className={P === '1H' ? 'primary' : ''} onClick={() => fire({ kind: 'halftime' })}>⏸ Intervalo</button>
        <button className={P === 'HT' ? 'primary' : ''} onClick={() => fire({ kind: 'second_half' })}>▶ 2º tempo</button>
        <button className={P === '2H' ? 'primary' : ''} onClick={() => fire({ kind: 'fulltime' })}>🏁 Fim de jogo</button>
      </div>

      <span className="field">time</span>
      <div className="row">
        <select value={side} onChange={(e) => { setSide(e.target.value as Side); setOut(''); setInn(''); setCardP(''); }} style={{ flex: 1 }}>
          <option value="home">{state.teams.home.name}</option>
          <option value="away">{state.teams.away.name}</option>
        </select>
      </div>

      <span className="field">substituição</span>
      <div className="row">
        <select value={out} onChange={(e) => setOut(e.target.value)} style={{ flex: 1 }}>
          <option value="">▼ sai…</option>{roster.map(opt)}
        </select>
        <select value={inn} onChange={(e) => setInn(e.target.value)} style={{ flex: 1 }}>
          <option value="">▲ entra…</option>{roster.map(opt)}
        </select>
      </div>
      <div className="row">
        <button className="primary" disabled={!out || !inn} onClick={() => {
          const o = pick(out), i = pick(inn);
          fire({ kind: 'sub', team: side, playerOut: o?.name, numberOut: o?.number, playerIn: i?.name, numberIn: i?.number });
        }}>🔁 MOSTRAR SUBSTITUIÇÃO</button>
      </div>

      <span className="field">cartão</span>
      <div className="row">
        <select value={cardP} onChange={(e) => setCardP(e.target.value)} style={{ flex: 1 }}>
          <option value="">jogador…</option>{roster.map(opt)}
        </select>
        {(['yellow', 'red'] as const).map((c) => (
          <button key={c} disabled={!cardP} style={{ background: c === 'red' ? '#ff2b3d' : '#ffd21f', color: '#111', fontWeight: 800 }}
            onClick={() => { const p = pick(cardP); fire({ kind: 'card', team: side, card: c, player: p?.name, number: p?.number }); }}>
            {c === 'red' ? 'VERMELHO' : 'AMARELO'}
          </button>
        ))}
      </div>
      <span className="field">gol anulado</span>
      <div className="row">
        <button className="ghost" disabled={state.score[side] <= 0}
          onClick={() => { if (confirm(`Anular 1 gol do ${state.teams[side].name}? (o placar volta ${state.score.home}×${state.score.away} → ${side === 'home' ? state.score.home - 1 : state.score.home}×${side === 'away' ? state.score.away - 1 : state.score.away})`)) fire({ kind: 'goal_cancel', team: side }); }}>
          ❌ ANULAR GOL DO {state.teams[side].shortName || state.teams[side].name}
        </button>
      </div>
      {roster.length === 0 && <p className="hint">Sem elenco desse time — monte a escalação na aba Escalação.</p>}
      {msg && <p className="hint" style={{ color: '#ff9b8f' }}>{msg}</p>}
    </section>
  );
}
