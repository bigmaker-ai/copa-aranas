import { useEffect, useState } from 'react';
import {
  PERIOD_LABEL,
  elapsedInPeriodMs,
  formatClock,
  type Period,
  type Replay,
  type Side,
} from '@aranas/shared';
import { useControlSocket } from './useControlSocket.js';
import { LineupTab } from './LineupTab.js';
import { ConnectCard } from './ConnectCard.js';
import { MomentsCard, NarradorCard, SuggestionBar } from './Narrador.js';
import { PrepTab } from './PrepTab.js';
import { LancesCard } from './LancesCard.js';
import { CelAlert } from './EquipeCard.js';
import { ObsFixButton } from './ObsFixButton.js';
import { PatroAlert, PatrocinioCard } from './PatrocinioCard.js';
import { ArtilheiroCard } from './ArtilheiroCard.js';
import { PenaltyCard } from './PenaltyCard.js';
import { BancoCard } from './BancoCard.js';
import { TelasCard } from './TelasCard.js';
import { GravacaoCard } from './GravacaoCard.js';
import { TabelaCard } from './TabelaCard.js';
import { RedeTab } from './RedeTab.js';
import { PhoneAirSelect, ReplayTailSelect } from './QuickTimes.js';
import { PremiosTab } from './PremiosTab.js';
import { BolhaCard } from './MarcaCard.js';

const PERIODS: Period[] = ['PRE', '1H', 'HT', '2H', 'ET1', 'ET2', 'PEN', 'FT'];

type Tab = 'preparar' | 'jogo' | 'premios' | 'escalacao' | 'rede' | 'ajustes';

/** ?tab=preparar (o ícone "Copa Aranãs" abre direto na lista de preparação) */
function initialTab(): Tab {
  const t = new URLSearchParams(location.search).get('tab');
  return t === 'preparar' || t === 'jogo' || t === 'premios' || t === 'escalacao' || t === 'rede' || t === 'ajustes' ? t : 'jogo';
}

/** só o editor de escalação (o mesmo da aba Escalação) — usado pela ⚙ do app da equipe no celular */
export function OnlyLineup() {
  const { state, connected } = useControlSocket();
  return (
    <div className="app" style={{ paddingTop: 8 }}>
      <LineupTab state={state} connected={connected} />
    </div>
  );
}

/** só a aba Prêmios (campeão + prêmios da Copa) — aberta dentro do app da equipe (/movel) */
export function OnlyPremios() {
  const { state, api } = useControlSocket();
  return (
    <div className="app" style={{ paddingTop: 8 }}>
      <PremiosTab state={state} cue={api.cue} patch={api.patch} />
    </div>
  );
}

/** só a aba Preparar (confronto do dia, link da transmissão, checklist) — aberta dentro do app da equipe (/movel) */
export function OnlyPreparar() {
  const { state } = useControlSocket();
  return (
    <div className="app" style={{ paddingTop: 8 }}>
      <PrepTab onGoto={() => {}} gameRunning={!['PRE', 'FT'].includes(state.clock.period) || state.score.home + state.score.away > 0} />
    </div>
  );
}

