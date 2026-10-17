import { spawn, type ChildProcess } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { ffmpeg } from './highlights.js';
import { lanIps } from './equipe.js';
import { divididaAtual } from './dividida.js';
import { dados } from './dados.js';
import { DRONE_SCENE, DRONE_SOURCE, obsBackLive, obsCutTo, obsIsOnAir, obsMediaPlaying, obsSetupDrone } from './obs.js';

/**
 * DRONE — o app do drone (ex.: DJI Fly → "Transmissão ao vivo RTMP") manda a imagem pro PC:
 *   rtmp://IP-do-PC:1935/live/drone   (o sistema fica ouvindo; ou puxa de um link colado: rtmp/rtsp/srt)
 * Um ffmpeg recebe e REPASSA sem recodificar, por UDP local, pra:
 *   - a cena "[CA] Drone" no OBS (fonte de mídia, sem buffer)       udp 19500
 *   - a gravação (quando GRAVAR está ligado) → galeria "Drone" do editor do cinegrafista   udp 19501
 * Pôr no ar / voltar = troca de cena no OBS (mesma lógica das câmeras de celular).
 */

const RTMP_PORT = 1935;
const UDP_OBS = 'udp://127.0.0.1:19500';
const UDP_REC = 'udp://127.0.0.1:19501';
/** 3ª cópia só pra contar os bytes (Mbps real que está chegando do drone) */
const METER_PORT = 19502;
/** gravações do drone = galeria "Drone" do editor do cinegrafista (dentro da pasta geral) */
const REC_DIR = () => dados('08 - Cinegrafistas', 'Drone');
const p2 = (n: number) => String(n).padStart(2, '0');

