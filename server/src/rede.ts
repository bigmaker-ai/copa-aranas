import { spawn } from 'node:child_process';
import type { Express } from 'express';
import { obsRaw } from './obs.js';

/**
 * MONITOR DE REDE — quanto cada função está usando AGORA, pra saber o que desligar se travar.
 *  - transmissão do OBS (sobe pra internet): bytes enviados do GetStreamStatus + quadros perdidos
 *  - celulares-câmera e intercom (rede local / Wi-Fi): cada página manda o próprio consumo pra cá
 *    a cada 3 s (POST /api/rede/report), medido pelo WebRTC do próprio aparelho
 *  - PC inteiro: contadores da placa de rede (netstat -e) e o sinal do Wi-Fi (netsh wlan)
 *  - internet disponível: teste na hora (botão) baixando/subindo dados de speed.cloudflare.com
 */

type Kind = 'cam' | 'intercom' | 'view' | 'app';
interface Report { who: string; kind: Kind; name: string; tx: number; rx: number; at: number; detail?: string; ip?: string; device?: string; tab?: string; visible?: boolean }

const sh = (cmd: string, args: string[]) =>
  new Promise<string>((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '';
    p.stdout.on('data', (b) => (out += b.toString('latin1')));
    p.on('close', () => resolve(out));
    p.on('error', () => resolve(''));
  });