export default function App({ onSwitchMode }: { onSwitchMode?: () => void }) {
  const ctl = useControlSocket();
  const { state, connected, clients, sheets, api } = ctl;
  const [tab, setTab] = useState<Tab>(initialTab);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="mark">⚽</span>
          {state.competition} · Painel
        </div>
        <div className="status">
          <span className="pill">
            <span className={`dot ${connected ? 'on' : 'off'}`} />
            {connected ? 'conectado' : 'sem servidor'}
          </span>
          <span className="pill">{clients.overlay} overlay(s)</span>
          <button
            className="mode-switch"
            title="Abre o Replay Studio: pausa, câmera lenta, zoom e linha de impedimento"
            onClick={() => window.open(`${api.httpBase}/replay-studio`, 'replay-studio', 'width=1500,height=900')}
          >
            🎬 Replay Studio
          </button>
          <ObsFixButton />
          {onSwitchMode && (
            <button className="mode-switch" onClick={onSwitchMode}>
              ▶ modo operador
            </button>
          )}
        </div>
      </header>

      <nav className="tabs">
        <button className={tab === 'preparar' ? 'active' : ''} onClick={() => setTab('preparar')}>
          <span className="ico">✅</span> Preparar
        </button>
        <button className={tab === 'jogo' ? 'active' : ''} onClick={() => setTab('jogo')}>
          <span className="ico">🎬</span> Jogo
        </button>
        <button className={tab === 'premios' ? 'active' : ''} onClick={() => setTab('premios')}>
          <span className="ico">🏆</span> Prêmios
        </button>
        <button className={tab === 'escalacao' ? 'active' : ''} onClick={() => setTab('escalacao')}>
          <span className="ico">📋</span> Escalação
        </button>
        <button className={tab === 'rede' ? 'active' : ''} onClick={() => setTab('rede')}>
          <span className="ico">📶</span> Rede
        </button>
        <button className={tab === 'ajustes' ? 'active' : ''} onClick={() => setTab('ajustes')}>
          <span className="ico">⚙️</span> Ajustes
        </button>
      </nav>

      <CelAlert />
      <PatroAlert />
      <SuggestionBar ctl={ctl} />

      {tab === 'jogo' && (
        <div className="grid">
          <MomentsCard ctl={ctl} />
          <LancesCard />
          <ArtilheiroCard state={state} />
          <BancoCard state={state} />
          <PenaltyCard state={state} />
          <TabelaCard />
          <TelasCard />
          <PatrocinioCard />
          <BolhaCard />
          <NarradorCard ctl={ctl} />
          <ScoreCard state={state} api={api} />
          <ClockCard state={state} api={api} />
          <CuesCard state={state} api={api} />
          <GoalCard state={state} api={api} />
          <ReplayCard state={state} api={api} />
          <GravacaoCard />
          <LowerThirdCard state={state} api={api} />
        </div>
      )}

      {tab === 'premios' && <PremiosTab state={state} cue={api.cue} patch={api.patch} />}

      {tab === 'preparar' && (
        <PrepTab
          onGoto={(t) => setTab(t as Tab)}
          gameRunning={!['PRE', 'FT'].includes(state.clock.period) || state.score.home + state.score.away > 0}
        />
      )}

      {tab === 'escalacao' && <LineupTab state={state} connected={connected} />}
      {tab === 'rede' && <RedeTab />}

      {tab === 'ajustes' && (
        <div className="grid">
          <ConnectCard />
          <CompetitionCard state={state} api={api} />
          <TeamsCard state={state} api={api} />
          <DisplayCard state={state} api={api} />
          <SponsorRotationCard state={state} api={api} />
          <SheetsCard sheets={sheets} api={api} />
          <LineupCard state={state} api={api} />
        </div>
      )}
    </div>
  );
}

type Api = ReturnType<typeof useControlSocket>['api'];
type State = ReturnType<typeof useControlSocket>['state'];

/* ───────────────────────── Competição ───────────────────────── */

function CompetitionCard({ state, api }: { state: State; api: Api }) {
  return (
    <section className="card">
      <h2>Competição</h2>
      <div className="row">
        <input
          type="text"
          value={state.competition}
          onChange={(e) => api.patch({ competition: e.target.value })}
          placeholder="Nome da competição"
        />
      </div>
      <div className="row">
        <input
          type="text"
          style={{ width: 90 }}
          value={state.season}
          onChange={(e) => api.patch({ season: e.target.value })}
          placeholder="Ano"
        />
        <input
          type="text"
          value={state.sponsorName}
          onChange={(e) => api.patch({ sponsorName: e.target.value })}
          placeholder="Patrocinador"
        />
      </div>
    </section>
  );
}

/* ───────────────────────── Times ───────────────────────── */

function TeamsCard({ state, api }: { state: State; api: Api }) {
  return (
    <section className="card">
      <h2>Times</h2>
      {(['home', 'away'] as Side[]).map((side) => {
        const t = state.teams[side];
        return (
          <div key={side} style={{ marginBottom: 14 }}>
            <label className="field">{side === 'home' ? 'Mandante' : 'Visitante'}</label>
            <div className="row">
              <input
                type="text"
                value={t.name}
                onChange={(e) => api.patch({ teams: { [side]: { name: e.target.value } } as any })}
                placeholder="Nome"
              />
              <input
                type="text"
                style={{ width: 80 }}
                value={t.shortName}
                onChange={(e) =>
                  api.patch({ teams: { [side]: { shortName: e.target.value.toUpperCase() } } as any })
                }
                placeholder="SIG"
              />
              <input
                type="color"
                value={t.color}
                onChange={(e) => api.patch({ teams: { [side]: { color: e.target.value } } as any })}
                style={{ width: 44, padding: 2 }}
              />
            </div>
            <div className="row">
              <input
                type="text"
                value={t.city ?? ''}
                onChange={(e) =>
                  api.patch({ teams: { [side]: { city: e.target.value.toUpperCase() } } as any })
                }
                placeholder="Cidade-UF (ex: CAPELINHA-MG)"
              />
            </div>
            <div className="row">
              <LogoUpload
                label="escudo"
                onPick={(f) => api.uploadLogo(side, f)}
                current={t.logoUrl}
              />
              <label className="field" style={{ margin: 0 }}>
                tamanho
              </label>
              <input
                type="range"
                min={0.5}
                max={1.7}
                step={0.05}
                value={t.logoScale ?? 1}
                onChange={(e) =>
                  api.patch({ teams: { [side]: { logoScale: Number(e.target.value) } } as any })
                }
                style={{ flex: 1 }}
              />
              <span className="mono muted" style={{ width: 40 }}>
                {(t.logoScale ?? 1).toFixed(2)}
              </span>
            </div>
          </div>
        );
      })}
    </section>
  );
}

