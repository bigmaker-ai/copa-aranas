import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * PASTA GERAL DA COPA — uma pasta só com todos os arquivos (vinhetas, músicas, artes, vídeos…).
 * Outro PC: copia a pasta inteira → aqui "escolher a pasta" → o sistema acha tudo dentro dela.
 */

interface Item { rel: string; oque: string; tipo: 'pasta' | 'arquivo'; ok: boolean; itens: number }
interface Data { ok: boolean; pasta: string; existe: boolean; itens: Item[] }

const post = async (p: string) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};

export function DadosCard() {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setD((await (await fetch(`${httpBase()}/api/dados`)).json()) as Data); } catch { /* religando */ }
  }, []);
  useEffect(() => { load(); const i = setInterval(load, 15000); return () => clearInterval(i); }, [load]);
  if (!d) return null;
  const faltam = d.itens.filter((i) => !i.ok);
  const faltamPastas = faltam.some((i) => i.tipo === 'pasta');

  return (
    <section className="card">
      <h2>📁 Pasta geral da Copa</h2>
      <p className="hint" style={{ marginTop: 0 }}>
        Todos os arquivos do sistema (vinhetas, músicas, artes, vídeos) ficam numa pasta só. Pra usar noutro PC: copie a pasta inteira e escolha ela aqui.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <code style={{ flex: '1 1 260px', wordBreak: 'break-all', opacity: d.existe ? 1 : 0.6 }}>{d.pasta}</code>
        <button className="primary" disabled={busy} onClick={async () => {
          setBusy(true);
          setMsg({ t: 'a janela de escolher pasta abriu no PC…', ok: true });
          const r = await post('/api/dados/escolher');
          setBusy(false);
          setMsg(r.ok ? { t: '✔ pasta geral trocada — o sistema já está usando ela', ok: true } : { t: `⚠ ${r.error}`, ok: false });
          load();
        }}>📁 escolher a pasta</button>
      </div>
      {!d.existe && <p className="hint" style={{ color: '#ff9b8f' }}>⚠ essa pasta não existe neste PC — escolha a pasta geral que você copiou.</p>}
      <ul className="hint" style={{ listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'grid', gap: 4 }}>
        {d.itens.map((i) => (
          <li key={i.rel} style={{ color: i.ok ? undefined : '#ffcf6b' }}>
            {i.ok ? '✔' : '✘'} <b>{i.rel}</b>{i.tipo === 'pasta' && i.ok ? ` (${i.itens})` : ''} — {i.oque}
          </li>
        ))}
      </ul>
      {faltam.length > 0 && (
        <div className="row" style={{ gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
          {faltamPastas && <button className="ghost" onClick={async () => { await post('/api/dados/criar'); load(); }}>＋ criar as pastas que faltam</button>}
          {faltam.some((i) => i.tipo === 'arquivo') && <span className="hint" style={{ margin: 0 }}>vinhetas que faltam: copie os arquivos pra dentro da pasta com esse nome</span>}
        </div>
      )}
      {msg && <p className="hint" style={{ color: msg.ok ? '#8dff86' : '#ff9b8f' }}>{msg.t}</p>}
    </section>
  );
}
