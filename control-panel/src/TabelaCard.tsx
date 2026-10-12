import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * TABELA AO VIVO + OUTROS JOGOS DO DIA — a classificação entra sozinha quando um time passa outro;
 * gol num outro jogo (iFut ao vivo ou +1 aqui) mostra a bolinha + o placar daquele jogo.
 */

interface Row { id: number; name: string; pts: number; j: number; v: number; sg: number; live?: boolean }
interface Other { id: number; home: string; away: string; date: string | null; homeScore: number; awayScore: number; finished: boolean; manual: boolean; league: boolean }
interface Data { ok: boolean; auto: boolean; otherGoals: boolean; minGapSec: number; champ: string; error: string; table: Row[]; others: Other[]; pending: boolean }

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};

export function TabelaCard() {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/tabela`)).json()) as Data);
    } catch {
      /* servidor fora */
    }
  }, []);
  useEffect(() => {
    load();
    const i = setInterval(load, 3000);
    return () => clearInterval(i);
  }, [load]);
  if (!d) return null;
  const act = async (p: string, body?: unknown, ok = '') => {
    const r = await post(p, body);
    setMsg(r.ok ? ok : r.error ?? 'não deu certo');
    load();
  };
  const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');

  return (
    <section className="card">
      <h2>📊 Tabela e outros jogos</h2>
      <div className="row" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <button className="primary" onClick={() => act('/api/tabela/show', {}, '✔ tabela no ar')}>📊 MOSTRAR A TABELA AGORA</button>
        <label className="check"><input type="checkbox" checked={d.auto} onChange={(e) => act('/api/tabela/cfg', { auto: e.target.checked })} /> entra sozinha quando um time passa outro</label>
        <label className="check"><input type="checkbox" checked={d.otherGoals} onChange={(e) => act('/api/tabela/cfg', { otherGoals: e.target.checked })} /> mostrar gol dos outros jogos</label>
      </div>
      {d.pending && <p className="hint" style={{ margin: '6px 0 0' }}>⏳ mudança na tabela esperando (entra quando sair do replay / do intervalo mínimo)</p>}

      <span className="field">outros jogos de hoje</span>
      {d.others.length === 0 ? (
        <p className="hint" style={{ marginTop: 0 }}>Nenhum outro jogo hoje no iFut.</p>
      ) : (
        <>
          <p className="hint" style={{ marginTop: 0 }}>
            O placar vem do iFut (lido a cada minuto). Se ninguém estiver atualizando o iFut, marque aqui: <b>+1</b> mostra o gol no ar e mexe na tabela.
          </p>
          {d.others.map((g) => (
            <div key={g.id} className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px solid #1f2d26', padding: '8px 0' }}>
              <span className="hint" style={{ margin: 0, width: 44 }}>{hhmm(g.date)}</span>
              <b style={{ minWidth: 120, textAlign: 'right' }}>{g.home}</b>
              <button className="ghost" style={{ padding: '4px 10px' }} onClick={() => act('/api/tabela/score', { id: g.id, side: 'home', delta: -1 })}>−</button>
              <b style={{ fontSize: 22, minWidth: 66, textAlign: 'center' }}>{g.homeScore} × {g.awayScore}</b>
              <button className="ghost" style={{ padding: '4px 10px' }} onClick={() => act('/api/tabela/score', { id: g.id, side: 'away', delta: -1 })}>−</button>
              <b style={{ minWidth: 120 }}>{g.away}</b>
              <button className="primary" style={{ padding: '4px 10px' }} onClick={() => act('/api/tabela/score', { id: g.id, side: 'home', delta: 1 }, `✔ gol do ${g.home}`)}>+1 {g.home}</button>
              <button className="primary" style={{ padding: '4px 10px' }} onClick={() => act('/api/tabela/score', { id: g.id, side: 'away', delta: 1 }, `✔ gol do ${g.away}`)}>+1 {g.away}</button>
              {g.finished && <span className="hint" style={{ margin: 0 }}>encerrado</span>}
              {g.manual && <span className="hint" style={{ margin: 0 }}>(marcado aqui)</span>}
            </div>
          ))}
        </>
      )}

      <button className="ghost" onClick={() => setOpen((o) => !o)}>{open ? '▲ esconder a tabela' : '▼ ver a tabela agora'}</button>
      {open && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, marginTop: 6 }}>
          <thead><tr style={{ color: '#8fae9b' }}><th style={{ textAlign: 'left' }}>#</th><th style={{ textAlign: 'left' }}>time</th><th>J</th><th>V</th><th>SG</th><th>PTS</th></tr></thead>
          <tbody>
            {d.table.map((r, i) => (
              <tr key={r.id} style={{ borderTop: '1px solid #1f2d26', color: i < 8 ? undefined : '#9fb3a6' }}>
                <td>{i + 1}</td><td>{r.name}{r.live ? ' ● ao vivo' : ''}</td><td style={{ textAlign: 'center' }}>{r.j}</td><td style={{ textAlign: 'center' }}>{r.v}</td><td style={{ textAlign: 'center' }}>{r.sg}</td><td style={{ textAlign: 'center' }}><b>{r.pts}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(msg || d.error) && <p className="hint" style={{ color: msg.startsWith('✔') ? '#8dff86' : '#ff9b8f' }}>{msg || d.error}</p>}
    </section>
  );
}