/* ───────────────────────── upload de imagem ───────────────────────── */

function LogoUpload({
  label,
  current,
  onPick,
}: {
  label: string;
  current?: string;
  onPick: (f: File) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <>
      <label
        className={busy ? 'ghost' : 'primary'}
        style={{
          font: 'inherit',
          fontWeight: 600,
          borderRadius: 8,
          padding: '8px 12px',
          cursor: 'pointer',
          border: '1px solid var(--stroke)',
          background: busy ? 'transparent' : 'var(--blue)',
        }}
      >
        {busy ? 'enviando…' : current ? `trocar ${label}` : `importar ${label}`}
        <input
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setBusy(true);
            setErr('');
            const r = await onPick(f).catch((x) => ({ ok: false, error: String(x) }));
            setBusy(false);
            if (!r.ok) setErr(r.error ?? 'falhou');
          }}
        />
      </label>
      {err && <span style={{ color: 'var(--red)', fontSize: 11 }}>{err}</span>}
    </>
  );
}

/* ───────────────────────── Placar ───────────────────────── */

function ScoreCard({ state, api }: { state: State; api: Api }) {
  return (
    <section className="card">
      <h2>Placar</h2>
      {(['home', 'away'] as Side[]).map((side) => (
        <div className="row" key={side}>
          <span style={{ flex: 1, fontWeight: 700 }}>{state.teams[side].shortName}</span>
          <button className="bad" onClick={() => api.score(side, { delta: -1 })}>
            –
          </button>
          <span className="score-big">{state.score[side]}</span>
          <button className="good" onClick={() => api.score(side, { delta: +1 })}>
            +
          </button>
        </div>
      ))}
      <div className="row">
        <button className="ghost" onClick={() => api.patch({ score: { home: 0, away: 0 } })}>
          zerar placar
        </button>
      </div>
    </section>
  );
}

/* ───────────────────────── Cronômetro ───────────────────────── */

function ClockCard({ state, api }: { state: State; api: Api }) {
  const { clock } = state;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(i);
  }, []);
  void tick;

  const [edit, setEdit] = useState('');
  const live = formatClock(elapsedInPeriodMs(clock, Date.now()));

  const applyTime = () => {
    const m = /^(\d{1,3}):(\d{2})$/.exec(edit.trim());
    if (!m) return;
    const ms = (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) * 1000;
    api.clock({ action: 'set', ms });
    setEdit('');
  };

  return (
    <section className="card">
      <h2>Cronômetro</h2>
      <div className="row">
        <select
          value={clock.period}
          onChange={(e) => api.clock({ action: 'period', period: e.target.value as Period })}
        >
          {PERIODS.map((p) => (
            <option key={p} value={p}>
              {PERIOD_LABEL[p]}
            </option>
          ))}
        </select>
        <span className="score-big mono" style={{ fontSize: 32 }}>
          {live}
        </span>
        <span className="pill">
          <span className={`dot ${clock.running ? 'on' : 'off'}`} />
          {clock.running ? 'correndo' : 'parado'}
        </span>
      </div>
      <div className="row">
        {clock.running ? (
          <button className="bad" onClick={() => api.clock({ action: 'pause' })}>
            ⏸ pausar
          </button>
        ) : (
          <button className="good" onClick={() => api.clock({ action: 'start' })}>
            ▶ iniciar
          </button>
        )}
        <input
          type="text"
          style={{ width: 90 }}
          placeholder="mm:ss"
          value={edit}
          onChange={(e) => setEdit(e.target.value)}
        />
        <button onClick={applyTime}>corrigir tempo</button>
      </div>
      <div className="row" style={{ rowGap: 6 }}>
        <label className="field" style={{ margin: 0, width: '100%' }}>
          Acréscimos <span className="muted">(atual: +{clock.stoppageMin})</span>
        </label>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15].map((n) => (
          <button
            key={n}
            className={clock.stoppageMin === n ? 'primary' : 'ghost'}
            style={{ padding: '6px 10px' }}
            onClick={() => api.clock({ action: 'stoppage', minutes: n })}
          >
            +{n}
          </button>
        ))}
      </div>
      <div className="row">
        <button
          className="ghost"
          onClick={() => api.clock({ action: 'stoppage', minutes: Math.max(0, clock.stoppageMin - 1) })}
        >
          − 1 min
        </button>
        <button
          className="ghost"
          onClick={() => api.clock({ action: 'stoppage', minutes: clock.stoppageMin + 1 })}
        >
          + 1 min
        </button>
        <button className="bad" onClick={() => api.clock({ action: 'stoppage', minutes: 0 })}>
          limpar
        </button>
      </div>
    </section>
  );
}

