import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * VINHETAS DOS MELHORES MOMENTOS — abertura, entre os lances e encerramento. Lista os vídeos da pasta
 * "06 - Vinhetas transmissão" (pasta geral), ou "procurar…" abre a janela do Windows no PC.
 * Padrão: logo da Copa na abertura e no encerramento; vinheta do replay entre os lances.
 */

type Qual = 'abertura' | 'entre' | 'encerramento';
interface Data {
  ok: boolean; opcoes: Array<{ id: string; nome: string }>; pasta: string;
  escolha: Record<Qual, string>; usando: Record<Qual, string>; padrao: Record<Qual, string>;
}
const ROTULO: Record<Qual, string> = { abertura: 'Abertura (começo do vídeo)', entre: 'Entre os lances', encerramento: 'Encerramento (fim do vídeo)' };

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};

export function VinhetasHL() {
  const [d, setD] = useState<Data | null>(null);
  const [ver, setVer] = useState<Qual | null>(null);
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  const load = useCallback(async () => {
    try {
      const r = (await (await fetch(`${httpBase()}/api/melhores/vinhetas`)).json()) as Data;
      if (r.ok) setD(r);
    } catch { /* servidor antigo / religando */ }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <p className="hint">As vinhetas dos melhores momentos aparecem aqui depois que o servidor religar com a versão nova.</p>;

  const salvar = async (q: Qual, v: string) => {
    const r = await post('/api/melhores/vinhetas', { [q]: v });
    setMsg(r.ok ? { t: '✔ vinheta salva — vale no próximo vídeo gerado', ok: true } : { t: `⚠ ${r.error}`, ok: false });
    setVer(null);
    load();
  };

  return (
    <div style={{ display: 'grid', gap: 10, margin: '6px 0 12px' }}>
      {(['abertura', 'entre', 'encerramento'] as const).map((q) => {
        const v = d.escolha[q];
        const fora = v && v !== 'nenhuma' && !d.opcoes.some((o) => o.id === v);
        return (
          <div key={q}>
            <div className="hint" style={{ margin: '0 0 4px' }}><b>{ROTULO[q]}</b> — tocando: {d.usando[q]}</div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select value={v} onChange={(e) => salvar(q, e.target.value)} style={{ flex: '1 1 240px' }}>
                <option value="">padrão ({d.padrao[q]})</option>
                <option value="nenhuma">— sem vinheta —</option>
                {fora && <option value={v}>{v.split(/[\\/]/).pop()} (outra pasta)</option>}
                {d.opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
              </select>
              <button className="ghost" title="escolher um vídeo de qualquer pasta (abre a janela no PC)" onClick={async () => {
                setMsg({ t: 'a janela de escolher o vídeo abriu no PC…', ok: true });
                const r = await post('/api/melhores/vinhetas/procurar', { qual: q });
                setMsg(r.ok ? { t: '✔ vinheta salva — vale no próximo vídeo gerado', ok: true } : { t: r.error ? `⚠ ${r.error}` : '', ok: false });
                load();
              }}>📁 procurar…</button>
              <button className="ghost" disabled={d.usando[q] === 'sem vinheta'} onClick={() => setVer(ver === q ? null : q)}>{ver === q ? '✕ fechar' : '▶ ver'}</button>
            </div>
            {ver === q && <video src={`${httpBase()}/api/melhores/vinhetas/ver?qual=${q}&t=${encodeURIComponent(d.usando[q])}`} controls autoPlay style={{ width: '100%', maxWidth: 480, marginTop: 8, borderRadius: 10, background: '#000' }} />}
          </div>
        );
      })}
      {msg?.t && <p className="hint" style={{ margin: 0, color: msg.ok ? '#8dff86' : '#ff9b8f' }}>{msg.t}</p>}
    </div>
  );
}
