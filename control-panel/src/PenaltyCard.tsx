import { penaltyStatus, type OverlayState, type Side } from '@aranas/shared';
import { useState } from 'react';
import { httpBase } from './serverAddr.js';

/** DISPUTA DE PÊNALTIS — começa, marca cada cobrança (de quem está na vez), desfaz, tira da tela. */

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};

export function PenaltyCard({ state }: { state: OverlayState }) {
  const [msg, setMsg] = useState('');
  const p = state.penalties;
  const st = penaltyStatus(p);
  const name = (s: Side) => state.teams[s].shortName || state.teams[s].name;
  const act = async (path: string, body?: unknown) => {
    const r = await post(path, body);
    setMsg(r.ok ? '' : r.error ?? 'não deu certo');
  };
  const kicks = p?.kicks ?? [];
  const started = kicks.length > 0 || !!p?.active;

  const mini = (side: Side) => {
    const mine = kicks.filter((k) => k.team === side);
    return (
      <div className="pen-row">
        <b style={{ width: 70 }}>{name(side)}</b>
        {Array.from({ length: st.slots }, (_, i) => {
          const k = mine[i];
          return <span key={i} className={`pen-dot ${k ? (k.scored ? 'hit' : 'miss') : ''}`}>{k ? (k.scored ? '✓' : '✕') : ''}</span>;
        })}
        <b style={{ marginLeft: 'auto', fontSize: 22 }}>{st.score[side]}</b>
      </div>
    );
  };

  return (
    <section className="card">
      <h2>🥅 Disputa de pênaltis</h2>
      {!p?.active && !started && (
        <>
          <p className="hint">Placar próprio embaixo da tela (o placar normal sai). Quem bate primeiro?</p>
          <div className="row">
            <button className="primary" onClick={() => act('/api/penalties/start', { first: 'home' })}>▶ COMEÇAR — {name('home')} bate primeiro</button>
            <button className="primary" onClick={() => act('/api/penalties/start', { first: 'away' })}>▶ COMEÇAR — {name('away')} bate primeiro</button>
          </div>
        </>
      )}
      {started && (
        <>
          {mini('home')}
          {mini('away')}
          {st.winner ? (
            <p className="hint" style={{ color: '#8dff86', fontSize: 16 }}>🏆 <b>{state.teams[st.winner].name}</b> venceu nos pênaltis ({st.score.home} × {st.score.away})</p>
          ) : (
            <>
              <p className="hint" style={{ fontSize: 16 }}>
                Na vez: <b>{name(st.next)}</b> ({st.taken[st.next] + 1}ª cobrança{st.suddenDeath ? ' · morte súbita' : ''}) — o narrador também marca ("converteu", "defendeu", "pra fora"…)
              </p>
              <div className="row">
                <button className="primary big" onClick={() => act('/api/penalties/kick', { scored: true })}>✅ GOL — {name(st.next)}</button>
                <button className="bad big" onClick={() => act('/api/penalties/kick', { scored: false })}>❌ PERDEU — {name(st.next)}</button>
              </div>
            </>
          )}
          <div className="row">
            <button className="ghost" disabled={!kicks.length} onClick={() => act('/api/penalties/undo')}>↶ desfazer última</button>
            <button className="ghost" onClick={() => act('/api/penalties/show', { active: !p?.active })}>{p?.active ? '🙈 tirar da tela' : '👁 pôr na tela'}</button>
            <button className="ghost" onClick={() => { if (confirm('Começar uma disputa nova (apaga as cobranças)?')) act('/api/penalties/start', { first: p?.first ?? 'home' }); }}>↺ nova disputa</button>
          </div>
        </>
      )}
      {msg && <p className="hint" style={{ color: '#ff9b8f' }}>{msg}</p>}
    </section>
  );
}