/* ───────────────────────── Cues / visibilidade ───────────────────────── */

function CuesCard({ state, api }: { state: State; api: Api }) {
  const v = state.visibility;
  return (
    <section className="card">
      <h2>No ar</h2>
      <Toggle label="Placar" on={v.scoreboard}
        onShow={() => api.cue({ name: 'scoreboard:show' })}
        onHide={() => api.cue({ name: 'scoreboard:hide' })} />
      <Toggle label="Cronômetro" on={v.clock}
        onShow={() => api.cue({ name: 'clock:show' })}
        onHide={() => api.cue({ name: 'clock:hide' })} />

      <div className="row">
        <span style={{ flex: 1 }}>Centro do placar</span>
        <button className={v.centerMode === 'score' ? 'primary' : 'ghost'}
          onClick={() => api.cue({ name: 'center:score' })}>
          números
        </button>
        <button className={v.centerMode === 'sponsor' ? 'primary' : 'ghost'}
          onClick={() => api.cue({ name: 'center:sponsor' })}>
          patrocinador
        </button>
      </div>
      <div className="row">
        <span className="muted" style={{ flex: 1 }}>
          logo do patrocinador (centro){state.centerSponsorUrl ? ' ✓' : ''}
        </span>
        <LogoUpload label="logo" onPick={(f) => api.uploadLogo('sponsor', f)}
          current={state.centerSponsorUrl} />
      </div>

      <div className="row">
        <span style={{ flex: 1 }}>Escalação</span>
        <button className={v.lineup === 'home' ? 'primary' : 'ghost'}
          onClick={() => api.cue({ name: 'lineup:show', team: 'home' })}>
          {state.teams.home.shortName}
        </button>
        <button className={v.lineup === 'away' ? 'primary' : 'ghost'}
          onClick={() => api.cue({ name: 'lineup:show', team: 'away' })}>
          {state.teams.away.shortName}
        </button>
        <button className="bad" onClick={() => api.cue({ name: 'lineup:hide' })}>
          esconder
        </button>
      </div>
    </section>
  );
}

function Toggle({
  label,
  on,
  onShow,
  onHide,
}: {
  label: string;
  on: boolean;
  onShow: () => void;
  onHide: () => void;
}) {
  return (
    <div className="row">
      <span style={{ flex: 1 }}>
        {label} <span className="muted">{on ? '(no ar)' : ''}</span>
      </span>
      <button className={on ? 'ghost' : 'good'} onClick={onShow}>
        mostrar
      </button>
      <button className={on ? 'bad' : 'ghost'} onClick={onHide}>
        esconder
      </button>
    </div>
  );
}

/* ───────────────────────── Exibição: tamanho + rodízio nome/cidade ───────────────────────── */

