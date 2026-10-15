import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * ATUALIZAR O PROGRAMA — baixa a versão nova do GitHub e religa sozinho. Nos outros PCs: crie a
 * "chave de leitura" deste PC e cadastre no GitHub uma vez (ela só consegue BAIXAR este projeto;
 * nada da sua conta fica no PC).
 */

interface Ver { hash: string; date: string; msg: string }
interface Data {
  ok: boolean; checking: boolean; applying: boolean; step: string; lastCheck: number; error: string; via: string;
  behind: number; ahead: number; news: string[]; local: Ver | null; remote: Ver | null; key: string; keysPage: string;
}

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string; key?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

export function AtualizarCard() {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  const [restarting, setRestarting] = useState(false);
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/atualizar`)).json()) as Data);
      if (restarting) { setRestarting(false); setMsg({ t: '✔ programa atualizado e religado', ok: true }); }
    } catch {
      /* servidor religando */
    }
  }, [restarting]);
  useEffect(() => {
    load();
    const i = setInterval(load, restarting || d?.applying || d?.checking ? 1500 : 10_000);
    return () => clearInterval(i);
  }, [load, restarting, d?.applying, d?.checking]);
  if (!d) return null;

  const busy = d.applying || restarting;
  return (
    <section className="card">
      <h2>🔄 Atualizar o programa</h2>
      <p className="hint" style={{ marginTop: 0 }}>
        Versão deste PC: <b>{d.local?.hash ?? '—'}</b> ({when(d.local?.date)}){d.remote && <> · no GitHub: <b>{d.remote.hash}</b> ({when(d.remote.date)})</>}
        {d.via && <> · acesso: {d.via}</>}
      </p>

      {d.error ? (
        <p className="hint" style={{ color: '#ff9b8f' }}>⚠ {d.error}</p>
      ) : d.behind > 0 ? (
        <>
          <p style={{ margin: '6px 0', color: '#8dff86', fontWeight: 700 }}>🆕 {d.behind} {d.behind === 1 ? 'novidade' : 'novidades'} pra baixar:</p>
          <ul className="hint" style={{ margin: '0 0 8px', paddingLeft: 18, maxHeight: 160, overflow: 'auto' }}>
            {d.news.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
        </>
      ) : d.lastCheck ? (
        <p className="hint" style={{ color: '#8dff86' }}>✔ este PC está com a versão mais nova{d.ahead > 0 ? ` (e tem ${d.ahead} mudança(s) feitas aqui que ainda não foram pro GitHub)` : ''}</p>
      ) : null}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="ghost" disabled={d.checking || busy} onClick={async () => { const r = await post('/api/atualizar/verificar'); setMsg(r.ok ? null : { t: r.error ?? 'falhou', ok: false }); load(); }}>
          {d.checking ? 'verificando…' : '↻ verificar agora'}
        </button>
        <button className="primary" disabled={busy || d.behind === 0 || !!d.error} onClick={async () => {
          if (!confirm('Atualizar agora? O servidor religa sozinho (uns segundos sem placar/painel). Não faça isso com a transmissão no ar.')) return;
          const r = await post('/api/atualizar/aplicar');
          if (!r.ok) return setMsg({ t: r.error ?? 'não deu', ok: false });
          setRestarting(true);
        }}>⬇ ATUALIZAR AGORA</button>
        {(busy || d.step) && <span className="hint" style={{ margin: 0 }}>{d.step || 'religando…'}</span>}
      </div>
      {msg && <p className="hint" style={{ color: msg.ok ? '#8dff86' : '#ff9b8f' }}>{msg.t}</p>}

      <details style={{ marginTop: 10 }}>
        <summary className="hint" style={{ cursor: 'pointer' }}>🔑 PC novo: liberar este PC pra baixar as atualizações (uma vez só)</summary>
        <ol className="hint" style={{ paddingLeft: 18 }}>
          <li>Clique em <b>CRIAR A CHAVE DESTE PC</b> e depois em <b>copiar</b>.</li>
          <li>Abra o GitHub (no seu login) → página <b>Deploy keys</b> do projeto → <b>Add deploy key</b>.</li>
          <li>Título: o nome deste PC · cole a chave · <b>NÃO</b> marque "Allow write access" → <b>Add key</b>.</li>
          <li>Volte aqui e clique em <b>↻ verificar agora</b>.</li>
        </ol>
        <p className="hint">Essa chave só consegue <b>baixar</b> este projeto — não dá acesso à sua conta, a outros projetos nem a mudar nada. A parte secreta fica só neste PC; se ele for perdido, apague a chave no GitHub.</p>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {!d.key && <button className="primary" onClick={async () => { const r = await post('/api/atualizar/chave'); setMsg(r.ok ? { t: '✔ chave criada — copie e cadastre no GitHub', ok: true } : { t: r.error ?? 'falhou', ok: false }); load(); }}>CRIAR A CHAVE DESTE PC</button>}
          {d.keysPage && <a className="hint" href={d.keysPage} target="_blank" rel="noreferrer">abrir a página Deploy keys do projeto ↗</a>}
        </div>
        {d.key && (
          <div className="row" style={{ gap: 8, alignItems: 'center', marginTop: 6 }}>
            <input type="text" readOnly value={d.key} style={{ flex: 1, fontFamily: 'monospace', fontSize: 12 }} onFocus={(e) => e.target.select()} />
            <button className="ghost" onClick={() => { navigator.clipboard?.writeText(d.key).then(() => setMsg({ t: '✔ chave copiada', ok: true })).catch(() => {}); }}>copiar</button>
          </div>
        )}
      </details>
    </section>
  );
}
