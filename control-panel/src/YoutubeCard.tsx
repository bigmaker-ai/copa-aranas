import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * TRANSMISSÃO NO YOUTUBE — crie as transmissões ANTES no YouTube Studio (uma por jogo, agendada)
 * e cole aqui o link e a chave de cada jogo. Ao escolher o confronto no "Jogo de hoje", o OBS já
 * manda o sinal pra transmissão certa e o YouTube Studio abre: você só clica em "Transmitir ao vivo".
 */

interface G { id: number; date: string | null; round: string; home: { name: string }; away: { name: string } }
interface Saved { link: string; videoId: string; title?: string; keyMask: string; hasKey: boolean; studio: string }
interface Data { ok: boolean; auto: boolean; defaultKeyMask: string; games: Record<string, Saved>; current: number | null; streaming: boolean; reconnecting: boolean; last: { at: number; msg: string; ok: boolean } }

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'sem data');

function GameRow({ g, saved, current, onSaved }: { g: G; saved?: Saved; current: boolean; onSaved: (m: string, ok: boolean) => void }) {
  const [link, setLink] = useState(saved?.link ?? '');
  const [key, setKey] = useState('');
  useEffect(() => setLink(saved?.link ?? ''), [saved?.link]);
  const title = `${g.round} · ${g.home.name} x ${g.away.name}`;
  const ready = !!saved?.videoId && saved.hasKey;
  return (
    <div style={{ borderTop: '1px solid #1f2d26', padding: '10px 0', background: current ? 'rgba(51,224,42,0.06)' : undefined }}>
      <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b>{ready ? '✅' : '⬜'} {title}</b>
        <span className="hint" style={{ margin: 0 }}>{when(g.date)}</span>
        {current && <span className="pill">jogo escolhido agora</span>}
        {saved?.studio && <a className="hint" style={{ margin: 0 }} href={saved.studio} target="_blank" rel="noreferrer">abrir no YouTube Studio ↗</a>}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
        <input type="text" placeholder="link da transmissão (youtube.com/live/… ou studio.youtube.com/video/…)" value={link} onChange={(e) => setLink(e.target.value)} style={{ flex: '2 1 320px' }} />
        <input type="password" placeholder={saved?.hasKey ? `chave salva ${saved.keyMask} (deixe vazio pra manter)` : 'chave da transmissão'} value={key} onChange={(e) => setKey(e.target.value)} style={{ flex: '1 1 200px' }} autoComplete="off" />
        <button className="primary" onClick={async () => {
          const r = await post('/api/youtube/game', { id: g.id, link, key, title });
          if (r.ok) setKey('');
          onSaved(r.ok ? `✔ salvo: ${title}` : r.error ?? 'não salvou', r.ok);
        }}>SALVAR</button>
      </div>
    </div>
  );
}

export function YoutubeCard() {
  const [d, setD] = useState<Data | null>(null);
  const [games, setGames] = useState<G[]>([]);
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  const [defKey, setDefKey] = useState('');
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/youtube`)).json()) as Data);
    } catch {
      /* servidor fora */
    }
  }, []);
  useEffect(() => {
    load();
    fetch(`${httpBase()}/api/ifut/games`).then((r) => r.json()).then((r) => setGames([...(r.today ?? []), ...(r.upcoming ?? [])].slice(0, 12))).catch(() => {});
    const i = setInterval(load, 3000);
    return () => clearInterval(i);
  }, [load]);
  if (!d) return null;
  const act = async (p: string, body?: unknown, ok = '') => {
    const r = await post(p, body);
    setMsg({ t: r.ok ? ok : r.error ?? 'não deu certo', ok: r.ok });
    load();
  };
  const cur = games.find((g) => g.id === d.current);
  const curSaved = d.current ? d.games[String(d.current)] : undefined;

  return (
    <section className="card">
      <h2>📺 Transmissão no YouTube</h2>
      <p className="hint" style={{ marginTop: 0 }}>
        Crie a transmissão de cada jogo <b>antes</b> no YouTube Studio (agendada) e cole aqui o <b>link</b> e a <b>chave</b>. No YouTube, deixe
        <b> desligado o "início automático"</b> — assim o sinal chega na pré-visualização e só vai ao ar quando você clicar em <b>Transmitir ao vivo</b>.
      </p>

      <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <span className="pill">
          <span className={`dot ${d.streaming ? 'on' : 'off'}`} />
          {d.streaming ? (d.reconnecting ? '🟠 OBS reconectando…' : '🔴 OBS mandando o sinal pro YouTube') : 'OBS sem transmitir'}
        </span>
        <span className="hint" style={{ margin: 0 }}>jogo escolhido: <b>{cur ? `${cur.home.name} x ${cur.away.name}` : '—'}</b> {curSaved?.hasKey ? '(transmissão salva ✔)' : d.current ? '(sem transmissão salva)' : ''}</span>
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {d.streaming ? (
          <button className="ghost" onClick={() => act('/api/youtube/stop', {}, '✔ transmissão parada no OBS')}>⏹ parar a transmissão</button>
        ) : (
          <button className="primary" disabled={!d.current} onClick={() => act('/api/youtube/start', {}, '✔ sinal indo pro YouTube — clique em "Transmitir ao vivo" no Studio que abriu')}>🔴 INICIAR (OBS → YouTube) E ABRIR O STUDIO</button>
        )}
        {curSaved?.studio && <button className="ghost" onClick={() => act('/api/youtube/open', {}, '✔ YouTube Studio aberto')}>🌐 abrir o YouTube Studio</button>}
        <label className="check">
          <input type="checkbox" checked={d.auto} onChange={(e) => act('/api/youtube/cfg', { auto: e.target.checked })} /> iniciar sozinho ao escolher o jogo
        </label>
      </div>
      {d.last.msg && <p className="hint" style={{ color: d.last.ok ? '#8dff86' : '#ff9b8f', margin: '4px 0' }}>{new Date(d.last.at).toLocaleTimeString('pt-BR')} · {d.last.msg}</p>}
      {msg && <p className="hint" style={{ color: msg.ok ? '#8dff86' : '#ff9b8f', margin: '4px 0' }}>{msg.t}</p>}

      <span className="field">transmissão de cada jogo</span>
      {games.length === 0 && <p className="hint">nenhum jogo encontrado no iFut</p>}
      {games.map((g) => (
        <GameRow key={g.id} g={g} saved={d.games[String(g.id)]} current={g.id === d.current} onSaved={(t, ok) => { setMsg({ t, ok }); load(); }} />
      ))}

      <span className="field">chave padrão (se todos os jogos usam a MESMA chave)</span>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <input type="password" placeholder={d.defaultKeyMask ? `salva ${d.defaultKeyMask}` : 'opcional'} value={defKey} onChange={(e) => setDefKey(e.target.value)} style={{ flex: '1 1 240px' }} autoComplete="off" />
        <button className="ghost" onClick={async () => { await act('/api/youtube/cfg', { defaultKey: defKey }, '✔ chave padrão salva'); setDefKey(''); }}>salvar</button>
      </div>
    </section>
  );
}
