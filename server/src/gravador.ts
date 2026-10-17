import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from './highlights.js';
import { getRecordDir } from './obs.js';
import { extractFragments, forget, groupIndex, groupSeconds, type Group } from './fmp4.js';

/**
 * GRAVADOR DE UMA CÂMERA (o jogo inteiro) — o ffmpeg grava um dispositivo de vídeo (a Câmera Virtual
 * do OBS = câmera LIMPA, sem placar; ou a placa de captura com o multiview da ATEM) em pedaços de
 * 1 min (MP4 fragmentado). Os pedaços de uma gravação viram UM vídeo só no Replay Studio (fmp4.ts:
 * abre na hora e pula pra qualquer ponto, mesmo gravando) e cada replay/lance é recortado dali —
 * sem passar pelo OBS e sem placar na imagem.
 */

export interface RecorderOpts {
  id: string; // pasta e prefixo ("limpa", "multiview")
  label: string; // "Câmera limpa"
  emoji: string;
  device: string; // nome do dispositivo de vídeo (DirectShow)
  crf: number;
  /** formato pedido ao dispositivo (padrão 1920x1080 a 30 qps; a Câmera Virtual do OBS só aceita o dela) */
  inputArgs?: string[];
  /** antes de abrir o dispositivo (ex.: ligar a Câmera Virtual do OBS) */
  beforeStart?: () => Promise<void>;
  /** diz por que não dá pra gravar agora (ex.: a Câmera Virtual mostra o programa com placar) */
  warn?: () => string;
  /**
   * RECEBE DO OBS em vez de abrir um dispositivo: o plugin Source Record transmite a cena (só a
   * câmera) pra este endereço RTMP local e o ffmpeg só COPIA (sem recodificar) pros pedaços.
   * afterSpawn = liga a transmissão no OBS (depois que o ffmpeg já está ouvindo); onStop = desliga;
   * snap = foto do "agora" (pelo OBS, sem decodificar o vídeo aqui).
   */
  listen?: {
    url: string;
    afterSpawn: (forcar?: boolean) => Promise<void>;
    onStop: () => Promise<void>;
    snap?: (file: string) => Promise<void>;
  };
}

interface Session { dir: string; stamp: string; wall0: number }

