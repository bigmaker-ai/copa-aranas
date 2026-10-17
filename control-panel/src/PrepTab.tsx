import { YoutubeCard } from './YoutubeCard.js';
import { AtualizarCard } from './AtualizarCard.js';
import { ObsColecaoCard } from './ObsColecaoCard.js';
import { DadosCard } from './DadosCard.js';
import { SpotifyCard } from './SpotifyCard.js';
import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';
import { MatchPicker } from './MatchPicker.js';
import { EquipeCard } from './EquipeCard.js';

/**
 * PREPARAR O JOGO — lista verde/vermelha com o conserto de cada item.
 * O leigo segue de cima pra baixo até ficar tudo verde.
 */

interface Check {
  id: string;
  group: 'obs' | 'jogo' | 'extra';
  title: string;
  state: 'ok' | 'warn' | 'fail';
  detail: string;
  fix?: string;
  fixLabel?: string;
  input?: 'obsPassword' | 'liveScene' | 'folder';
  value?: string;
  flag?: boolean;
  goto?: string;
  optional?: boolean;
}
interface Pre {
  ok: boolean;
  ready: boolean;
  fails: number;
  checks: Check[];
  scenes: string[];
  liveScene: string;
}

const GROUP = { obs: '1. OBS', jogo: '2. Este jogo', extra: '3. Extras (opcional)' } as const;
const ICON = { ok: '✅', warn: '⚠️', fail: '❌' } as const;

async function post(path: string, body?: unknown) {
  try {
    const r = await fetch(`${httpBase()}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    return (await r.json()) as { ok: boolean; error?: string; notes?: string[] };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
}

export function PrepTab({ onGoto, gameRunning }: { onGoto: (tab: string) => void; gameRunning: boolean }) {
  const [pre, setPre] = useState<Pre | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ id: string; text: string; ok: boolean } | null>(null);
  const [pwd, setPwd] = useState('');
  const [scene, setScene] = useState('');
  const [folder, setFolder] = useState<string | null>(null);
  const [perGame, setPerGame] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    try {
      const r = (await (await fetch(`${httpBase()}/api/preflight`)).json()) as Pre;
      setPre(r);
      setScene((s) => s || r.liveScene || '');
    } catch {
      setPre(null);
    }
  }, []);
  useEffect(() => {
    load();
    const i = setInterval(load, 4000);
    return () => clearInterval(i);
  }, [load]);

  const fix = async (c: Check, body?: unknown, route = c.fix) => {
    if (!route) return;
    setBusy(c.id);
    setMsg(null);
    const r = await post(`/api/preflight/fix/${route}`, body);
    setBusy('');
    setMsg({ id: c.id, ok: r.ok, text: r.ok ? (r.notes?.length ? r.notes.join(' · ') : 'feito ✔') : r.error ?? 'não deu certo' });
    load();
  };

  if (!pre) {
    return (
      <div className="prep">
        <section className="card"><h2>Preparar o jogo</h2><p className="hint">Conectando no servidor…</p></section>
      </div>
    );
  }

  return (
    <div className="prep">
      <DadosCard />
      <ObsColecaoCard />
      <SpotifyCard />
      <MatchPicker gameRunning={gameRunning} />
      <YoutubeCard />
      <AtualizarCard />
      <div className={`prep-hero ${pre.ready ? 'ok' : ''}`}>
        {pre.ready ? '✅ TUDO PRONTO PRA TRANSMITIR' : `${pre.fails > 1 ? `Faltam ${pre.fails} passos` : 'Falta 1 passo'} — siga de cima pra baixo`}
      </div>
      {(Object.keys(GROUP) as Array<keyof typeof GROUP>).map((g) => (
        <section key={g} className="card">
          <h2>{GROUP[g]}</h2>
          {pre.checks.filter((c) => c.group === g).map((c) => (
            <div key={c.id} className={`prep-item ${c.state}`}>
              <div className="prep-ico">{ICON[c.state]}</div>
              <div className="prep-body">
                <b>{c.title}</b>
                <div className="prep-detail">{c.detail}</div>

                {c.input === 'obsPassword' && (
                  <div className="row">
                    <input type="password" placeholder="senha do WebSocket do OBS" value={pwd} onChange={(e) => setPwd(e.target.value)} style={{ flex: 1 }} />
                    <button className="primary" disabled={busy === c.id} onClick={() => fix(c, { password: pwd }, 'obs-password')}>CONECTAR</button>
                  </div>
                )}
                {c.input === 'liveScene' && pre.scenes.length > 0 && (
                  <div className="row">
                    <select value={scene} onChange={(e) => setScene(e.target.value)} style={{ flex: 1 }}>
                      <option value="">escolha a cena da câmera…</option>
                      {pre.scenes.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <button className={c.state === 'ok' ? 'ghost' : 'primary'} disabled={!scene || busy === c.id} onClick={() => fix(c, { scene }, 'live-scene')}>
                      {c.state === 'ok' ? 'trocar' : 'USAR ESSA'}
                    </button>
                  </div>
                )}
                {c.input === 'folder' && (
                  <>
                    <div className="row">
                      <input type="text" placeholder="ex: D:\Replays Copa Aranãs" value={folder ?? c.value ?? ''} onChange={(e) => setFolder(e.target.value)} style={{ flex: 1 }} />
                      <button className="ghost" disabled={busy === c.id} onClick={() => fix(c, { base: folder ?? c.value ?? '', perGame: perGame ?? c.flag ?? true }, 'folder')}>SALVAR PASTA</button>
                    </div>
                    <label className="check">
                      <input type="checkbox" checked={perGame ?? c.flag ?? true} onChange={(e) => setPerGame(e.target.checked)} />
                      {'uma subpasta por jogo (ex: …\\2026-10-17 TDG x ARANÃS), criada ao escolher o jogo do dia'}
                    </label>
                  </>
                )}
                {c.fix && (
                  <div className="row">
                    <button className={c.state === 'ok' ? 'ghost' : 'primary big'} disabled={busy === c.id} onClick={() => fix(c)}>
                      {busy === c.id ? 'fazendo…' : c.fixLabel ?? 'CONSERTAR'}
                    </button>
                  </div>
                )}
                {c.goto && c.state !== 'ok' && (
                  <div className="row"><button className="ghost" onClick={() => onGoto(c.goto!)}>ir pra aba {c.goto} →</button></div>
                )}
                {msg && msg.id === c.id && <div className={`prep-msg ${msg.ok ? 'ok' : ''}`}>{msg.text}</div>}
              </div>
            </div>
          ))}
        </section>
      ))}
      <EquipeCard />
      <p className="hint" style={{ textAlign: 'center' }}>A lista se atualiza sozinha a cada 4 segundos.</p>
    </div>
  );
}
