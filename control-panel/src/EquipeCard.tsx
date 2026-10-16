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
  url: string; qrTeam?: string; qrCam?: string;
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

interface Tele { camFps?: number; fps?: number; h?: number; mbps?: number; limit?: string; rtt?: number | null; freezes?: number; lostPct?: number; jitter?: number }
interface CelCam {
  id: string;
  name: string;
  scene: string;
  online: boolean;
  onAir: boolean;
  tele?: { pub: Tele | null; sub: Tele | null };
  health?: { level: 'ok' | 'weak' | 'bad' | 'lost'; why: string };
}
interface CelList { cams: CelCam[]; opts?: { autoFallback: boolean }; lastAuto?: { id: string; name: string; why: string } | null }

/** resumo da saúde da conexão de uma câmera de celular */
function health(c: CelCam): { txt: string; bad: boolean } {
  const p = c.tele?.pub, s = c.tele?.sub;
  if (!c.online) return { txt: 'desconectado', bad: true };
  if (!s) return { txt: 'o OBS ainda não recebe (navegador do OBS?)', bad: true };
  const parts = [`${s.h ?? '?'}p · ${s.fps ?? 0} fps`];
  if (p?.camFps) parts.push(`câmera ${p.camFps} fps`);
  if (p?.mbps != null) parts.push(`${p.mbps} Mbps`);
  if (s.lostPct) parts.push(`perda ${s.lostPct}%`);
  if (s.jitter != null) parts.push(`oscila ${s.jitter} ms`);
  const why = p?.limit === 'bandwidth' ? ' · ⚠ Wi-Fi fraco' : p?.limit === 'cpu' ? ' · ⚠ celular no limite' : '';
  const bad = (s.fps ?? 0) < 24 || (s.lostPct ?? 0) > 1 || !!why || (c.health?.level ?? 'ok') !== 'ok';
  return { txt: parts.join(' · ') + why, bad };
}

export function EquipeCard() {
  const [eq, setEq] = useState<Equipe | null>(null);
  const [cels, setCels] = useState<CelCam[]>([]);
  const [autoFb, setAutoFb] = useState(true);
  const [at, setAt] = useState<Atem | null>(null);
  const [postos, setPostos] = useState<Posto[] | null>(null);
  const [main, setMain] = useState(1);
  const [ip, setIp] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [e, a, c] = await Promise.all([get<Equipe>('/api/equipe'), get<Atem>('/api/atem'), get<CelList>('/api/celcam')]);
    if (c?.cams) setCels(c.cams);
    if (c?.opts) setAutoFb(c.opts.autoFallback);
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
  const [scan, setScan] = useState<string[] | null>(null);
  const scanAtem = async () => {
    setBusy(true);
    setMsg('procurando o ATEM na rede…');
    const r = await post('/api/atem/scan');
    setBusy(false);
    setScan(r.found ?? []);
    if (r.found?.length === 1) setIp(r.found[0]);
    setMsg(r.found?.length ? `achei: ${r.found.join(', ')} — clique em CONECTAR` : 'não achei nenhum ATEM: confira o cabo de rede do ATEM no MESMO roteador do PC');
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
          {eq && <Qr text={eq.qrCam ?? eq.url.replace('/movel', '/cel')} size={170} />}
          <p className="hint">
            Escaneou → digita o nome → o sistema <b>cria a cena “[CA] Cel — Nome” no OBS</b> com a imagem do celular, sem fio.
            <b> O mesmo QR serve pra quantas câmeras quiser</b>: cada celular vira uma câmera.
          </p>
        </div>
        <div className="qr-box crew">
          <div className="qr-title">🎧 EQUIPE / INTERCOM</div>
          <div className="qr-sub">pra quem opera câmera no ATEM ou só fala no intercom</div>
          {eq && <Qr text={eq.qrTeam ?? eq.url} size={170} />}
          <p className="hint">PÔR MINHA CÂMERA NO AR (ATEM), VOLTAR, luz de no ar, MARCAR LANCE e intercom (fone + segure pra falar).</p>
          <p className="hint">
            📲 <b>Escaneou uma vez, virou app:</b> o QR já abre pelo endereço fixo <b>copa-aranas.local</b> (se o celular aceitar) e pede pra pôr o
            ícone na tela inicial. Depois é só tocar no ícone — ele acha este PC sozinho em <b>qualquer Wi-Fi</b> (sistema ligado, mesmo Wi-Fi).
          </p>
          {eq && eq.peers.length > 0 && (
            <p className="hint">🎧 no intercom agora: {eq.peers.map((p) => (p.talking ? `🎙${p.name}` : p.name)).join(', ')}</p>
          )}
        </div>
      </div>

      <span className="field">📸 câmeras de celular conectadas</span>
      {cels.length === 0 && <p className="hint">Nenhum celular ainda.</p>}
      <label className="check">
        <input type="checkbox" checked={autoFb} onChange={(e) => { setAutoFb(e.target.checked); post('/api/celcam/opts', { autoFallback: e.target.checked }).then(load); }} />
        se o celular que está NO AR perder a conexão, voltar sozinho pra câmera principal
      </label>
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
        <button className="ghost" disabled={busy} onClick={scanAtem}>🔍 PROCURAR ATEM</button>
        <button className="primary" disabled={busy} onClick={connectAtem}>CONECTAR</button>
      </div>
      {scan && scan.length > 1 && (
        <div className="row">{scan.map((a) => <button key={a} className="ghost" onClick={() => setIp(a)}>usar {a}</button>)}</div>
      )}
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

/**
 * Aviso no topo do painel (em qualquer aba): celular NO AR com conexão fraca/ruim,
 * ou que acabou de sair do ar sozinho porque caiu.
 */
export function CelAlert() {
  const [d, setD] = useState<CelList | null>(null);
  useEffect(() => {
    const tick = () => get<CelList>('/api/celcam').then((r) => r && setD(r));
    tick();
    const i = setInterval(tick, 1500);
    return () => clearInterval(i);
  }, []);
  if (!d) return null;
  const air = d.cams.find((c) => c.onAir && c.health && c.health.level !== 'ok');
  if (air) {
    const bad = air.health!.level !== 'weak';
    return (
      <div className={`cel-alert ${bad ? 'bad' : 'weak'}`}>
        <span>
          {bad ? '🔴' : '⚠'} <b>{air.name}</b> está no ar com conexão {bad ? 'RUIM' : 'fraca'}: {air.health!.why}
        </span>
        <button onClick={() => post(`/api/celcam/${air.id}/back`)}>TIRAR DO AR</button>
      </div>
    );
  }
  if (d.lastAuto)
    return (
      <div className="cel-alert auto">
        ⤺ <b>{d.lastAuto.name}</b> caiu ({d.lastAuto.why}) — voltei sozinho pra câmera principal.
      </div>
    );
  return null;
}