const SEG_SEC = 60;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createRecorder(o: RecorderOpts) {
  let device = o.device;
  let root = '';
  let rootAt = 0;
  let rootReal = false; // veio do OBS (não a pasta reserva)
  /**
   * pasta da gravação: a do OBS (muda a cada jogo — subpasta do jogo do dia). Confere de novo a cada
   * 30 s; com o OBS fechado usa uma reserva, mas troca pra pasta certa assim que o OBS aparece.
   */
  async function dir(): Promise<string> {
    if (!root || Date.now() - rootAt > 30_000 || !rootReal) {
      const r = await getRecordDir();
      if (r) { root = path.join(r, o.id); rootReal = true; } else if (!root) root = path.join(path.resolve(process.cwd(), 'gravacoes'), o.id);
      rootAt = Date.now();
    }
    fs.mkdirSync(path.join(root, 'trechos'), { recursive: true });
    return root;
  }
  const snapFile = () => path.join(root || path.resolve(process.cwd(), 'gravacoes', o.id), 'agora.jpg');

  // gravação velha (mais de 2 dias) sai sozinha
  setTimeout(async () => {
    try {
      const d = await dir();
      for (const name of fs.readdirSync(d)) {
        const full = path.join(d, name);
        const st = fs.statSync(full);
        if (Date.now() - st.mtimeMs < 48 * 3600_000) continue;
        if (st.isDirectory() && name !== 'trechos') fs.rmSync(full, { recursive: true, force: true });
        else if (st.isFile() && name.endsWith('.mp4')) fs.rmSync(full, { force: true });
      }
      const tr = path.join(d, 'trechos');
      for (const f of fs.readdirSync(tr)) {
        const full = path.join(tr, f);
        if (Date.now() - fs.statSync(full).mtimeMs > 48 * 3600_000) fs.rmSync(full, { force: true });
      }
    } catch {
      /* ignora */
    }
  }, 7000);

  let proc: ChildProcess | null = null;
  /** última vez que chegou imagem (o tempo gravado andou) — no modo OBS, sem isso não está gravando de verdade */
  let lastData = 0;
  let cur: Session | null = null;
  let since = 0;
  let lastError = '';
  let stderrTail = '';
  let stopping = false;

  const partsOf = (s: Session) => {
    try {
      return fs.readdirSync(s.dir).filter((f) => /^p-\d+\.mp4$/.test(f)).sort().map((f) => path.join(s.dir, f));
    } catch {
      return [];
    }
  };
  /** gravações (sessões) no disco, mais nova por último */
  async function sessions(): Promise<Session[]> {
    const d = await dir();
    const out: Session[] = [];
    for (const name of fs.readdirSync(d).sort()) {
      const sd = path.join(d, name);
      if (!/^\d{8}-\d{6}$/.test(name) || !fs.statSync(sd).isDirectory()) continue;
      let wall0 = 0;
      try { wall0 = JSON.parse(fs.readFileSync(path.join(sd, 'sessao.json'), 'utf8')).wall0 || 0; } catch { /* sem relógio */ }
      if (!wall0) {
        const m = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)$/.exec(name)!;
        wall0 = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
      }
      out.push(cur && cur.dir === sd ? cur : { dir: sd, stamp: name, wall0 });
    }
    // gravação em andamento numa pasta de antes (trocou o jogo no meio): continua valendo
    if (cur && !out.includes(cur)) out.push(cur);
    return out;
  }

  async function start(): Promise<{ ok: boolean; error?: string }> {
    if (proc) return { ok: true };
    const exe = ffmpeg();
    if (!exe) return { ok: false, error: 'ffmpeg não encontrado' };
    const w = o.warn?.();
    if (w) { lastError = w; return { ok: false, error: w }; }
    try { await o.beforeStart?.(); } catch (e) { lastError = String((e as Error)?.message ?? e); return { ok: false, error: lastError }; }
    const d = await dir();
    const now = new Date();
    const p2 = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
    const sd = path.join(d, stamp);
    fs.mkdirSync(sd, { recursive: true });
    const sess: Session = { dir: sd, stamp, wall0: Date.now() + 1500 };
    cur = sess;
    lastError = '';
    stderrTail = '';
    // pedaços de 1 min em MP4 fragmentado (fragmento = 1 s, cada um começa com quadro-chave):
    // dá pra recortar o lance 2–3 s depois de acontecer. 2ª saída: foto a cada 2 s pro painel.
    const L = o.listen;
    const args = L ? [
      '-hide_banner', '-loglevel', 'error', '-y', '-progress', 'pipe:1', '-stats_period', '0.5',
      '-listen', '1', '-f', 'flv', '-i', L.url,
      '-map', '0:v', '-c:v', 'copy',
      '-f', 'segment', '-segment_time', String(SEG_SEC), '-reset_timestamps', '1',
      '-segment_format', 'mp4', '-segment_format_options', 'movflags=+frag_keyframe+empty_moov+default_base_moof',
      path.join(sd, 'p-%04d.mp4'),
    ] : [
      '-hide_banner', '-loglevel', 'error', '-y', '-progress', 'pipe:1', '-stats_period', '0.5',
      '-f', 'dshow', '-rtbufsize', '300M', ...(o.inputArgs ?? ['-video_size', '1920x1080', '-framerate', '30']), '-i', `video=${device}`,
      '-map', '0:v', '-r', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', String(o.crf), '-threads', '2',
      '-x264-params', 'keyint=30:min-keyint=30:scenecut=0', '-pix_fmt', 'yuv420p',
      '-f', 'segment', '-segment_time', String(SEG_SEC), '-reset_timestamps', '1',
      '-segment_format', 'mp4', '-segment_format_options', 'movflags=+frag_keyframe+empty_moov+default_base_moof',
      path.join(sd, 'p-%04d.mp4'),
      '-map', '0:v', '-vf', 'fps=0.5,scale=640:-2,format=yuvj420p', '-q:v', '6', '-update', '1', '-f', 'image2', snapFile(),
    ];
    const p = spawn(exe, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    proc = p;
    since = Date.now();
    // relógio: hora real em que o 1º quadro foi gravado = chegada da linha de progresso − tempo gravado
    let best = Infinity;
    let saved = 0;
    let lastUs = 0;
    lastData = 0;
    let buf = '';
    p.stdout?.on('data', (b) => {
      buf += String(b);
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        const m = /^out_time_us=(\d+)/.exec(line);
        if (!m) continue;
        const us = Number(m[1]);
        if (us <= 0) continue;
        if (us > lastUs) { lastUs = us; lastData = Date.now(); }
        const w0 = Date.now() - us / 1000;
        if (w0 < best) {
          best = w0;
          sess.wall0 = Math.round(w0);
          if (Date.now() - saved > 5000) {
            saved = Date.now();
            try { fs.writeFileSync(path.join(sd, 'sessao.json'), JSON.stringify({ wall0: sess.wall0, device })); } catch { /* */ }
          }
        }
      }
    });
    p.stderr?.on('data', (b) => { stderrTail = (stderrTail + String(b)).slice(-600); });
    p.on('exit', (code) => {
      if (proc !== p) return;
      proc = null;
      try { fs.writeFileSync(path.join(sd, 'sessao.json'), JSON.stringify({ wall0: sess.wall0, device })); } catch { /* */ }
      if (L) void L.onStop().catch(() => {});
      if (code && !stopping) {
        lastError = /Could not find|I\/O error|Could not run graph|Could not enumerate/i.test(stderrTail)
          ? `não consegui abrir "${device}" — ${o.id === 'limpa' ? 'a Câmera Virtual do OBS está ligada?' : 'a placa está no USB? (ou outro programa está usando ela)'}`
          : L ? `a imagem do OBS parou de chegar (${o.label}) — tentando de novo`
          : `a gravação (${o.label}) parou: ${stderrTail.trim().split('\n').pop() ?? code}`;
        console.log(`[gravador:${o.id}]`, lastError);
      }
      stopping = false;
    });
    if (L) {
      // o ffmpeg já está ouvindo: liga a transmissão da cena no OBS + foto do "agora" a cada 2 s
      await sleep(600);
      // cada tentativa tem limite de 15 s, e o vigia começa NA HORA: antes ele esperava a 1ª tentativa
      // terminar — com o OBS ainda abrindo ela ficava pendurada e o vigia nunca começava (câmera limpa parada)
      const kick = async (forcar = false) => {
        try {
          await Promise.race([L.afterSpawn(forcar), sleep(15_000).then(() => { throw new Error('o OBS não respondeu'); })]);
        } catch (e) { lastError = `o OBS não começou a mandar a imagem: ${String((e as Error)?.message ?? e)}`; }
      };
      void kick();
      // VIGIA: o plugin do OBS desiste se tentou mandar antes do gravador estar ouvindo (ex.: OBS abriu
      // antes do sistema) ou se a conexão caiu. Sem imagem por 12 s → religa o envio no OBS sozinho.
      const spawnAt = Date.now();
      let kickAt = Date.now();
      const watch = setInterval(() => {
        if (proc !== p) return clearInterval(watch);
        const receiving = lastData > 0 && Date.now() - lastData < 10_000;
        if (receiving) { if (lastError.startsWith('esperando a imagem')) lastError = ''; void L.snap?.(snapFile()).catch(() => {}); return; }
        // o OBS reconecta sozinho em alguns segundos; só depois de 90 s sem nada (o plugin desistiu) é que religa à força
        if (Date.now() - Math.max(lastData, spawnAt) > 90_000 && Date.now() - kickAt > 120_000) {
          kickAt = Date.now();
          lastError = 'esperando a imagem do OBS — religando o envio';
          console.log(`[gravador:${o.id}] sem imagem do OBS há 90 s: religando o envio`);
          try { fs.mkdirSync(path.resolve(process.cwd(), 'logs'), { recursive: true }); fs.appendFileSync(path.resolve(process.cwd(), 'logs', 'gravador.log'), `${new Date().toLocaleString('pt-BR')} [${o.id}] sem imagem há 90 s: religando o envio no OBS\n`); } catch { /* */ }
          void kick(true).then(() => { lastError = `religuei o envio no OBS às ${new Date().toLocaleTimeString('pt-BR')} — esperando a imagem`; });
        } else if (Date.now() - Math.max(lastData, spawnAt) > 12_000 && Date.now() - kickAt > 30_000 && !lastError.startsWith('religuei')) lastError = 'esperando a imagem do OBS (ele reconecta sozinho)';
      }, 2000);
    }
    console.log(`[gravador:${o.id}] gravando ${o.label} (${L ? 'pelo OBS' : device})`);
    return { ok: true };
  }

  async function stop() {
    if (!proc) return { ok: true };
    stopping = true;
    const p = proc;
    try { p.stdin?.write('q'); } catch { /* */ }
    await new Promise((r) => { const t = setTimeout(() => { try { p.kill(); } catch { /* */ } r(0); }, 5000); p.once('exit', () => { clearTimeout(t); r(0); }); });
    return { ok: true };
  }

  function run(args: string[]): Promise<boolean> {
    return new Promise((resolve) => {
      const exe = ffmpeg();
      if (!exe) return resolve(false);
      const p = spawn(exe, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'ignore', windowsHide: true });
      p.on('exit', (c) => resolve(c === 0));
      p.on('error', () => resolve(false));
    });
  }

  /**
   * Recorta [from, to] (hora real, ms) → MP4 normal em trechos/. Espera o trecho estar gravado
   * (até 8 s). Devolve o caminho ou null (não estava gravando nessa hora).
   */
  async function cut(from: number, to: number, name: string): Promise<string | null> {
    const list = await sessions();
    const s = [...list].reverse().find((x) => x.wall0 <= from + 2000) ?? (cur && cur.wall0 <= to ? cur : null);
    if (!s) return null;
    const t0 = Math.max(0, (from - s.wall0) / 1000);
    const t1 = (to - s.wall0) / 1000;
    let g: Group | null = null;
    for (let i = 0; i < 40; i++) {
      g = groupIndex(partsOf(s));
      if (g && groupSeconds(g) >= t1) break;
      if (!proc || s !== cur) break; // gravação acabou: usa o que tem
      await sleep(200);
    }
    if (!g || groupSeconds(g) < t0 + 1) return null;
    const d = await dir();
    const tmp = path.join(d, 'trechos', `_${Date.now()}.mp4`);
    const out = path.join(d, 'trechos', `${o.id}-${new Date(from).toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${name.replace(/[^\w-]+/g, '_').slice(0, 24)}.mp4`);
    const ex = extractFragments(g, t0, t1, tmp);
    if (!ex) return null;
    // fragmentos → MP4 normal começando do zero (abre/pula rápido em qualquer player)
    const ok = await run(['-i', tmp, '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', out]);
    try { fs.rmSync(tmp, { force: true }); } catch { /* */ }
    return ok && fs.existsSync(out) ? out : null;
  }

  /** gravações completas pro Replay Studio: uma entrada por sessão (vídeo virtual) */
  async function groups(): Promise<Array<{ key: string; label: string; files: string[]; frags: number; seconds: number; startedAt: number; growing: boolean }>> {
    const out = [];
    for (const s of await sessions()) {
      const files = partsOf(s);
      const g = groupIndex(files);
      if (!g) continue;
      const secs = groupSeconds(g);
      const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const growing = s === cur && !!proc;
      out.push({
        key: `${o.id}~${s.stamp}`,
        label: `${o.emoji} ${o.label} · ${hhmm(s.wall0)}–${growing ? 'agora' : hhmm(s.wall0 + secs * 1000)} (jogo inteiro${growing ? ', gravando' : ''})`,
        files,
        frags: g.frags.length,
        seconds: secs,
        startedAt: s.wall0,
        growing,
      });
    }
    return out;
  }
  async function filesOf(stamp: string): Promise<string[] | null> {
    const s = (await sessions()).find((x) => x.stamp === stamp);
    return s ? partsOf(s) : null;
  }

  function status() {
    let snapAt = 0;
    try { snapAt = fs.statSync(snapFile()).mtimeMs; } catch { /* sem foto */ }
    return {
      id: o.id,
      label: o.label,
      device,
      // no modo OBS só conta como gravando quando a imagem está chegando
      recording: !!proc && (!o.listen || Date.now() - lastData < 10_000),
      sec: proc ? Math.round((Date.now() - since) / 1000) : 0,
      snapAt: proc ? snapAt : 0,
      lastError: lastError || (proc ? '' : o.warn?.() ?? ''),
    };
  }

  return {
    id: o.id,
    label: o.label,
    emoji: o.emoji,
    start,
    stop,
    cut,
    groups,
    filesOf,
    status,
    snapFile,
    recording: () => !!proc,
    setDevice: (d: string) => { device = d; },
    forgetFile: forget,
  };
}

export type Recorder = ReturnType<typeof createRecorder>;