function DisplayCard({ state, api }: { state: State; api: Api }) {
  const ns = state.nameSwap;
  const setNameSwap = (p: Partial<typeof ns>) => api.patch({ nameSwap: { ...ns, ...p } });

  return (
    <section className="card">
      <h2>Exibição do placar</h2>

      <div className="row">
        <label className="field" style={{ margin: 0 }}>
          Tamanho da arte
        </label>
        <input
          type="range"
          min={0.2}
          max={0.85}
          step={0.01}
          value={state.scoreboardScale}
          onChange={(e) => api.patch({ scoreboardScale: Number(e.target.value) })}
          style={{ flex: 1 }}
        />
        <span className="mono muted" style={{ width: 44 }}>
          {state.scoreboardScale.toFixed(2)}
        </span>
      </div>
      <div className="row">
        {[0.26, 0.32, 0.4, 0.5].map((s) => (
          <button
            key={s}
            className={Math.abs(state.scoreboardScale - s) < 0.005 ? 'primary' : 'ghost'}
            onClick={() => api.patch({ scoreboardScale: s })}
          >
            {s.toFixed(2)}
          </button>
        ))}
      </div>

      <div className="row" style={{ marginTop: 6 }}>
        <span style={{ flex: 1 }}>
          Rodízio nome ⇄ cidade <span className="muted">{ns.enabled ? '(ligado)' : ''}</span>
        </span>
        <button
          className={ns.enabled ? 'ghost' : 'good'}
          onClick={() => setNameSwap({ enabled: true })}
        >
          ligar
        </button>
        <button
          className={ns.enabled ? 'bad' : 'ghost'}
          onClick={() => setNameSwap({ enabled: false })}
        >
          desligar
        </button>
      </div>
      <div className="row">
        <label className="field" style={{ margin: 0 }}>
          nome por
        </label>
        <input
          type="number"
          min={5}
          style={{ width: 70 }}
          value={ns.intervalSec}
          onChange={(e) => setNameSwap({ intervalSec: Math.max(5, Number(e.target.value) || 0) })}
        />
        <span className="muted">s · cidade por</span>
        <input
          type="number"
          min={2}
          style={{ width: 70 }}
          value={ns.holdSec}
          onChange={(e) => setNameSwap({ holdSec: Math.max(2, Number(e.target.value) || 0) })}
        />
        <span className="muted">s</span>
        <button className="ghost" onClick={() => api.cue({ name: 'nameSwap:flash' })}>
          testar agora
        </button>
      </div>
    </section>
  );
}

/* ───────────────────────── Rodízio de patrocinadores no placar ───────────────────────── */

