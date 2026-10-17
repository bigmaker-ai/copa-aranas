import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * SPOTIFY (músicas do jogo, só no PC) — conecta a conta UMA vez: o operador cria um "app" grátis no
 * site de desenvolvedor do Spotify, cola o Client ID aqui e faz o login no próprio site do Spotify.
 * Precisa de Spotify Premium pra o sistema escolher a playlist; sem conectar, funciona no modo simples.
 */

interface Data { ok: boolean; instalado: boolean; aberto: boolean; clientId: string; conectado: boolean; playlist: string; redirect: string }

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};

export function SpotifyCard() {
  const [d, setD] = useState<Data | null>(null);
  const [cid, setCid] = useState('');
  const [pl, setPl] = useState('');
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  const load = useCallback(async () => {
    try {
      const r = (await (await fetch(`${httpBase()}/api/spotify`)).json()) as Data;
      setD(r);
      setCid((c) => c || r.clientId);
      setPl((p) => p || r.playlist);
    } catch { /* religando */ }
  }, []);
  useEffect(() => { load(); const i = setInterval(load, 6000); return () => clearInterval(i); }, [load]);
  if (!d) return null;

  return (
    <section className="card">
      <h2>🎵 Spotify — músicas antes do jogo</h2>
      <p className="hint" style={{ marginTop: 0 }}>
        No app da equipe (aba Música → Músicas do jogo → <b>SPOTIFY</b>) a playlist toca no Spotify deste PC, embaralhada e <b>só nas caixas</b> — não vai pra live.
        Hino e música da Copa continuam pelo sistema.
      </p>
      <p className="hint">
        {d.instalado ? '✔ Spotify instalado' : '⚠ Spotify não encontrado neste PC — instale o app do Spotify'}{d.aberto ? ' · aberto' : ''}
        {' · '}{d.conectado ? <b style={{ color: '#8dff86' }}>✔ conta conectada</b> : <b style={{ color: '#ffcf6b' }}>conta não conectada (modo simples: só tocar/pausar/próxima no que estiver no Spotify)</b>}
      </p>

      <label className="hint" style={{ display: 'block', marginBottom: 4 }}>Playlist (link do Spotify)</label>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <input value={pl} onChange={(e) => setPl(e.target.value)} placeholder="https://open.spotify.com/playlist/…" style={{ flex: '1 1 300px' }} />
        <button className="ghost" onClick={async () => { const r = await post('/api/spotify/cfg', { playlist: pl }); setMsg(r.ok ? { t: '✔ playlist salva', ok: true } : { t: `⚠ ${r.error}`, ok: false }); load(); }}>salvar</button>
      </div>

      {!d.conectado ? (
        <details style={{ marginTop: 12 }} open={!d.clientId}>
          <summary style={{ cursor: 'pointer' }}>Conectar a conta do Spotify (uma vez, precisa de Premium)</summary>
          <ol className="hint" style={{ paddingLeft: 18 }}>
            <li>Abra <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">developer.spotify.com/dashboard</a>, entre com a sua conta e clique em <b>Create app</b>.</li>
            <li>Nome: <b>Copa Aranãs</b>. Em <b>Redirect URI</b> cole exatamente: <code>{d.redirect}</code>. Marque <b>Web API</b> e salve.</li>
            <li>Copie o <b>Client ID</b> do app e cole aqui embaixo.</li>
            <li>Clique em <b>CONECTAR</b> e faça o login no site do Spotify.</li>
          </ol>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input value={cid} onChange={(e) => setCid(e.target.value)} placeholder="Client ID" style={{ flex: '1 1 260px' }} />
            <button className="primary" disabled={!cid.trim()} onClick={async () => {
              const r = await post('/api/spotify/cfg', { clientId: cid.trim() });
              if (!r.ok) return setMsg({ t: `⚠ ${r.error}`, ok: false });
              window.open(`${httpBase()}/spotify/login`, '_blank');
              setMsg({ t: 'faça o login na aba que abriu e volte aqui', ok: true });
            }}>CONECTAR</button>
          </div>
        </details>
      ) : (
        <button className="ghost" style={{ marginTop: 10 }} onClick={async () => { await post('/api/spotify/desconectar'); setMsg({ t: 'desconectado', ok: true }); load(); }}>desconectar a conta</button>
      )}
      {msg && <p className="hint" style={{ color: msg.ok ? '#8dff86' : '#ff9b8f' }}>{msg.t}</p>}
    </section>
  );
}
