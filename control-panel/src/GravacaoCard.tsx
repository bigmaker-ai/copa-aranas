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
interface Cam { id: string; label: string; device: string; recording: boolean; sec: number; snapAt: number; lastError: string }
interface Cams { ok: boolean; auto: boolean; vcam: { type: number; source?: string; scene?: string } | null; cams: Cam[] }
const CAM_INFO: Record<string, string> = {
  limpa: 'a câmera SEM placar — o próprio OBS grava a cena "[CA] Câmera limpa · gravação" (plugin Source Record, fora do ar). Os replays saem daqui — ● GRAVAR REPLAY, celular dos comentaristas e os lances.',
  multiview: 'a saída HDMI da ATEM pela placa de captura: todas as câmeras juntas (qualidade baixa) — dê zoom na câmera que pegou o lance polêmico.',
};

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function GravacaoCard() {
  const [d, setD] = useState<Data | null>(null);
  const [tail, setTail] = useState<number>(12);
  const [msg, setMsg] = useState('');
  const [cams, setCams] = useState<Cams | null>(null);
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/gravacao`)).json()) as Data);
      setCams((await (await fetch(`${httpBase()}/api/cameras`)).json()) as Cams);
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
      {cams && (
        <>
          <span className="field">câmeras gravando o jogo inteiro (cada uma = 1 vídeo no Replay Studio → aba JOGO INTEIRO)</span>
          <label className="check" style={{ marginTop: 0 }}>
            <input type="checkbox" checked={cams.auto} onChange={(e) => act('/api/cameras/cfg', { auto: e.target.checked })} /> começar sozinhas quando a bola rolar (param no fim de jogo)
          </label>
          {cams.cams.map((c) => (
            <div key={c.id} style={{ borderTop: '1px solid #1f2d26', paddingTop: 10, marginTop: 6 }}>
              <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <b>{c.id === 'limpa' ? '🎥' : c.id.startsWith('cel-') ? '📱' : '🔲'} {c.label}</b>
                <span className="pill">
                  <span className={`dot ${c.recording ? 'on' : 'off'}`} />
                  {c.recording ? `🔴 gravando · ${mmss(c.sec)}` : 'parado'}
                </span>
                {c.recording ? (
                  <button className="ghost" onClick={() => act(`/api/cameras/${c.id}/stop`)}>⏹ parar</button>
                ) : (
                  <button className="primary" onClick={() => act(`/api/cameras/${c.id}/start`, {}, `✔ gravando: ${c.label}`)}>⏺ GRAVAR</button>
                )}
                {c.id === 'multiview' && <button className="ghost" onClick={() => act('/api/multiview/hdmi', {}, '✔ saída HDMI da ATEM no multiview')}>HDMI da ATEM → multiview</button>}
                {c.id === 'limpa' && c.lastError.includes('PROGRAMA') && (
                  <button className="primary" onClick={() => act('/api/cameras/vcam-fix', {}, '✔ Câmera Virtual configurada — abra o OBS de novo')}>CONFIGURAR CÂMERA LIMPA</button>
                )}
              </div>
              <p className="hint" style={{ margin: '4px 0' }}>{CAM_INFO[c.id] ?? (c.id.startsWith('cel-') ? 'câmera de celular — o OBS grava a imagem dele o jogo todo enquanto ele está conectado (troca de ângulo no replay ao vivo)' : '')} <span style={{ opacity: 0.7 }}>({c.device})</span></p>
              {c.recording && c.snapAt > 0 && (
                <img src={`${httpBase()}/api/cameras/${c.id}/snap?t=${c.snapAt}`} alt={`${c.label} agora`} style={{ width: 320, borderRadius: 6, border: '1px solid #333' }} />
              )}
              {c.id === 'multiview' && c.recording && <p className="hint" style={{ margin: 0 }}>Se a foto mostrar "NO SIGNAL", o cabo HDMI da ATEM não está chegando na placa.</p>}
              {c.lastError && <p className="hint" style={{ color: '#ff9b8f', margin: '4px 0' }}>{c.lastError}</p>}
            </div>
          ))}
        </>
      )}
      {(msg || d.lastError) && <p className="hint" style={{ color: msg.startsWith('✔') ? '#8dff86' : '#ff9b8f' }}>{msg || d.lastError}</p>}
    </section>
  );
}
