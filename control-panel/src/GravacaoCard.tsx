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
interface MV { ok: boolean; auto: boolean; device: string; recording: boolean; sec: number; parts: number; snapAt: number; lastError: string }

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function GravacaoCard() {
  const [d, setD] = useState<Data | null>(null);
  const [tail, setTail] = useState<number>(12);
  const [msg, setMsg] = useState('');
  const [mv, setMv] = useState<MV | null>(null);
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/gravacao`)).json()) as Data);
      setMv((await (await fetch(`${httpBase()}/api/multiview`)).json()) as MV);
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
      {mv && (
        <>
          <span className="field">🔲 multiview da ATEM (backup de lance polêmico)</span>
          <p className="hint" style={{ marginTop: 0 }}>
            Cabo da saída <b>HDMI OUT da ATEM → {mv.device}</b> no PC. Grava todas as câmeras juntas (qualidade baixa); cada lance marcado vira
            um take <b>🔲 Multiview</b> no Replay Studio — é só dar zoom na câmera que pegou o lance.
          </p>
          <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <span className="pill">
              <span className={`dot ${mv.recording ? 'on' : 'off'}`} />
              {mv.recording ? `🔴 gravando · ${mmss(mv.sec)}` : 'parado'}
            </span>
            <label className="check">
              <input type="checkbox" checked={mv.auto} onChange={(e) => act('/api/multiview/cfg', { auto: e.target.checked })} /> começar sozinho quando a bola rolar
            </label>
            {mv.recording ? (
              <button className="ghost" onClick={() => act('/api/multiview/stop')}>⏹ parar multiview</button>
            ) : (
              <button className="primary" onClick={() => act('/api/multiview/start', {}, '✔ gravando o multiview')}>⏺ GRAVAR MULTIVIEW</button>
            )}
            <button className="ghost" onClick={() => act('/api/multiview/hdmi', {}, '✔ saída HDMI da ATEM no multiview')}>HDMI da ATEM → multiview</button>
          </div>
          {mv.recording && mv.snapAt > 0 && (
            <img src={`${httpBase()}/api/multiview/snap?t=${mv.snapAt}`} alt="multiview agora" style={{ width: 320, borderRadius: 6, border: '1px solid #333' }} />
          )}
          {mv.recording && <p className="hint" style={{ margin: 0 }}>Se a foto mostrar "NO SIGNAL", o cabo HDMI da ATEM não está chegando na placa.</p>}
          {mv.lastError && <p className="hint" style={{ color: '#ff9b8f' }}>{mv.lastError}</p>}
        </>
      )}
      {(msg || d.lastError) && <p className="hint" style={{ color: msg.startsWith('✔') ? '#8dff86' : '#ff9b8f' }}>{msg || d.lastError}</p>}
    </section>
  );
}
