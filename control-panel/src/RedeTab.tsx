import { useCallback, useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/**
 * ABA REDE — quanto cada função usa agora (pra saber o que desligar se travar):
 * transmissão do OBS (internet), câmeras de celular e intercom (Wi-Fi), o PC inteiro e o sinal do
 * Wi-Fi; + o teste da internet disponível.
 */

interface Data {
  ok: boolean;
  stream: { active: boolean; kbps: number; dropPct: number; congestion: number; reconnecting: boolean };
  cams: Array<{ name: string; kbps: number; detail?: string }>;
  intercom: Array<{ name: string; tx: number; rx: number }>;
  apps?: Array<{ name: string; device: string; ip: string; tab: string; ativo: boolean; seg: number; cam: number; intercom: boolean }>;
  totals: { camsKbps: number; intercomKbps: number };
  pc: { rxKbps: number; txKbps: number };
  wifi: { ssid: string; signal: number; rssi: number; band: string; rxMbps: number; txMbps: number } | null;
  speed: { downMbps: number; upMbps: number; pingMs: number; at: number; error?: string } | null;
  testing: boolean;
}

const TAB_NOME: Record<string, string> = { rep: 'Replay', sc: 'Placar', tl: 'Telas', mu: 'Música', esc: 'Escalação', sub: 'Substituição', cq: 'Craque', dr: 'Drone', pt: 'Patrocínio', tb: 'Tabela', eq: 'Câmera', cel: 'Câmera do celular' };
const mb = (kbps: number) => (kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${kbps} kbps`);
const color = (lvl: 'ok' | 'warn' | 'bad') => (lvl === 'ok' ? '#33e02a' : lvl === 'warn' ? '#ffb020' : '#ff3b30');

function Bar({ value, max, lvl = 'ok' }: { value: number; max: number; lvl?: 'ok' | 'warn' | 'bad' }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div style={{ height: 10, background: '#1b2a22', borderRadius: 6, overflow: 'hidden', margin: '6px 0' }}>
      <div style={{ height: '100%', width: `${pct}%`, background: color(lvl), transition: 'width .4s' }} />
    </div>
  );
}

interface Disk { dir: string; freeGB: number; totalGB: number; level: 'ok' | 'warn' | 'crit' }

export function RedeTab() {
  const [d, setD] = useState<Data | null>(null);
  const [disk, setDisk] = useState<{ disk: Disk | null; stoppedForSpace: boolean } | null>(null);
  const load = useCallback(async () => {
    try {
      setD((await (await fetch(`${httpBase()}/api/rede`)).json()) as Data);
      setDisk(await (await fetch(`${httpBase()}/api/disco`)).json());
    } catch {
      /* servidor fora */
    }
  }, []);
  useEffect(() => {
    load();
    const i = setInterval(load, 2000);
    return () => clearInterval(i);
  }, [load]);
  if (!d) return <div className="grid"><section className="card"><h2>📶 Rede</h2><p className="hint">carregando…</p></section></div>;

  const up = d.speed && !d.speed.error ? d.speed.upMbps * 1000 : 0;
  const streamPct = up ? Math.round((d.stream.kbps / up) * 100) : 0;
  const streamLvl: 'ok' | 'warn' | 'bad' = !d.stream.active ? 'ok' : d.stream.dropPct > 2 || d.stream.reconnecting || streamPct > 85 ? 'bad' : d.stream.dropPct > 0.3 || streamPct > 65 ? 'warn' : 'ok';
  const wifiLvl: 'ok' | 'warn' | 'bad' = !d.wifi ? 'ok' : d.wifi.signal < 45 ? 'bad' : d.wifi.signal < 65 ? 'warn' : 'ok';
  const others = Math.max(0, d.pc.rxKbps - d.totals.camsKbps);
  const ago = d.speed ? Math.round((Date.now() - d.speed.at) / 60000) : 0;

  // o que dá pra fazer agora, do mais importante pro menos
  const tips: Array<{ lvl: 'warn' | 'bad'; t: string }> = [];
  if (d.stream.reconnecting) tips.push({ lvl: 'bad', t: 'A transmissão caiu e o OBS está reconectando — veja a internet do PC.' });
  if (d.stream.active && d.stream.dropPct > 0.3) tips.push({ lvl: d.stream.dropPct > 2 ? 'bad' : 'warn', t: `O OBS está perdendo ${d.stream.dropPct}% dos quadros na transmissão: a internet não está dando conta — baixe a taxa de bits da transmissão no OBS (ex.: 4500 → 3000 kbps).` });
  if (streamPct > 65) tips.push({ lvl: streamPct > 85 ? 'bad' : 'warn', t: `A transmissão usa ${streamPct}% da internet medida (${d.speed!.upMbps} Mbps de subida). O ideal é até 60–70%.` });
  if (d.wifi && d.wifi.signal < 65) tips.push({ lvl: wifiLvl === 'bad' ? 'bad' : 'warn', t: `Sinal do Wi-Fi do PC em ${d.wifi.signal}%: aproxime o PC do roteador ou use cabo de rede.` });
  for (const c of d.cams) if (c.detail && /bandwidth|cpu/.test(c.detail)) tips.push({ lvl: 'warn', t: `📱 ${c.name}: o celular está segurando a qualidade (${/cpu/.test(c.detail) ? 'celular no limite' : 'Wi-Fi fraco'}) — mude ele pra 720p ou aproxime do roteador.` });
  if (d.totals.camsKbps > 15000) tips.push({ lvl: 'warn', t: `As câmeras de celular somam ${mb(d.totals.camsKbps)} no Wi-Fi — se algo travar, deixe as que não estão no ar em 720p.` });

  return (
    <div className="grid">
      <section className="card">
        <h2>🌐 Internet disponível</h2>
        {d.speed && !d.speed.error ? (
          <>
            <div style={{ fontSize: 30, fontWeight: 900 }}>⬆ {d.speed.upMbps} Mbps <span style={{ fontSize: 16, color: '#8fae9b' }}>subida (é o que a transmissão usa)</span></div>
            <div className="hint" style={{ margin: 0 }}>⬇ {d.speed.downMbps} Mbps descida · ping {d.speed.pingMs} ms · medido há {ago} min</div>
          </>
        ) : (
          <p className="hint" style={{ marginTop: 0 }}>{d.speed?.error ?? 'Ainda não medido.'}</p>
        )}
        <div className="row" style={{ alignItems: 'center', gap: 10 }}>
          <button className="primary" disabled={d.testing} onClick={async () => { setD({ ...d, testing: true }); await fetch(`${httpBase()}/api/rede/speedtest`, { method: 'POST' }).catch(() => {}); load(); }}>
            {d.testing ? '⏳ medindo… (uns 10 s)' : '📏 MEDIR A INTERNET AGORA'}
          </button>
          <span className="hint" style={{ margin: 0 }}>usa uns 30 MB e alguns segundos de banda — meça antes da transmissão ou no intervalo.</span>
        </div>
      </section>

      <section className="card">
        <h2>📡 Transmissão do OBS (internet)</h2>
        {d.stream.active ? (
          <>
            <div style={{ fontSize: 28, fontWeight: 900, color: color(streamLvl) }}>{mb(d.stream.kbps)}</div>
            {up > 0 && <><Bar value={d.stream.kbps} max={up} lvl={streamLvl} /><div className="hint" style={{ margin: 0 }}>{streamPct}% da subida medida</div></>}
            <div className="hint">quadros perdidos agora: <b>{d.stream.dropPct}%</b>{d.stream.reconnecting ? ' · 🔴 reconectando' : ''}</div>
          </>
        ) : (
          <p className="hint" style={{ marginTop: 0 }}>A transmissão não está no ar.</p>
        )}
      </section>

      <section className="card">
        <h2>📶 Wi-Fi do PC</h2>
        {d.wifi ? (
          <>
            <div style={{ fontSize: 22, fontWeight: 800 }}>{d.wifi.ssid} <span className="hint">{d.wifi.band}</span></div>
            <Bar value={d.wifi.signal} max={100} lvl={wifiLvl} />
            <div className="hint" style={{ margin: 0 }}>sinal {d.wifi.signal}% ({d.wifi.rssi} dBm) · velocidade da conexão com o roteador: {d.wifi.rxMbps}/{d.wifi.txMbps} Mbps</div>
          </>
        ) : (
          <p className="hint" style={{ marginTop: 0 }}>PC no cabo de rede (ou Wi-Fi desligado).</p>
        )}
        <div className="hint">o PC agora: ⬆ {mb(d.pc.txKbps)} · ⬇ {mb(d.pc.rxKbps)}</div>
      </section>

      {disk?.disk && (
        <section className="card">
          <h2>💽 Espaço pra gravar</h2>
          <div style={{ fontSize: 26, fontWeight: 900, color: color(disk.disk.level === 'crit' ? 'bad' : disk.disk.level) }}>{disk.disk.freeGB} GB livres</div>
          <Bar value={disk.disk.totalGB - disk.disk.freeGB} max={disk.disk.totalGB} lvl={disk.disk.level === 'crit' ? 'bad' : disk.disk.level} />
          <div className="hint" style={{ margin: 0 }}>
            de {disk.disk.totalGB} GB · um jogo de 2 h grava uns 20–30 GB (≈ {Math.max(0, Math.floor(disk.disk.freeGB / 25))} jogo(s) de folga)
            {disk.stoppedForSpace && <><br /><b style={{ color: '#ff9b8f' }}>As gravações extras foram paradas pra não encher o disco — libere espaço.</b></>}
          </div>
          <div className="hint" style={{ wordBreak: 'break-all' }}>{disk.disk.dir}</div>
        </section>
      )}

      <section className="card" style={{ gridColumn: '1 / -1' }}>
        <h2>🔎 Quem está usando a rede agora</h2>
        {tips.length > 0 && (
          <div style={{ marginBottom: 10 }}>
            {tips.map((x, i) => (
              <div key={i} style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 6, background: x.lvl === 'bad' ? '#3a0d0b' : '#3a2c08', border: `1px solid ${color(x.lvl)}`, color: x.lvl === 'bad' ? '#ffb3ad' : '#ffe2a0' }}>{x.lvl === 'bad' ? '🔴' : '⚠'} {x.t}</div>
            ))}
          </div>
        )}
        {tips.length === 0 && <p className="hint" style={{ marginTop: 0, color: '#8dff86' }}>✔ nada apertando agora.</p>}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
          <thead><tr style={{ color: '#8fae9b', textAlign: 'left' }}><th>função</th><th>usando agora</th><th>por onde</th><th>se travar</th></tr></thead>
          <tbody>
            <tr style={{ borderTop: '1px solid #1f2d26' }}>
              <td>📡 Transmissão ao vivo (OBS)</td><td><b>{d.stream.active ? mb(d.stream.kbps) : '—'}</b></td><td>internet (subida)</td>
              <td className="hint">é a live: não desligue — baixe a taxa de bits no OBS</td>
            </tr>
            {d.cams.length === 0 && (
              <tr style={{ borderTop: '1px solid #1f2d26' }}><td>📱 Câmeras de celular</td><td>—</td><td>Wi-Fi</td><td className="hint">nenhuma mandando imagem agora</td></tr>
            )}
            {d.cams.map((c) => (
              <tr key={c.name} style={{ borderTop: '1px solid #1f2d26' }}>
                <td>📱 Câmera — {c.name}</td><td><b>{mb(c.kbps)}</b> <span className="hint">{c.detail}</span></td><td>Wi-Fi (só a rede local)</td>
                <td className="hint">mude pra 720p no celular (≈3,5 Mbps) ou encerre a câmera</td>
              </tr>
            ))}
            <tr style={{ borderTop: '1px solid #1f2d26' }}>
              <td>🎧 Intercom {d.intercom.length ? `(${d.intercom.length} ${d.intercom.length === 1 ? 'pessoa' : 'pessoas'})` : ''}</td>
              <td><b>{d.intercom.length ? mb(d.totals.intercomKbps) : '—'}</b> {d.intercom.length > 0 && <span className="hint">{d.intercom.map((p) => `${p.name} ⬆${mb(p.tx)}`).join(' · ')}</span>}</td>
              <td>Wi-Fi (só a rede local)</td>
              <td className="hint">é leve (~30–60 kbps por pessoa falando) — dificilmente é ele</td>
            </tr>
            <tr style={{ borderTop: '1px solid #1f2d26' }}>
              <td>💻 Outras coisas no PC</td><td><b>{mb(others)}</b> <span className="hint">recebendo</span></td><td>—</td>
              <td className="hint">downloads, atualizações do Windows, nuvem (Drive/OneDrive): pause durante o jogo</td>
            </tr>
          </tbody>
        </table>
        <span className="field">📱 celulares com o app da equipe ({d.apps?.length ?? 0})</span>
        {!d.apps?.length ? <p className="hint">ninguém com o app aberto agora</p> : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15, marginBottom: 10 }}>
            <thead><tr style={{ color: '#8fae9b', textAlign: 'left' }}><th>pessoa</th><th>celular</th><th>IP</th><th>aba</th><th>agora</th></tr></thead>
            <tbody>
              {d.apps.map((a) => (
                <tr key={a.name + a.ip} style={{ borderTop: '1px solid #1f2d26' }}>
                  <td><b>{a.name}</b></td>
                  <td className="hint">{a.device || '—'}</td>
                  <td className="hint">{a.ip}</td>
                  <td className="hint">{TAB_NOME[a.tab] ?? a.tab}</td>
                  <td>{a.ativo ? <span style={{ color: '#33e02a' }}>● ativo</span> : <span className="hint">em segundo plano · {a.seg}s</span>}
                    {a.cam > 0 && <> · 📱 câmera {mb(a.cam)}</>}{a.intercom && <> · 🎧 intercom</>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="hint">Câmeras de celular e intercom passam só pelo Wi-Fi do roteador (não gastam internet). Só a transmissão sobe pra internet.
          O Larix (celular sem fio pelo app) não aparece aqui — o consumo dele aparece no próprio app.</p>
      </section>
    </div>
  );
}
