import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/** MARCA D'ÁGUA — logo pequena no canto superior direito durante o jogo (padrão: logo da Copa) */

interface Data { ok: boolean; on: boolean; url: string; size: number; opacity: number; padrao: string }

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as Data & { error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' } as Data & { error?: string };
  }
};

export function MarcaCard() {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    try { setD((await (await fetch(`${httpBase()}/api/marca`)).json()) as Data); } catch { /* religando */ }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!d?.ok) return null;
  const set = async (b: Record<string, unknown>) => { const r = await post('/api/marca', b); if (r.ok) setD(r); };

  return (
    <section className="card">
      <h2>💧 Marca d'água</h2>
      <p className="hint" style={{ marginTop: 0 }}>Logo pequena no canto superior direito durante o jogo (o placar fica no esquerdo).</p>
      <div className="row" style={{ gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ width: 150, height: 90, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'repeating-conic-gradient(#1b2a22 0 25%, #121c17 0 50%) 50% / 18px 18px', border: '1px solid #1f2d26' }}>
          <img src={`${httpBase()}${d.url}`} alt="" style={{ maxWidth: 130, maxHeight: 76, objectFit: 'contain', opacity: d.opacity }} />
        </div>
        <div style={{ display: 'grid', gap: 8, flex: '1 1 260px' }}>
          <label className="check"><input type="checkbox" checked={d.on} onChange={(e) => set({ on: e.target.checked })} /> <b>mostrar a marca d'água</b></label>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="ghost" onClick={async () => { setMsg('a janela pra escolher a imagem abriu no PC…'); const r = await post('/api/marca/escolher'); setMsg(r.ok ? '✔ logo trocada' : r.error ?? ''); if (r.ok) setD(r); }}>📁 escolher outra logo</button>
            {d.url !== d.padrao && <button className="ghost" onClick={() => set({ padrao: true })}>voltar pra logo da Copa</button>}
          </div>
          <label className="hint" style={{ margin: 0 }}>tamanho: {d.size}px
            <input type="range" min={40} max={260} step={5} value={d.size} onChange={(e) => setD({ ...d, size: Number(e.target.value) })} onMouseUp={(e) => set({ size: Number((e.target as HTMLInputElement).value) })} onTouchEnd={(e) => set({ size: Number((e.target as HTMLInputElement).value) })} style={{ width: '100%' }} />
          </label>
          <label className="hint" style={{ margin: 0 }}>visibilidade: {Math.round(d.opacity * 100)}%
            <input type="range" min={0.1} max={1} step={0.05} value={d.opacity} onChange={(e) => setD({ ...d, opacity: Number(e.target.value) })} onMouseUp={(e) => set({ opacity: Number((e.target as HTMLInputElement).value) })} onTouchEnd={(e) => set({ opacity: Number((e.target as HTMLInputElement).value) })} style={{ width: '100%' }} />
          </label>
        </div>
      </div>
      {msg && <p className="hint">{msg}</p>}
    </section>
  );
}

/** BOLINHA DOS PATROCINADORES — canto inferior esquerdo, logos do rodízio passando em loop */
interface Bolha { ok: boolean; on: boolean; every: number; size: number }
export function BolhaCard() {
  const [d, setD] = useState<Bolha | null>(null);
  const load = useCallback(async () => {
    try { setD((await (await fetch(`${httpBase()}/api/bolha`)).json()) as Bolha); } catch { /* religando */ }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!d?.ok) return null;
  const set = async (b: Record<string, unknown>) => {
    try {
      const r = (await (await fetch(`${httpBase()}/api/bolha`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json()) as Bolha;
      if (r.ok) setD(r);
    } catch { /* sem conexão */ }
  };
  return (
    <section className="card">
      <h2>🟢 Bolinha dos patrocinadores</h2>
      <p className="hint" style={{ marginTop: 0 }}>Círculo pequeno no canto inferior esquerdo com as logos ligadas no rodízio de patrocínio, em loop. Some sozinha durante replay, gol, mascote e telas cheias.</p>
      <div className="row">
        <button className={d.on ? 'bad big' : 'good big'} onClick={() => set({ on: !d.on })} style={{ width: '100%' }}>
          {d.on ? '⏹ DESLIGAR A BOLINHA' : '▶ LIGAR A BOLINHA'}
        </button>
      </div>
      <label className="hint" style={{ margin: 0 }}>cada logo fica: {d.every} s
        <input type="range" min={3} max={20} step={1} value={d.every} onChange={(e) => setD({ ...d, every: Number(e.target.value) })} onMouseUp={(e) => set({ every: Number((e.target as HTMLInputElement).value) })} onTouchEnd={(e) => set({ every: Number((e.target as HTMLInputElement).value) })} style={{ width: '100%' }} />
      </label>
      <label className="hint" style={{ margin: 0 }}>tamanho: {d.size}px
        <input type="range" min={80} max={240} step={5} value={d.size} onChange={(e) => setD({ ...d, size: Number(e.target.value) })} onMouseUp={(e) => set({ size: Number((e.target as HTMLInputElement).value) })} onTouchEnd={(e) => set({ size: Number((e.target as HTMLInputElement).value) })} style={{ width: '100%' }} />
      </label>
    </section>
  );
}
