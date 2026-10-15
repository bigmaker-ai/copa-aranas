import { useCallback, useEffect, useState } from 'react';
import type { OverlayState } from '@aranas/shared';
import { httpBase } from './serverAddr.js';

/**
 * AUTOR DO GOL — depois de cada gol, a animação com o nome (e a foto, se o jogador for do
 * cadastro) entra no canto uns minutos depois, fora do replay. Aqui dá pra corrigir o nome
 * antes de ir pro ar, adiantar ou cancelar.
 */

interface Item {
  id: string;
  team: 'home' | 'away';
  player: string;
  number?: number;
  found: boolean;
  minute: string;
  leftSec: number | null;
}
interface Data { ok: boolean; enabled: boolean; delaySec: number; afterReplaySec: number; pending: Item[] }

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function Row({ it, state, reload }: { it: Item; state: OverlayState; reload: () => void }) {
  const [name, setName] = useState(it.player);
  const [num, setNum] = useState(it.number ? String(it.number) : '');
  useEffect(() => { setName(it.player); setNum(it.number ? String(it.number) : ''); }, [it.player, it.number]);
  const t = state.teams[it.team];
  const changed = name !== it.player || num !== (it.number ? String(it.number) : '');
  return (
    <div className="art-row">
      <b style={{ minWidth: 44 }}>{t.shortName || t.name}</b>
      <input type="text" value={name} placeholder="quem fez o gol?" onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
      <input type="number" value={num} placeholder="nº" onChange={(e) => setNum(e.target.value)} style={{ width: 64 }} />
      {changed && <button className="primary" onClick={() => post(`/api/artilheiro/${it.id}`, { player: name, number: num }).then(reload)}>salvar</button>}
      <span className="hint" style={{ margin: 0, whiteSpace: 'nowrap' }}>
        {it.found ? '📸 com foto' : '✍ só nome'} · {it.leftSec == null ? '⏳ esperando o próximo replay aparecer' : it.leftSec > 0 ? `entra em ${mmss(it.leftSec)}` : 'esperando sair do replay'}
      </span>
      <button className="ghost" onClick={() => post(`/api/artilheiro/${it.id}`, { now: true }).then(reload)}>▶ agora</button>
      <button className="ghost" onClick={() => post(`/api/artilheiro/${it.id}`, { cancel: true }).then(reload)}>✕</button>
    </div>
  );
}

export function ArtilheiroCard({ state }: { state: OverlayState }) {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/artilheiro`)).json()) as Data);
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

  return (
    <section className="card">
      <h2>⚽ Autor do gol</h2>
      <p className="hint">
        Depois de cada gol, entra no canto da tela o nome de quem fez — com <b>foto</b> se o jogador estiver no cadastro;
        senão, o nome que o narrador falou (e o número, se ele falou). Nunca entra em cima do replay.
      </p>
      <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <label className="check">
          <input type="checkbox" checked={d.enabled} onChange={(e) => post('/api/artilheiro/cfg', { enabled: e.target.checked }).then(load)} />
          ligado
        </label>
        <label className="check">
          entra
          <select value={d.afterReplaySec ?? 20} onChange={(e) => post('/api/artilheiro/cfg', { afterReplaySec: Number(e.target.value) }).then(load)}>
            <option value={10}>10 s depois que o replay aparecer</option>
            <option value={20}>20 s depois que o replay aparecer</option>
            <option value={30}>30 s depois que o replay aparecer</option>
            <option value={45}>45 s depois que o replay aparecer</option>
            <option value={60}>1 min depois que o replay aparecer</option>
          </select>
        </label>
      </div>

      {d.pending.length > 0 ? (
        d.pending.map((it) => <Row key={it.id} it={it} state={state} reload={load} />)
      ) : (
        <p className="hint">Nenhum na fila. Quando sair um gol, ele aparece aqui pra você conferir o nome.</p>
      )}

      <div className="row">
        <button className="ghost" onClick={() => post('/api/artilheiro/test', { team: 'home' }).then((r) => setMsg(r.ok ? '' : r.error ?? ''))}>🧪 testar (com foto)</button>
        <button className="ghost" onClick={() => post('/api/artilheiro/test', { team: 'away', simple: true }).then((r) => setMsg(r.ok ? '' : r.error ?? ''))}>🧪 testar (só nome)</button>
      </div>
      {msg && <p className="hint" style={{ color: '#ff9b8f' }}>{msg}</p>}
    </section>
  );
}
