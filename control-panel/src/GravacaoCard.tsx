import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * GRAVAÇÃO DO JOGO INTEIRO (backup) — liga sozinha quando a bola rola, grava em partes; cada parte
 * pronta aparece no Replay Studio. "Fechar a parte agora" deixa o trecho até agora disponível já.
 * + a duração do ▶ REPLAY (os últimos N segundos do GRAVAR).
 */

interface Data {
  ok: boolean;
  auto: boolean;
  partMin: number;
  recording: boolean;
  part: number;
  partSec: number;
  parts: Array<{ n: number; file: string; fromMin: string; toMin: string }>;
  lastError: string;
}

const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as { ok: boolean; error?: string; seconds?: number };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function GravacaoCard() {
  const [d, setD] = useState<Data | null>(null);
  const [tail, setTail] = useState<number>(12);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/gravacao`)).json()) as Data);
      const l = await (await fetch(`${httpBase()}/api/lances`)).json();
      if (l?.tailSec) setTail(l.tailSec);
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
  const act = async (p: string, body?: unknown, ok = '') => {
    const r = await post(p, body);
    setMsg(r.ok ? ok : r.error ?? 'não deu certo');
    load();
  };

  return (
    <section className="card">
      <h2>🎥 Replay e gravação do jogo</h2>

      <span className="field">▶ REPLAY (botão do cartão Replay)</span>
      <div className="row" style={{ alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span className="hint" style={{ margin: 0 }}>Depois do lance, conte até 5 e aperte ● GRAVAR REPLAY; o ▶ REPLAY mostra os últimos</span>
        <select value={tail} onChange={(e) => act('/api/replay/tail', { seconds: Number(e.target.value) })}>
          {[8, 10, 12, 15, 20, 30].map((s) => <option key={s} value={s}>{s} segundos</option>)}
        </select>
        <span className="hint" style={{ margin: 0 }}>com as barras na entrada e na saída. Gol: o lance em 1x e depois em câmera lenta, sozinho.</span>
      </div>

      <span className="field">gravação do jogo inteiro (backup)</span>
      <p className="hint" style={{ marginTop: 0 }}>
        Grava o jogo todo em partes — cada parte pronta aparece no <b>🎬 Replay Studio</b> pra rever qualquer lance antigo, mesmo o que não deu replay.
      </p>
      <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <span className="pill">
          <span className={`dot ${d.recording ? 'on' : 'off'}`} />
          {d.recording ? `🔴 gravando · parte ${d.part} · ${mmss(d.partSec)}` : 'parado'}
        </span>
        <label className="check">
          <input type="checkbox" checked={d.auto} onChange={(e) => act('/api/gravacao/cfg', { auto: e.target.checked })} /> começar sozinha quando a bola rolar (para no fim de jogo)
        </label>
        <label className="check">
          partes de
          <select value={d.partMin} onChange={(e) => act('/api/gravacao/cfg', { partMin: Number(e.target.value) })}>
            {[3, 5, 10, 15].map((m) => <option key={m} value={m}>{m} min</option>)}
          </select>
        </label>
      </div>
      <div className="row">
        {d.recording ? (
          <>
            <button className="primary" onClick={() => act('/api/gravacao/split', {}, '✔ parte fechada — já está no Replay Studio')}>📂 FECHAR A PARTE AGORA (ver no Studio)</button>
            <button className="ghost" onClick={() => act('/api/gravacao/stop')}>⏹ parar gravação</button>
          </>
        ) : (
          <button className="primary" onClick={() => act('/api/gravacao/start')}>⏺ GRAVAR O JOGO AGORA</button>
        )}
      </div>
      {d.parts.length > 0 && (
        <p className="hint" style={{ margin: 0 }}>prontas: {d.parts.slice(-6).map((p) => `parte ${p.n} (${p.fromMin}'–${p.toMin}')`).join(' · ')}</p>
      )}
      {(msg || d.lastError) && <p className="hint" style={{ color: msg.startsWith('✔') ? '#8dff86' : '#ff9b8f' }}>{msg || d.lastError}</p>}
    </section>
  );
}
