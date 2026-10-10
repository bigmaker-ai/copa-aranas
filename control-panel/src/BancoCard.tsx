import { useCallback, useEffect, useState } from 'react';
import type { OverlayState } from '@aranas/shared';
import { httpBase } from './serverAddr.js';

/** RESERVAS NO RODAPÉ — liga/desliga, quanto tempo depois do início, 2º tempo, mostrar agora. */

interface Data {
  ok: boolean;
  enabled: boolean;
  delaySec: number;
  secondHalf: boolean;
  warn: string;
  queue: Array<{ team: 'home' | 'away'; leftSec: number }>;
  counts: { home: number; away: number };
}

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};

export function BancoCard({ state }: { state: OverlayState }) {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/banco`)).json()) as Data);
    } catch {
      /* servidor fora */
    }
  }, []);
  useEffect(() => {
    load();
    const i = setInterval(load, 1000);
    return () => clearInterval(i);
  }, [load]);
  if (!d) return null;
  const name = (s: 'home' | 'away') => state.teams[s].shortName || state.teams[s].name;
  const show = async (team: 'home' | 'away') => {
    const r = await post('/api/banco/show', { team });
    setMsg(r.ok ? '' : r.error ?? '');
  };

  return (
    <section className="card">
      <h2>🪑 Reservas no rodapé</h2>
      <p className="hint">Depois que o jogo começa (pelo botão ou pela voz), entra embaixo a faixa com os reservas de cada time. Vem da aba Escalação.</p>
      <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <label className="check">
          <input type="checkbox" checked={d.enabled} onChange={(e) => post('/api/banco/cfg', { enabled: e.target.checked }).then(load)} /> ligado
        </label>
        <label className="check">
          entra
          <select value={d.delaySec} onChange={(e) => post('/api/banco/cfg', { delaySec: Number(e.target.value) }).then(load)}>
            <option value={30}>30 s depois do início</option>
            <option value={60}>1 min depois</option>
            <option value={120}>2 min depois</option>
            <option value={180}>3 min depois</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={d.secondHalf} onChange={(e) => post('/api/banco/cfg', { secondHalf: e.target.checked }).then(load)} /> também no 2º tempo
        </label>
      </div>
      <p className="hint" style={{ margin: 0 }}>
        reservas na escalação: {name('home')} {d.counts.home} · {name('away')} {d.counts.away}
        {d.queue.length > 0 && ` · próxima: ${name(d.queue[0].team)} em ${d.queue[0].leftSec}s`}
      </p>
      {d.warn && <p className="hint" style={{ color: '#ffb020', margin: 0 }}>⚠ {d.warn}</p>}
      <div className="row">
        <button className="ghost" onClick={() => show('home')}>▶ mostrar agora — {name('home')}</button>
        <button className="ghost" onClick={() => show('away')}>▶ mostrar agora — {name('away')}</button>
      </div>
      {msg && <p className="hint" style={{ color: '#ff9b8f' }}>{msg}</p>}
    </section>
  );
}
