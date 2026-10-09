import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { httpBase } from './serverAddr.js';

/**
 * CELULARES DA EQUIPE — QR pra entrar, mesa de corte (ATEM), postos (cada câmera) e o QR do
 * app Larix pras câmeras sem fio. A página do celular é /movel (no servidor).
 */

interface Posto {
  id: string;
  name: string;
  kind: 'atem' | 'sem-fio' | 'nenhum';
  atemInput?: number;
  srtPort?: number;
  obsScene?: string;
}
interface Equipe {
  ok: boolean;
  postos: Posto[];
  atemMain: number;
  url: string;
  urlHttp: string;
  larix: Record<string, { link: string; srt: string }>;
  peers: Array<{ id: string; name: string; talking: boolean }>;
}
interface Atem {
  ok: boolean;
  ip: string;
  connected: boolean;
  model: string;
  program: number | null;
  preview: number | null;
  inputs: Array<{ id: number; name: string }>;
  found: string[];
  error: string;
}

function Qr({ text, size = 150 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(text, { margin: 1, width: size * 2 }).then(setSrc).catch(() => setSrc(''));
  }, [text, size]);
  return src ? <img src={src} width={size} height={size} style={{ background: '#fff', borderRadius: 8 }} /> : null;
}

const get = async <T,>(p: string): Promise<T | null> => {
  try {
    return (await (await fetch(`${httpBase()}${p}`)).json()) as T;
  } catch {
    return null;
  }
};
const post = async (p: string, body?: unknown) => {
  try {
    return (await (await fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()) as any;
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
};

interface Tele { fps?: number; h?: number; mbps?: number; limit?: string; rtt?: number | null; freezes?: number; lostPct?: number; jitter?: number }
interface CelCam { id: string; name: string; scene: string; online: boolean; onAir: boolean; tele?: { pub: Tele | null; sub: Tele | null } }

/** resumo da saúde da conexão de uma câmera de celular */
function health(c: CelCam): { txt: string; bad: boolean } {
  const p = c.tele?.pub, s = c.tele?.sub;
  if (!c.online) return { txt: 'desconectado', bad: true };
  if (!s) return { txt: 'o OBS ainda não recebe (navegador do OBS?)', bad: true };
  const parts = [`${s.h ?? '?'}p · ${s.fps ?? 0} fps`];
  if (p?.mbps != null) parts.push(`${p.mbps} Mbps`);
  if (s.lostPct) parts.push(`perda ${s.lostPct}%`);
  if (s.jitter != null) parts.push(`oscila ${s.jitter} ms`);
  const why = p?.limit === 'bandwidth' ? ' · ⚠ Wi-Fi fraco' : p?.limit === 'cpu' ? ' · ⚠ celular no limite' : '';
  const bad = (s.fps ?? 0) < 24 || (s.lostPct ?? 0) > 1 || !!why;
  return { txt: parts.join(' · ') + why, bad };
}

export function EquipeCard() {
  const [eq, setEq] = useState<Equipe | null>(null);
  const [cels, setCels] = useState<CelCam[]>([]);
  const [at, setAt] = useState<Atem | null>(null);
  const [postos, setPostos] = useState<Posto[] | null>(null);
  const [main, setMain] = useState(1);
  const [ip, setIp] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [e, a, c] = await Promise.all([get<Equipe>('/api/equipe'), get<Atem>('/api/atem'), get<{ cams: CelCam[] }>('/api/celcam')]);
    if (c?.cams) setCels(c.cams);
    if (e?.ok) {
      setEq(e);
      setPostos((p) => p ?? e.postos);
      setMain((m) => (m === 1 ? e.atemMain : m));
    }
    if (a) setAt(a);
  }, []);
  useEffect(() => {
    load();
    const i = setInterval(load, 3000);
    return () => clearInterval(i);
  }, [load]);

  const savePostos = async () => {
    setBusy(true);
    const r = await post('/api/equipe/config', { postos, atemMain: main });
    setBusy(false);
    if (r.ok) {
      setPostos(r.postos);
      setMsg('✔ salvo' + (r.notes?.length ? ' · ' + r.notes.join(' · ') : ''));
    } else setMsg(r.error ?? 'não salvou');
    load();
  };
  const connectAtem = async () => {
    setBusy(true);
    const r = await post('/api/atem/config', { ip });
    setBusy(false);
    setMsg(r.ok ? `✔ ATEM conectado (${r.model || r.ip})` : r.error);
    load();
  };
  const upd = (i: number, patch: Partial<Posto>) => setPostos((ps) => (ps ?? []).map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const inputs = at?.inputs?.length ? at.inputs : [1, 2, 3, 4].map((id) => ({ id, name: `HDMI ${id}` }));

  return (
    <section className="card">
      <h2>📱 Celulares da equipe</h2>
      <p className="hint" style={{ marginTop: 0 }}>
        Celular no <b>mesmo Wi-Fi</b> do PC (Android ou iPhone). Na 1ª vez aparece “conexão não é particular” →
        <b> Avançado → Continuar</b> (é o PC da transmissão; precisa ser seguro pra câmera e o microfone).
      </p>
      {/* dois QR bem separados, cada um num quadro com título — pra ninguém escanear o errado */}
      <div className="qr-pair">
        <div className="qr-box cam">
          <div className="qr-title">📸 CÂMERA DE CELULAR</div>
          <div className="qr-sub">pra quem vai FILMAR com o celular</div>
          {eq && <Qr text={eq.url.replace('/movel', '/cel')} size={170} />}
          <p className="hint">
            Escaneou → digita o nome → o sistema <b>cria a cena “[CA] Cel — Nome” no OBS</b> com a imagem do celular, sem fio.
            <b> O mesmo QR serve pra quantas câmeras quiser</b>: cada celular vira uma câmera.
          </p>
        </div>
        <div className="qr-box crew">
          <div className="qr-title">🎧 EQUIPE / INTERCOM</div>
          <div className="qr-sub">pra quem opera câmera no ATEM ou só fala no intercom</div>
          {eq && <Qr text={eq.url} size={170} />}
          <p className="hint">PÔR MINHA CÂMERA NO AR (ATEM), VOLTAR, luz de no ar, MARCAR LANCE e intercom (fone + segure pra falar).</p>
          {eq && eq.peers.length > 0 && (
            <p className="hint">🎧 no intercom agora: {eq.peers.map((p) => (p.talking ? `🎙${p.name}` : p.name)).join(', ')}</p>
          )}
        </div>
      </div>

      <span className="field">📸 câmeras de celular conectadas</span>
      {cels.length === 0 && <p className="hint">Nenhum celular ainda.</p>}
      {cels.map((c) => (
        <div key={c.id} className="cel-row">
          <span className={`dot ${c.online ? 'on' : 'off'}`} />
          <b style={{ flex: 1 }}>{c.name}</b>
          {c.onAir && <span className="pill" style={{ background: '#ff3b30', color: '#fff' }}>NO AR</span>}
          <span className="hint" style={{ margin: 0, color: health(c).bad ? '#ffb3a8' : '#8dff86' }}>{health(c).txt}</span>
          <button className="ghost" onClick={() => post(`/api/celcam/${c.id}/air`).then(load)}>no ar</button>
          <button className="ghost" title="apaga a cena dele no OBS" onClick={() => post(`/api/celcam/${c.id}/delete`).then((r) => { if (!r.ok) setMsg(r.error); load(); })}>✕</button>
        </div>
      ))}

      <span className="field">mesa de corte (ATEM)</span>
      <div className="row">
        <span className="pill">
          <span className={`dot ${at?.connected ? 'on' : 'off'}`} />
          {at?.connected ? `${at.model || 'ATEM'} · ${at.ip} · no ar: entrada ${at.program}` : at?.ip ? `não conectado (${at.ip})` : 'não configurado'}
        </span>
      </div>
      <div className="row">
        <input type="text" placeholder={at?.found?.[0] ? `achei: ${at.found[0]} (deixe vazio pra usar)` : 'IP do ATEM (ex: 192.168.0.240)'} value={ip}
          onChange={(e) => setIp(e.target.value)} style={{ flex: 1 }} />
        <button className="primary" disabled={busy} onClick={connectAtem}>CONECTAR</button>
      </div>
      <p className="hint">O ATEM precisa estar no roteador por cabo de rede. O IP aparece no ATEM Software Control (Configurações → Rede).</p>

      <span className="field">postos (as câmeras)</span>
      {(postos ?? []).map((p, i) => (
        <div key={p.id} className="posto">
          <input type="text" value={p.name} onChange={(e) => upd(i, { name: e.target.value })} style={{ flex: 2 }} />
          <select value={p.kind} onChange={(e) => upd(i, { kind: e.target.value as Posto['kind'] })} style={{ flex: 2 }}>
            <option value="atem">câmera no ATEM</option>
            <option value="sem-fio">celular sem fio (Larix → OBS)</option>
            <option value="nenhum">sem câmera (só intercom)</option>
          </select>
          {p.kind === 'atem' && (
            <select value={p.atemInput ?? 1} onChange={(e) => upd(i, { atemInput: Number(e.target.value) })} style={{ flex: 1 }}>
              {inputs.map((x) => <option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}
            </select>
          )}
          <button className="ghost" style={{ flex: 0 }} onClick={() => setPostos((ps) => (ps ?? []).filter((_, j) => j !== i))}>✕</button>
          {p.kind === 'sem-fio' && eq?.larix[p.id] && (
            <div className="posto-larix">
              <Qr text={eq.larix[p.id].link} size={110} />
              <span className="hint">
                Com o <b>Larix Broadcaster</b> instalado, o operador escaneia este QR e o app já fica configurado.
                Ou à mão: <code>{eq.larix[p.id].srt}</code> · cena no OBS: <b>{p.obsScene}</b>
              </span>
            </div>
          )}
        </div>
      ))}
      <div className="row">
        <button className="ghost" onClick={() => setPostos((ps) => [...(ps ?? []), { id: `c${Date.now().toString(36)}`, name: `Câmera ${(ps?.length ?? 0) + 1}`, kind: 'atem', atemInput: 2 }])}>
          + posto
        </button>
      </div>
      <div className="row">
        <label className="field" style={{ margin: 0, flex: 1 }}>“voltar” vai pra entrada do ATEM</label>
        <select value={main} onChange={(e) => setMain(Number(e.target.value))} style={{ flex: 1 }}>
          {inputs.map((x) => <option key={x.id} value={x.id}>{x.id} · {x.name}</option>)}
        </select>
      </div>
      <div className="row">
        <button className="primary" disabled={busy} onClick={savePostos}>SALVAR POSTOS</button>
      </div>
      {msg && <div className="prep-msg ok" style={{ color: msg.startsWith('✔') ? undefined : '#ffc4bb' }}>{msg}</div>}
    </section>
  );
}