export function registerRede(app: Express) {
  const reports = new Map<string, Report>();

  /* ── PC: total da placa de rede + Wi-Fi ── */
  let pc = { rxKbps: 0, txKbps: 0 };
  let lastNet: { rx: number; tx: number; t: number } | null = null;
  let wifi: { ssid: string; signal: number; rssi: number; band: string; rxMbps: number; txMbps: number } | null = null;
  async function pollPc() {
    const t = Date.now();
    const m = /Bytes\s+(\d+)\s+(\d+)/.exec(await sh('netstat', ['-e']));
    if (m) {
      const rx = Number(m[1]), tx = Number(m[2]);
      if (lastNet) {
        const dt = (t - lastNet.t) / 1000;
        const d = (a: number, b: number) => (a >= b ? a - b : a + 2 ** 32 - b); // contador de 32 bits volta pro zero
        pc = { rxKbps: Math.round((d(rx, lastNet.rx) * 8) / 1000 / dt), txKbps: Math.round((d(tx, lastNet.tx) * 8) / 1000 / dt) };
      }
      lastNet = { rx, tx, t };
    }
  }
  async function pollWifi() {
    const o = await sh('netsh', ['wlan', 'show', 'interfaces']);
    const rates = [...o.matchAll(/\(Mbps\)\s*:\s*([\d.]+)/g)].map((x) => Number(x[1]));
    const sig = /:\s*(\d+)%/.exec(o);
    if (!sig) { wifi = null; return; }
    wifi = {
      ssid: /\n\s*SSID\s*:\s*(.+)/.exec(o)?.[1]?.trim() ?? '',
      signal: Number(sig[1]),
      rssi: Number(/Rssi\s*:\s*(-?\d+)/i.exec(o)?.[1] ?? 0),
      band: /([\d.]+ GHz)/.exec(o)?.[1] ?? '',
      rxMbps: rates[0] ?? 0,
      txMbps: rates[1] ?? 0,
    };
  }
  setInterval(() => void pollPc(), 3000);
  setInterval(() => void pollWifi(), 10_000);
  void pollPc();
  void pollWifi();

  /* ── transmissão do OBS ── */
  let stream = { active: false, kbps: 0, dropPct: 0, congestion: 0, reconnecting: false };
  let lastOut: { bytes: number; t: number; skipped: number; total: number } | null = null;
  setInterval(async () => {
    try {
      const obs = await obsRaw();
      const s = (await obs.call('GetStreamStatus')) as { outputActive: boolean; outputReconnecting: boolean; outputBytes: number; outputSkippedFrames: number; outputTotalFrames: number; outputCongestion: number };
      const t = Date.now();
      let kbps = 0, dropPct = 0;
      if (s.outputActive && lastOut && s.outputBytes >= lastOut.bytes) {
        kbps = Math.round(((s.outputBytes - lastOut.bytes) * 8) / 1000 / ((t - lastOut.t) / 1000));
        const frames = s.outputTotalFrames - lastOut.total;
        dropPct = frames > 0 ? Math.round(((s.outputSkippedFrames - lastOut.skipped) / frames) * 1000) / 10 : 0;
      }
      lastOut = { bytes: s.outputBytes, t, skipped: s.outputSkippedFrames, total: s.outputTotalFrames };
      stream = { active: s.outputActive, kbps, dropPct: Math.max(0, dropPct), congestion: Math.round((s.outputCongestion ?? 0) * 100), reconnecting: s.outputReconnecting };
    } catch {
      stream = { ...stream, active: false, kbps: 0 };
    }
  }, 2000);

  /* ── teste da internet (no botão) ── */
  let speed: { downMbps: number; upMbps: number; pingMs: number; at: number; error?: string } | null = null;
  let testing = false;
  async function speedTest() {
    if (testing) return speed;
    testing = true;
    try {
      const base = 'https://speed.cloudflare.com';
      // latência: 5 pedidos pequenos, o melhor
      let ping = Infinity;
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        await fetch(`${base}/__down?bytes=0`, { cache: 'no-store' });
        ping = Math.min(ping, performance.now() - t0);
      }
      // download: 25 MB
      let t0 = performance.now();
      const r = await fetch(`${base}/__down?bytes=25000000`, { cache: 'no-store' });
      const n = (await r.arrayBuffer()).byteLength;
      const down = (n * 8) / ((performance.now() - t0) / 1000) / 1e6;
      // upload: 8 MB (é isso que a transmissão usa)
      const body = new Uint8Array(8_000_000);
      t0 = performance.now();
      await fetch(`${base}/__up`, { method: 'POST', body, headers: { 'content-type': 'application/octet-stream' } });
      const up = (body.byteLength * 8) / ((performance.now() - t0) / 1000) / 1e6;
      speed = { downMbps: Math.round(down * 10) / 10, upMbps: Math.round(up * 10) / 10, pingMs: Math.round(ping), at: Date.now() };
    } catch (e) {
      speed = { downMbps: 0, upMbps: 0, pingMs: 0, at: Date.now(), error: `sem internet ou o teste falhou (${String((e as Error)?.message ?? e)})` };
    } finally {
      testing = false;
    }
    return speed;
  }

  /* ── rotas ── */
  /** nome de USUÁRIO do app por aparelho (IP) — a câmera do mesmo celular usa sem perguntar */
  const nomePorIp = new Map<string, string>();
  app.get('/api/rede/meu-nome', (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].replace(/^::ffff:/, '').trim();
    res.json({ ok: true, name: nomePorIp.get(ip) ?? '' });
  });
  app.post('/api/rede/report', (req, res) => {
    const b = req.body ?? {};
    const who = String(b.who ?? '').slice(0, 60);
    const kind = (['cam', 'intercom', 'view', 'app'] as const).find((k) => k === b.kind);
    if (!who || !kind) return res.json({ ok: false });
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].replace(/^::ffff:/, '').trim();
    if (kind === 'app' && b.name) nomePorIp.set(ip, String(b.name).slice(0, 40));
    reports.set(`${kind}:${who}`, { who, kind, name: String(b.name ?? who).slice(0, 40), tx: Math.max(0, Number(b.tx) || 0), rx: Math.max(0, Number(b.rx) || 0), at: Date.now(), detail: b.detail ? String(b.detail).slice(0, 80) : undefined,
      ip, device: b.device ? String(b.device).slice(0, 60) : undefined, tab: b.tab ? String(b.tab).slice(0, 20) : undefined, visible: b.visible !== false });
    res.json({ ok: true });
  });
  app.post('/api/rede/speedtest', async (_req, res) => res.json({ ok: true, speed: await speedTest() }));
  app.get('/api/rede', (_req, res) => {
    // app: o navegador do celular em segundo plano avisa devagar (até 1 min) — guarda por 2 min
    for (const [k, r] of reports) if (Date.now() - r.at > (r.kind === 'app' ? 120_000 : 12_000)) reports.delete(k);
    const list = [...reports.values()];
    const cams = list.filter((r) => r.kind === 'cam');
    const ic = list.filter((r) => r.kind === 'intercom');
    const sum = (xs: Report[], f: 'tx' | 'rx') => xs.reduce((a, r) => a + r[f], 0);
    res.json({
      ok: true,
      stream,
      cams: cams.map((r) => ({ name: r.name, kbps: r.tx, detail: r.detail })),
      intercom: ic.map((r) => ({ name: r.name, tx: r.tx, rx: r.rx })),
      /** quem está com o APP DA EQUIPE aberto: nome, aparelho, IP, aba, ativo agora ou em segundo plano */
      apps: list.filter((r) => r.kind === 'app').sort((a, z) => a.name.localeCompare(z.name, 'pt-BR')).map((r) => ({
        name: r.name, device: r.device ?? '', ip: r.ip ?? '', tab: r.tab ?? '', ativo: !!r.visible && Date.now() - r.at < 25_000, seg: Math.round((Date.now() - r.at) / 1000),
        cam: cams.find((c) => c.name === r.name)?.tx ?? 0, intercom: ic.some((c) => c.name === r.name),
      })),
      totals: {
        camsKbps: sum(cams, 'tx'),
        // cada fala vai uma vez pra cada pessoa: o que todos enviam = o que passa no Wi-Fi
        intercomKbps: sum(ic, 'tx'),
      },
      pc,
      wifi,
      speed,
      testing,
    });
  });
}