export function registerDrone(app: Express, deps: { airLock?: () => Promise<string | null> }) {
  let on = false; // usuário ligou a recepção
  let pull = ''; // link colado (puxar) — vazio = ficar ouvindo o app do drone
  let ing: ChildProcess | null = null;
  let lastData = 0;
  let since = 0;
  let lastError = '';
  let kbps = 0;
  let fps = 0;
  /** últimas travadas (imagem parou de andar mesmo com a conexão aberta) */
  let stalls: number[] = [];
  let lastFrameAt = 0;
  let rec: { p: ChildProcess; file: string; t0: number } | null = null;
  let lastRec = '';

  // medidor: conta os bytes que chegam na 3ª cópia (média de 2 s)
  let meterBytes = 0;
  try {
    const sock = dgram.createSocket('udp4');
    sock.on('message', (m) => { meterBytes += m.length; });
    sock.on('error', () => {});
    sock.bind(METER_PORT, '127.0.0.1');
    setInterval(() => { kbps = Math.round((meterBytes * 8) / 2 / 1000); meterBytes = 0; }, 2000);
  } catch { /* sem medidor */ }

  const pushUrl = () => `rtmp://${lanIps()[0] ?? 'IP-DO-PC'}:${RTMP_PORT}/live/drone`;

  function startIngest() {
    if (ing || !on) return;
    const exe = ffmpeg();
    if (!exe) { lastError = 'ffmpeg não encontrado'; return; }
    const input = pull
      ? ['-rw_timeout', '8000000', ...(pull.startsWith('rtsp') ? ['-rtsp_transport', 'tcp'] : []), '-i', pull]
      : ['-listen', '1', '-f', 'flv', '-i', `rtmp://0.0.0.0:${RTMP_PORT}/live/drone`];
    const args = [
      '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-stats_period', '1',
      '-fflags', 'nobuffer', ...input,
      '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy',
      '-f', 'tee', `[f=mpegts:onfail=ignore]${UDP_OBS}?pkt_size=1316|[f=mpegts:onfail=ignore]${UDP_REC}?pkt_size=1316|[f=mpegts:onfail=ignore]udp://127.0.0.1:${METER_PORT}?pkt_size=1316`,
    ];
    const p = spawn(exe, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    ing = p;
    let tail = '';
    let buf = '';
    let lastFrames = 0;
    let framesAt = Date.now();
    p.stdout?.on('data', (b) => {
      buf += String(b);
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        const fr = /^frame=(\d+)/.exec(line);
        if (fr) {
          const n = Number(fr[1]);
          const dt = Math.max(0.2, (Date.now() - framesAt) / 1000);
          fps = Math.round((n - lastFrames) / dt);
          if (n > lastFrames) {
            // ficou mais de 1,5 s sem quadro novo e voltou = travou
            if (lastFrameAt && Date.now() - lastFrameAt > 1500) stalls.push(Date.now());
            if (!lastData) since = Date.now();
            lastFrameAt = Date.now();
            lastData = Date.now();
            lastError = '';
          }
          lastFrames = n;
          framesAt = Date.now();
          continue;
        }
      }
    });
    p.stderr?.on('data', (b) => { tail = (tail + String(b)).slice(-400); });
    p.on('exit', () => {
      if (ing !== p) return;
      ing = null;
      lastData = 0;
      lastFrameAt = 0;
      fps = 0;
      kbps = 0;
      if (on) {
        const why = tail.trim().split('\n').pop() ?? '';
        if (/address already in use|bind/i.test(why)) lastError = `a porta ${RTMP_PORT} já está em uso por outro programa`;
        else if (why && pull) lastError = `não consegui abrir o link: ${why}`;
        // o drone parou de mandar (ou caiu): volta a ouvir sozinho
        setTimeout(startIngest, 1000);
      }
    });
  }
  function stopIngest() {
    const p = ing;
    ing = null;
    lastData = 0;
    kbps = 0;
    try { p?.kill(); } catch { /* */ }
  }

  function startRec() {
    if (rec) return { ok: true };
    const exe = ffmpeg();
    if (!exe) return { ok: false, error: 'ffmpeg não encontrado' };
    fs.mkdirSync(path.join(REC_DIR(), '.enviando'), { recursive: true });
    const d = new Date();
    const file = path.join(REC_DIR(), '.enviando', `drone-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.ts`);
    const p = spawn(exe, ['-hide_banner', '-loglevel', 'error', '-y', '-i', `${UDP_REC}?fifo_size=1000000&overrun_nonfatal=1`, '-map', '0', '-c', 'copy', '-f', 'mpegts', file], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    rec = { p, file, t0: Date.now() };
    p.on('exit', () => { if (rec?.p === p) rec = null; void finishRec(file); });
    return { ok: true };
  }
  async function stopRec() {
    const r = rec;
    if (!r) return { ok: true };
    rec = null;
    try { r.p.stdin?.write('q'); } catch { /* */ }
    setTimeout(() => { try { r.p.kill(); } catch { /* */ } }, 3000);
    return { ok: true };
  }
  /** .ts gravado → .mp4 normal na galeria "Drone" (aparece no editor do cinegrafista) */
  async function finishRec(ts: string) {
    if (!fs.existsSync(ts) || fs.statSync(ts).size < 50_000) { try { fs.rmSync(ts, { force: true }); } catch { /* */ } return; }
    const mp4 = path.join(REC_DIR(), path.basename(ts).replace(/\.ts$/, '.mp4'));
    const exe = ffmpeg();
    if (!exe) return;
    await new Promise((res) => {
      const p = spawn(exe, ['-hide_banner', '-loglevel', 'error', '-y', '-i', ts, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', mp4], { stdio: 'ignore', windowsHide: true });
      p.on('exit', res);
      p.on('error', res);
    });
    if (fs.existsSync(mp4) && fs.statSync(mp4).size > 10_000) {
      fs.rmSync(ts, { force: true });
      lastRec = path.basename(mp4);
      console.log('[drone] gravação salva:', mp4);
    }
  }

  /**
   * SAÚDE DA IMAGEM (igual às câmeras de celular): 'ok' verde, 'fraca' amarelo (dá pra pôr no ar, mas
   * avisa), 'sem' vermelho (NÃO deixa pôr no ar). Conta: quadros chegando agora, qps, bitrate, travadas
   * recentes e se o OBS está mesmo tocando a imagem.
   */
  async function health(): Promise<{ level: 'ok' | 'fraca' | 'sem'; why: string; obsPlaying: boolean | null }> {
    stalls = stalls.filter((t) => Date.now() - t < 30_000);
    const obsPlaying = await obsMediaPlaying(DRONE_SOURCE);
    if (!on) return { level: 'sem', why: 'recepção desligada', obsPlaying };
    if (!ing || !lastData || Date.now() - lastData > 2500) return { level: 'sem', why: pull ? 'o link não está mandando imagem' : 'a imagem do drone não está chegando — ligue a transmissão RTMP no app do drone', obsPlaying };
    if (lastFrameAt && Date.now() - lastFrameAt > 1500) return { level: 'sem', why: 'imagem TRAVADA (sem quadros novos)', obsPlaying };
    if (obsPlaying === false) return { level: 'sem', why: 'o OBS ainda não está mostrando a imagem do drone', obsPlaying };
    if (fps && fps < 18) return { level: 'fraca', why: `poucos quadros (${fps} qps) — sinal fraco do drone ou Wi-Fi`, obsPlaying };
    if (kbps && kbps < 1200) return { level: 'fraca', why: `qualidade baixa (${(kbps / 1000).toFixed(1)} Mbps)`, obsPlaying };
    if (stalls.length >= 2) return { level: 'fraca', why: `travou ${stalls.length}× nos últimos 30 s`, obsPlaying };
    return { level: 'ok', why: 'imagem boa', obsPlaying };
  }

  // SEGURANÇA: drone no ar e a imagem caiu/travou por 2 s → volta pra cena ao vivo sozinho
  let badSince = 0;
  setInterval(async () => {
    if (!on || !(await obsIsOnAir(DRONE_SCENE))) { badSince = 0; return; }
    const h = await health();
    if (h.level !== 'sem') { badSince = 0; return; }
    if (!badSince) badSince = Date.now();
    else if (Date.now() - badSince > 2000) {
      badSince = 0;
      lastError = `o drone saiu do ar sozinho: ${h.why}`;
      console.log('[drone]', lastError);
      await obsBackLive().catch(() => {});
    }
  }, 700);

  async function status() {
    const receiving = !!ing && Date.now() - lastData < 4000;
    const h = await health();
    return {
      split: divididaAtual.on(),
      health: h.level,
      healthWhy: h.why,
      fps: receiving ? fps : 0,
      ok: true,
      on,
      pull,
      pushUrl: pushUrl(),
      receiving,
      kbps: receiving ? kbps : 0,
      since: receiving ? since : 0,
      onAir: await obsIsOnAir(DRONE_SCENE),
      recording: !!rec,
      recSec: rec ? Math.round((Date.now() - rec.t0) / 1000) : 0,
      lastRec,
      error: lastError,
    };
  }

  app.get('/api/drone', async (_req, res) => res.json(await status()));
  /** LIGAR: começa a receber + cria/atualiza a cena no OBS (link colado = puxa dele; vazio = espera o app do drone) */
  app.post('/api/drone/ligar', async (req, res) => {
    const url = String(req.body?.url ?? '').trim();
    if (url && !/^(rtmps?|rtsp|srt|udp|http|https):\/\//i.test(url)) return res.json({ ok: false, error: 'link inválido (rtmp://, rtsp://, srt://…)' });
    // link que aponta pra este próprio PC = é o endereço pra colar NO DRONE, não pra puxar
    const self = url && lanIps().some((ip) => url.includes(ip)) && /\/live\/drone/.test(url);
    const newPull = self ? '' : url;
    if (newPull !== pull) { pull = newPull; stopIngest(); }
    on = true;
    lastError = '';
    startIngest();
    const r = await obsSetupDrone(UDP_OBS + '?fifo_size=100000&overrun_nonfatal=1');
    res.json({ ...(await status()), obs: r.ok ? (r.created ? 'cena "[CA] Drone" criada no OBS' : 'cena "[CA] Drone" pronta') : `OBS: ${r.error}` });
  });
  app.post('/api/drone/desligar', async (_req, res) => {
    on = false;
    await stopRec();
    stopIngest();
    res.json(await status());
  });
  app.post('/api/drone/ar', async (req, res) => {
    const want = req.body?.on ?? !(await obsIsOnAir(DRONE_SCENE));
    if (want) {
      const lock = await deps.airLock?.().catch(() => null);
      if (lock) return res.json({ ...(await status()), ok: false, error: lock });
      const h = await health();
      if (h.level === 'sem') return res.json({ ...(await status()), ok: false, error: `não dá pra pôr no ar: ${h.why}` });
      const r = await obsCutTo(DRONE_SCENE);
      return res.json({ ...(await status()), ok: r.ok, error: r.error ?? '' });
    }
    const r = divididaAtual.on() ? await divididaAtual.sair() : await obsBackLive();
    res.json({ ...(await status()), ok: r.ok, error: r.error ?? '' });
  });
  // (a tela dividida usa: só entra com imagem boa)
  /** MONTAR TUDO: a cena "[CA] Drone" pronta (a imagem chega quando ligar o drone na aba Drone) */
  async function setup(apply: boolean): Promise<string[]> {
    if (!apply) return [];
    const r = await obsSetupDrone(UDP_OBS + '?fifo_size=100000&overrun_nonfatal=1');
    return [r.ok ? (r.created ? 'cena "[CA] Drone" criada' : 'cena do drone conferida') : `⚠ drone: ${r.error}`];
  }
  const api = { health, setup };
  app.post('/api/drone/gravar', async (req, res) => {
    const want = req.body?.on ?? !rec;
    const r = want ? startRec() : await stopRec();
    res.json({ ...(await status()), ok: r.ok, error: (r as { error?: string }).error ?? '' });
  });
  return api;
}
