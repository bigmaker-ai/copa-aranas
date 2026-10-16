import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * COLEÇÃO DE CENAS DO OBS — qual coleção o sistema usa. Fica salva (vale depois de desligar o PC):
 * ao ligar pelo atalho "Copa Aranas", o OBS já abre nela. Dá pra escolher uma que existe ou criar uma nova.
 */

interface Data {
  ok: boolean; colecao: string; abrirObs: boolean; colecoes: string[]; atual: string;
  conectado: boolean; ocupado: string; obsAberto: boolean; obsInstalado: boolean;
}

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string; nota?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};

export function ObsColecaoCard() {
  const [d, setD] = useState<Data | null>(null);
  const [sel, setSel] = useState('');
  const [nova, setNova] = useState('');
  const [criando, setCriando] = useState(false);
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  const load = useCallback(async () => {
    try {
      const r = (await (await fetch(`${httpBase()}/api/obs/colecao`)).json()) as Data;
      setD(r);
      setSel((s) => s || r.colecao || r.atual || '');
    } catch { /* servidor religando */ }
  }, []);
  useEffect(() => { load(); const i = setInterval(load, 8000); return () => clearInterval(i); }, [load]);
  if (!d) return null;

  const salvar = async (nome: string, criar: boolean) => {
    if (!nome.trim()) return;
    const r = await post('/api/obs/colecao', { nome: nome.trim(), criar });
    setMsg({ t: r.ok ? `✔ ${r.nota ?? 'salvo'}` : `⚠ ${r.error}`, ok: r.ok });
    if (r.ok) { setSel(nome.trim()); setCriando(false); setNova(''); }
    load();
  };
  const salvo = d.colecao;
  const diferente = d.conectado && salvo && d.atual && d.atual !== salvo;

  return (
    <section className="card">
      <h2>🎬 Coleção de cenas do OBS</h2>
      <p className="hint" style={{ marginTop: 0 }}>
        {salvo ? <>O sistema usa <b>{salvo}</b>. Ao ligar pelo atalho da área de trabalho, o OBS já abre nela.</> : <>Escolha qual coleção de cenas o sistema usa — fica salva, mesmo desligando o PC.</>}
        {d.conectado ? <> · OBS aberto em <b>{d.atual}</b>{d.ocupado ? ` (${d.ocupado})` : ''}</> : d.obsAberto ? ' · OBS aberto (conectando…)' : ' · OBS fechado'}
      </p>
      {diferente && <p className="hint" style={{ color: '#ffcf6b' }}>⚠ o OBS está em outra coleção{d.ocupado ? ` — não troco enquanto estiver ${d.ocupado}` : ''}.</p>}

      {!criando ? (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select value={sel} onChange={(e) => setSel(e.target.value)} style={{ flex: '1 1 220px' }}>
            {!sel && <option value="">— escolha —</option>}
            {d.colecoes.map((c) => <option key={c} value={c}>{c}{c === d.atual ? ' (aberta agora)' : ''}</option>)}
          </select>
          <button className="primary" disabled={!sel || (sel === salvo && !diferente)} onClick={() => salvar(sel, false)}>
            {sel === salvo && !diferente ? '✔ salva' : 'USAR ESTA'}
          </button>
          <button className="ghost" onClick={() => setCriando(true)}>＋ criar nova</button>
        </div>
      ) : (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input autoFocus value={nova} onChange={(e) => setNova(e.target.value)} placeholder="nome da coleção nova (ex.: Copa Aranãs 2026)" style={{ flex: '1 1 260px' }}
            onKeyDown={(e) => { if (e.key === 'Enter') salvar(nova, true); }} />
          <button className="primary" disabled={!nova.trim()} onClick={() => salvar(nova, true)}>CRIAR E USAR</button>
          <button className="ghost" onClick={() => setCriando(false)}>cancelar</button>
        </div>
      )}

      <label className="row" style={{ gap: 8, alignItems: 'center', marginTop: 10, cursor: 'pointer' }}>
        <input type="checkbox" checked={d.abrirObs} onChange={async (e) => { await post('/api/obs/colecao', { abrirObs: e.target.checked }); load(); }} />
        <span>abrir o OBS sozinho quando ligar o sistema</span>
      </label>
      {!d.obsAberto && d.obsInstalado && (
        <button className="ghost" style={{ marginTop: 8 }} onClick={async () => { const r = await post('/api/obs/abrir'); setMsg({ t: r.ok ? `✔ ${r.nota ?? 'abrindo o OBS…'}` : `⚠ ${r.error}`, ok: r.ok }); }}>
          ▶ abrir o OBS agora
        </button>
      )}
      {msg && <p className="hint" style={{ color: msg.ok ? '#8dff86' : '#ff9b8f' }}>{msg.t}</p>}
    </section>
  );
}