function SponsorRotationCard({ state, api }: { state: State; api: Api }) {
  const r = state.sponsorRotation;
  const setRot = (p: Partial<typeof r>) => api.patch({ sponsorRotation: { ...r, ...p } });
  const [reloading, setReloading] = useState(false);

  const toggleSlot = (url: string, enabled: boolean) => {
    setRot({ slots: r.slots.map((s) => (s.url === url ? { ...s, enabled } : s)) });
  };
  const allOn = () => setRot({ slots: r.slots.map((s) => ({ ...s, enabled: true })) });
  const allOff = () => setRot({ slots: r.slots.map((s) => ({ ...s, enabled: false })) });

  const activeCount = r.slots.filter((s) => s.enabled).length;

  return (
    <section className="card">
      <h2>Patrocinadores no placar</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        De tempos em tempos os números do placar saem e entra uma logo aleatória.
      </p>

      <div className="row">
        <span style={{ flex: 1 }}>
          Rodízio automático <span className="muted">{r.enabled ? '(ligado)' : ''}</span>
        </span>
        <button className={r.enabled ? 'ghost' : 'good'} onClick={() => setRot({ enabled: true })}>
          ligar
        </button>
        <button className={r.enabled ? 'bad' : 'ghost'} onClick={() => setRot({ enabled: false })}>
          desligar
        </button>
      </div>

      <div className="row">
        <label className="field" style={{ margin: 0 }}>
          a cada
        </label>
        <input
          type="number"
          min={5}
          style={{ width: 74 }}
          value={r.intervalSec}
          onChange={(e) => setRot({ intervalSec: Math.max(5, Number(e.target.value) || 0) })}
        />
        <span className="muted">s · fica</span>
        <input
          type="number"
          min={2}
          style={{ width: 74 }}
          value={r.holdSec}
          onChange={(e) => setRot({ holdSec: Math.max(2, Number(e.target.value) || 0) })}
        />
        <span className="muted">s no ar</span>
        <button className="ghost" onClick={() => api.cue({ name: 'sponsor:flash' })}>
          testar agora
        </button>
      </div>

      <div className="row">
        <span className="muted" style={{ flex: 1 }}>
          {activeCount}/{r.slots.length} logos ativas
        </span>
        <button className="ghost" onClick={allOn}>
          todas
        </button>
        <button className="ghost" onClick={allOff}>
          nenhuma
        </button>
        <button
          className="ghost"
          disabled={reloading}
          onClick={async () => {
            setReloading(true);
            await api.reloadSponsors().catch(() => {});
            setReloading(false);
          }}
        >
          {reloading ? 'recarregando…' : 'recarregar pasta'}
        </button>
      </div>

      <div
        style={{
          maxHeight: 220,
          overflowY: 'auto',
          border: '1px solid var(--stroke)',
          borderRadius: 8,
          padding: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        {r.slots.length === 0 && (
          <span className="muted">nenhuma logo — clique em “recarregar pasta”.</span>
        )}
        {r.slots.map((s) => (
          <label
            key={s.url}
            style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}
          >
            <input
              type="checkbox"
              checked={s.enabled}
              onChange={(e) => toggleSlot(s.url, e.target.checked)}
            />
            <img
              src={`${api.httpBase}${s.url}`}
              alt=""
              style={{
                height: 22,
                maxWidth: 80,
                objectFit: 'contain',
                background: s.tone === 'light' ? '#0c1512' : '#f4f7f4',
                borderRadius: 4,
                padding: 2,
              }}
            />
            <span style={{ flex: 1 }}>{s.name}</span>
            <span className="muted">{s.tone === 'light' ? 'card escuro' : 'card claro'}</span>
          </label>
        ))}
      </div>
    </section>
  );
}

/* ───────────────────────── Vinheta de gol ───────────────────────── */

function GoalCard({ state, api }: { state: State; api: Api }) {
  const [side, setSide] = useState<Side>('home');
  const [player, setPlayer] = useState('');
  const [assist, setAssist] = useState('');

  const fire = () => {
    api.cue({
      name: 'goal',
      team: side,
      player: player.trim() || undefined,
      assist: assist.trim() || undefined,
    });
  };

  return (
    <section className="card">
      <h2>Vinheta de gol</h2>
      <div className="row">
        <select value={side} onChange={(e) => setSide(e.target.value as Side)}>
          <option value="home">{state.teams.home.name}</option>
          <option value="away">{state.teams.away.name}</option>
        </select>
      </div>
      <div className="row">
        <input type="text" placeholder="Autor do gol (ex: 9 - Cauê)" value={player}
          onChange={(e) => setPlayer(e.target.value)} />
      </div>
      <div className="row">
        <input type="text" placeholder="Assistência (opcional)" value={assist}
          onChange={(e) => setAssist(e.target.value)} />
      </div>
      <div className="row">
        <button className="primary big" onClick={fire}>
          ⚽ TOCAR VINHETA DE GOL
        </button>
        <button className="ghost" onClick={() => api.score(side, { delta: +1 })}>
          +1 no placar
        </button>
      </div>
    </section>
  );
}

/* ───────────────────────── Replay ───────────────────────── */

interface CamInfo {
  id: string;
  label: string;
  source: string;
  recording: boolean;
}

interface ReplayTargetInfo {
  id: string;
  name: string;
  speed: number;
}
interface ReplaySeqInfo {
  id: string;
  name: string;
}

function replayAge(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? `há ${s}s` : `há ${Math.floor(s / 60)}min`;
}

function clipTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** operar o replay no ar: pausar · câmera lenta na hora · avançar/voltar */
function ReplayJogRow({ api }: { api: Api }) {
  const [st, setSt] = useState({ paused: false, cursorMs: 0, durationMs: 0, speed: 100 });
  const [scrub, setScrub] = useState(false);

  useEffect(() => {
    let alive = true;
    const tick = () =>
      fetch(`${api.httpBase}/api/replay/status`)
        .then((r) => r.json())
        .then((d) => {
          if (alive && d?.ok && !scrub)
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
  }, [scrub, api.httpBase]);

  const dur = st.durationMs || 1;
  const ctrl = (b: {
    action: 'pause' | 'play' | 'speed' | 'seek';
    speed?: number;
    toMs?: number;
    offsetMs?: number;
  }) => api.replayControl(b);

  return (
    <>
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <span className="mono muted" style={{ minWidth: 92 }}>
          {clipTime(st.cursorMs)} / {clipTime(st.durationMs)}
        </span>
        <input
          type="range"
          min={0}
          max={dur}
          value={Math.min(st.cursorMs, dur)}
          style={{ flex: 1 }}
          onChange={(e) => {
            setScrub(true);
            setSt((s) => ({ ...s, cursorMs: Number(e.target.value) }));
          }}
          onMouseUp={(e) => {
            ctrl({ action: 'seek', toMs: Number((e.target as HTMLInputElement).value) });
            setScrub(false);
          }}
        />
      </div>
      <div className="row">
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
        {[100, 65, 50, 25].map((v) => (
          <button
            key={v}
            className={st.speed === v ? 'primary' : 'ghost'}
            onClick={() => ctrl({ action: 'speed', speed: v })}
          >
            {v}%
          </button>
        ))}
      </div>
    </>
  );
}

function ReplayCard({ state, api }: { state: State; api: Api }) {
  const r: Replay = state.replay ?? {
    active: false,
    label: 'REPLAY',
    takes: [],
    queue: [],
    speed: 100,
    nowPlaying: null,
  };
  const active = !!r.active;
  const takes = r.takes ?? [];
  const [obs, setObs] = useState<{ connected: boolean; error?: string } | null>(null);
  const [cams, setCams] = useState<CamInfo[]>([]);
  const [targets, setTargets] = useState<ReplayTargetInfo[]>([]);
  const [sequences, setSequences] = useState<ReplaySeqInfo[]>([]);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const load = () =>
      fetch(`${api.httpBase}/api/obs/status`)
        .then((x) => x.json())
        .then((d) => {
          setObs({ connected: !!d.connected, error: d.error });
          setCams(Array.isArray(d.cams) ? d.cams : []);
          setTargets(Array.isArray(d.replayTargets) ? d.replayTargets : []);
          setSequences(Array.isArray(d.replaySequences) ? d.replaySequences : []);
        })
        .catch(() => setObs({ connected: false }));
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [api.httpBase]);

  const flash = async (p: Promise<{ ok: boolean; error?: string }>, okMsg: string) => {
    setMsg('…');
    const res = await p;
    setMsg(res.ok ? okMsg : res.error || 'falhou');
  };

  const air = (t: ReplayTargetInfo) => flash(api.replayAir({ target: t.id }), `${t.name} no ar`);

  return (
    <section className="card">
      <h2>Replay (OBS)</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        <b>GRAVAR REPLAY</b> guarda o último lance do programa. Os botões de <b>estilo</b> (Replay,
        Câmera Lenta…) tocam esse último lance na velocidade do estilo e voltam ao vivo sozinhos.
        As <b>sequências</b> são as trocas de cena pré-montadas. Os <b>clipes</b> abaixo você joga
        no ar a qualquer hora, com ou sem replay. Config: PAINEL.bat → “Replay (OBS)”.
      </p>

      <div className="row">
        <span className="pill">
          <span className={`dot ${obs?.connected ? 'on' : 'off'}`} />
          {obs?.connected ? 'OBS conectado' : 'OBS não conectado'}
        </span>
        {obs && !obs.connected && obs.error && <span className="muted">{obs.error}</span>}
      </div>

      <div className="row" style={{ flexWrap: 'wrap', gap: 14 }}>
        <ReplayTailSelect />
        <PhoneAirSelect />
      </div>
      <div className="row">
        <button className="primary big" onClick={() => flash(api.replaySave(), 'take gravado ✓')}>
          ● GRAVAR REPLAY
        </button>
        {active ? (
          <button className="bad big" onClick={() => flash(api.replayLive(), 'ao vivo')}>
            ◀ AO VIVO
          </button>
        ) : (
          targets.map((t, i) => (
            <button
              key={t.id}
              className={i === 0 ? 'good big' : 'big'}
              onClick={() => air(t)}
            >
              ▶ {t.name}
              {t.speed !== 100 ? ` ${t.speed}%` : ''}
            </button>
          ))
        )}
        {!active && targets.length === 0 && (
          <span className="muted">nenhum estilo de replay — configure no PAINEL.bat</span>
        )}
      </div>

      {active && <ReplayJogRow api={api} />}

      {!active && sequences.length > 0 && (
        <div className="row">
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

      {msg && (
        <div className="row">
          <span className="muted">{msg}</span>
        </div>
      )}

      {/* clipes gravados — playout pra usar a qualquer hora */}
      <label className="field" style={{ marginTop: 8 }}>
        clipes gravados <span className="muted">(clica no ▶ e vai pro ar)</span>
      </label>
      <div
        style={{
          border: '1px solid var(--stroke)',
          borderRadius: 8,
          padding: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          maxHeight: 300,
          overflowY: 'auto',
        }}
      >
        {takes.length === 0 && (
          <span className="muted">nenhum clipe ainda — grave um replay ou uma câmera.</span>
        )}
        {takes.map((t) => (
          <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <div
              style={{
                width: 64,
                height: 36,
                borderRadius: 4,
                flex: 'none',
                background: t.thumb ? `center/cover no-repeat url(${api.httpBase}${t.thumb})` : '#0c1512',
                border: '1px solid var(--stroke)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 15,
              }}
            >
              {!t.thumb && (t.kind === 'cam' ? '🎥' : '📼')}
            </div>
            <span style={{ flex: 1 }}>
              {t.label}
              {t.recording ? ' · gravando…' : ''}{' '}
              <span className="muted">{replayAge(t.createdAt)}</span>
              {r.nowPlaying === t.id && <span style={{ color: 'var(--red)' }}> · NO AR</span>}
            </span>
            <button
              className="good"
              title="por no ar agora"
              disabled={active || t.recording}
              onClick={() => flash(api.replayAir({ ids: [t.id] }), `${t.label} no ar`)}
            >
              ▶
            </button>
            <button className="ghost" title="remover da lista" onClick={() => api.replayDeleteTake(t.id)}>
              🗑
            </button>
          </div>
        ))}
      </div>

      {/* câmeras independentes */}
      {cams.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <label className="field">câmeras independentes</label>
          {cams.map((c) => (
            <div className="row" key={c.id} style={{ alignItems: 'center' }}>
              <span style={{ flex: 1 }}>
                <span className={`dot ${c.recording ? 'on' : 'off'}`} style={{ marginRight: 6 }} />
                {c.label} <span className="muted">/cam?id={c.id}</span>
              </span>
              <button
                className={c.recording ? 'bad' : 'good'}
                onClick={() =>
                  flash(api.camRec(c.id, !c.recording), c.recording ? 'take salvo ✓' : 'gravando')
                }
              >
                {c.recording ? '■ parar' : '● gravar'}
              </button>
            </div>
          ))}
        </div>
      )}

      <p className="hint" style={{ marginTop: 6 }}>
        Precisa: OBS 28+ com WebSocket + Replay Buffer. Câmeras extras: plugin obs-source-record,
        configuradas no <b>PAINEL.bat</b> (card “Câmeras / OBS”) — ver REPLAY-CAMERAS.md.
      </p>
    </section>
  );
}

/* ───────────────────────── Lower third ───────────────────────── */

function LowerThirdCard({ state, api }: { state: State; api: Api }) {
  const [title, setTitle] = useState(state.lowerThird.title);
  const [subtitle, setSubtitle] = useState(state.lowerThird.subtitle ?? '');

  return (
    <section className="card">
      <h2>Lower third</h2>
      <div className="row">
        <input type="text" placeholder="Título" value={title}
          onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="row">
        <input type="text" placeholder="Subtítulo" value={subtitle}
          onChange={(e) => setSubtitle(e.target.value)} />
      </div>
      <div className="row">
        <button className="good"
          onClick={() => api.cue({ name: 'lowerThird:show', title, subtitle: subtitle || undefined })}>
          mostrar
        </button>
        <button className="bad" onClick={() => api.cue({ name: 'lowerThird:hide' })}>
          esconder
        </button>
      </div>
    </section>
  );
}

/* ───────────────────────── Escalação ───────────────────────── */

function LineupCard({ state }: { state: State; api: Api }) {
  const [side, setSide] = useState<Side>('home');
  const lu = state.lineups[side];
  return (
    <section className="card">
      <h2>Escalação (prévia)</h2>
      <div className="row">
        {(['home', 'away'] as Side[]).map((s) => (
          <button key={s} className={side === s ? 'primary' : 'ghost'} onClick={() => setSide(s)}>
            {state.teams[s].shortName}
          </button>
        ))}
        <span className="muted">{lu.formation} · téc. {lu.coach || '—'}</span>
      </div>
      <div className="mono" style={{ fontSize: 13, lineHeight: 1.9 }}>
        {lu.players.length === 0 && <span className="muted">sem jogadores — importe da planilha</span>}
        {lu.players.filter((p) => p.starter).map((p) => (
          <div key={`${p.number}-${p.name}`}>
            <span style={{ display: 'inline-block', width: 30, color: 'var(--accent)' }}>
              {p.number}
            </span>
            {p.name} {p.captain ? '(C)' : ''} <span className="muted">{p.position}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ───────────────────────── Google Sheets ───────────────────────── */

function SheetsCard({
  sheets,
  api,
}: {
  sheets: ReturnType<typeof useControlSocket>['sheets'];
  api: Api;
}) {
  return (
    <section className="card">
      <h2>Google Sheets</h2>
      <p className="muted">
        Puxa competição, times e escalações da planilha. Sem credenciais configuradas, usa dados
        fictícios.
      </p>
      <div className="row">
        <button className="primary" onClick={() => api.importSheets()}>
          ⬇ importar da planilha
        </button>
      </div>
      {sheets && (
        <p className={sheets.ok ? 'muted' : ''} style={{ color: sheets.ok ? undefined : 'var(--red)' }}>
          {sheets.ok
            ? `importado: ${sheets.summary?.competition ?? ''} · casa ${sheets.summary?.home?.players ?? 0} jog. · visitante ${sheets.summary?.away?.players ?? 0} jog.`
            : `erro: ${sheets.error}`}
        </p>
      )}
    </section>
  );
}
