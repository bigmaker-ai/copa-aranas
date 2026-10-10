import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * TELAS DE PAUSA — "Começaremos em instantes" e "Intervalo": propagandas + placar, e os microfones
 * mutados sozinhos enquanto estiverem no ar (volta ao sair).
 */

interface Data {
  ok: boolean;
  adsFolder: string;
  autoMute: boolean;
  mute: string[] | null;
  ads: string[];
  onAir: boolean;
  mutedNow: string[];
  inputs: Array<{ name: string; kind: string; muted: boolean | null; willMute: boolean }>;
}

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string; folder?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};

export function TelasCard() {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/telas`)).json()) as Data);
    } catch {
      /* servidor fora */
    }
  }, []);
  useEffect(() => {
    load();
    const i = setInterval(load, 2000);
    return () => clearInterval(i);
  }, [load]);
  if (!d) return null;
  const act = async (p: string, body?: unknown) => {
    const r = await post(p, body);
    setMsg(r.ok ? '' : r.error ?? 'não deu certo');
    load();
  };
  const toggle = (name: string, on: boolean) => {
    const cur = new Set(d.inputs.filter((i) => i.willMute).map((i) => i.name));
    if (on) cur.add(name); else cur.delete(name);
    act('/api/telas/cfg', { mute: [...cur] });
  };

  return (
    <section className="card">
      <h2>📺 Intervalo / Começaremos em instantes</h2>
      <p className="hint">Propagandas + placar. Enquanto uma dessas telas estiver no ar, os microfones ficam <b>mutados sozinhos</b> (só o som das propagandas) e voltam quando sair.</p>
      <div className="row">
        <button className="primary" onClick={() => act('/api/telas/air', { tela: 'inicio' })}>⏳ COMEÇAREMOS EM INSTANTES</button>
        <button className="primary" onClick={() => act('/api/telas/air', { tela: 'intervalo' })}>☕ INTERVALO</button>
        <button className="ghost" onClick={() => act('/api/telas/back')}>⤺ voltar ao jogo</button>
      </div>
      <p className="hint" style={{ margin: 0 }}>
        {d.onAir ? <>🔴 <b>no ar</b> · mutado agora: {d.mutedNow.length ? d.mutedNow.join(', ') : '—'}</> : 'fora do ar'}
        {' · '}propagandas: {d.ads.length ? `${d.ads.length} vídeo(s)` : 'nenhuma pasta (a tela mostra o design completo)'}
      </p>
      <button className="ghost" onClick={() => setOpen((o) => !o)}>{open ? '▲ fechar ajustes' : '⚙ pasta das propagandas e o que mutar'}</button>
      {open && (
        <div className="patro-cfg">
          <span className="field">pasta dos vídeos de propaganda</span>
          <div className="row">
            <input type="text" defaultValue={d.adsFolder} key={d.adsFolder} placeholder="ex: D:\Copa\Propagandas" style={{ flex: 1 }}
              onBlur={(e) => e.target.value !== d.adsFolder && act('/api/telas/cfg', { adsFolder: e.target.value })} />
            <button className="ghost" onClick={async () => { const r = await post('/api/telas/pick'); if (r.ok && r.folder) act('/api/telas/cfg', { adsFolder: r.folder }); }}>📁 ESCOLHER…</button>
          </div>
          {d.ads.length > 0 && <p className="hint" style={{ margin: 0 }}>tocam nesta ordem, em loop: {d.ads.join(' → ')}</p>}
          <label className="check">
            <input type="checkbox" checked={d.autoMute} onChange={(e) => act('/api/telas/cfg', { autoMute: e.target.checked })} /> mutar sozinho nessas telas
          </label>
          {d.autoMute && (
            <>
              <span className="field">mutar estas fontes de áudio {d.mute === null && <span className="hint">(automático: todas as capturas)</span>}</span>
              {d.inputs.length === 0 && <p className="hint">abra o OBS pra ver a lista</p>}
              {d.inputs.map((i) => (
                <label key={i.name} className="check" style={{ display: 'flex' }}>
                  <input type="checkbox" checked={i.willMute} onChange={(e) => toggle(i.name, e.target.checked)} /> {i.name} <span className="hint" style={{ margin: 0 }}>({i.kind})</span>
                </label>
              ))}
              {d.mute !== null && <button className="ghost" onClick={() => act('/api/telas/cfg', { mute: null })}>↺ voltar ao automático</button>}
            </>
          )}
        </div>
      )}
      {msg && <p className="hint" style={{ color: '#ff9b8f' }}>{msg}</p>}
    </section>
  );
}
