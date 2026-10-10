import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { OverlayState } from '@aranas/shared';
import { ffmpeg } from './highlights.js';
import { getRecordDir } from './obs.js';

/**
 * MULTIVIEW (backup de lance polêmico) — a ATEM Mini Pro (sem ISO) não grava cada câmera, mas a
 * saída HDMI dela mostra o MULTIVIEW (todas as câmeras juntas). Uma placa de captura (Cam Link)
 * traz isso pro PC e o ffmpeg grava direto, sem passar pelo OBS:
 *  - gravação completa em partes (aparece no Replay Studio: "🔲 Multiview · 14:05–14:10")
 *  - em cada lance (marcar lance / gravar replay / gol) corta o trecho → take "🔲 Multiview — 23' …"
 *  - liga sozinha quando a bola rola, para no fim de jogo (edge, igual a gravação do jogo)
 * Qualidade baixa (cada câmera é um quadradinho do mosaico), mas dá pra ver o lance de outro ângulo.
 */

const CFG_FILE = path.resolve(process.cwd(), 'multiview.json');
interface Cfg { auto: boolean; device: string; partMin: number }
interface Part { file: string; startAt: number }

/** nome da parte: mv-AAAAMMDD-HHMMSS.mp4 (hora local em que começou) */
function startOf(file: string): number {
  const m = /mv-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/.exec(path.basename(file));
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0;
}

export function registerMultiview(
  app: Express,
  deps: {
    get: () => OverlayState;
    addTake: (file: string, label: string) => void;
    /** confere/coloca a saída HDMI da ATEM no multiview */
    hdmiMultiview: () => Promise<{ ok: boolean; changed?: boolean; error?: string }>;
  },
) {
  let cfg: Cfg = { auto: true, device: 'Cam Link 4K', partMin: 5 };
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) };
  } catch {
    /* padrão */
  }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));

  let root = '';
  async function dir(): Promise<string> {
    if (!root) root = path.join((await getRecordDir()) || path.resolve(process.cwd(), 'gravacoes'), 'multiview');
    fs.mkdirSync(path.join(root, 'trechos'), { recursive: true });
    return root;
  }
  const snapFile = () => path.join(root || path.resolve(process.cwd(), 'gravacoes', 'multiview'), 'agora.jpg');

  // gravação velha (mais de 2 dias) sai sozinha
  setTimeout(async () => {
    try {
      const d = await dir();
      for (const sub of [d, path.join(d, 'trechos')])
        for (const f of fs.readdirSync(sub)) {
          const full = path.join(sub, f);
          if (fs.statSync(full).isFile() && f.endsWith('.mp4') && Date.now() - fs.statSync(full).mtimeMs > 48 * 3600_000) fs.rmSync(full, { force: true });
        }
    } catch {
      /* ignora */
    }
  }, 6000);

  let proc: ChildProcess | null = null;
  let since = 0;
  let lastError = '';
  let stderrTail = '';

  function parts(): Part[] {
    if (!root) return [];
    try {
      return fs
        .readdirSync(root)
        .filter((f) => /^mv-.*\.mp4$/.test(f))
        .map((f) => ({ file: path.join(root, f), startAt: startOf(f) }))
        .filter((p) => p.startAt)
        .sort((a, b) => a.startAt - b.startAt);
    } catch {
      return [];
    }
  }

  async function start(): Promise<{ ok: boolean; error?: string }> {
    if (proc) return { ok: true };
    const exe = ffmpeg();
    if (!exe) return { ok: false, error: 'ffmpeg não encontrado' };
    const d = await dir();
    deps.hdmiMultiview().catch(() => {});
    lastError = '';
    stderrTail = '';
    // MP4 fragmentado: dá pra cortar e assistir a parte enquanto ela ainda está sendo gravada.
    // GOP de 1 s pra cortar perto do momento certo; 2ª saída = foto a cada 2 s pro painel conferir o sinal.
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'dshow', '-rtbufsize', '300M', '-video_size', '1920x1080', '-framerate', '30', '-i', `video=${cfg.device}`,
      // x264 leve no processador (~1 núcleo): o NVENC deste ffmpeg pede driver NVIDIA mais novo
      '-map', '0:v', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-threads', '2',
      '-g', '30', '-pix_fmt', 'yuv420p',
      '-f', 'segment', '-segment_time', String(cfg.partMin * 60), '-reset_timestamps', '1', '-strftime', '1',
      '-segment_format', 'mp4', '-segment_format_options', 'movflags=+frag_keyframe+empty_moov+default_base_moof',
      path.join(d, 'mv-%Y%m%d-%H%M%S.mp4'),
      '-map', '0:v', '-vf', 'fps=0.5,scale=640:-2,format=yuvj420p', '-q:v', '6', '-update', '1', '-f', 'image2', snapFile(),
    ];
    const p = spawn(exe, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    proc = p;
    since = Date.now();
    p.stderr?.on('data', (b) => { stderrTail = (stderrTail + String(b)).slice(-600); });
    p.on('exit', (code) => {
      if (proc !== p) return;
      proc = null;
      if (code && !stopping) {
        lastError = /Could not find|I\/O error|Could not run graph/i.test(stderrTail)
          ? `não consegui abrir a placa "${cfg.device}" — está ligada no USB? (ou outro programa está usando ela)`
          : `a gravação do multiview parou (${stderrTail.trim().split('\n').pop() ?? code})`;
        console.log('[multiview]', lastError);
      }
      stopping = false;
    });
    console.log('[multiview] gravando o multiview da ATEM (backup de lance)');
    return { ok: true };
  }
  let stopping = false;
  async function stop() {
    if (!proc) return { ok: true };
    stopping = true;
    const p = proc;
    // "q" fecha a parte direitinho; se não fechar em 5 s, mata
    try { p.stdin?.write('q'); } catch { /* ignore */ }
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

  /** corta [from, to] (epoch ms) do multiview → take "🔲 Multiview — rótulo" */
  async function cut(from: number, to: number, label: string): Promise<number> {
    if (!proc && !parts().length) return 0;
    // espera o trecho já estar no arquivo (captura + encoder + fragmento atrasam ~4 s)
    await new Promise((r) => setTimeout(r, Math.max(0, to + 6000 - Date.now())));
    const ps = parts();
    const s = [...ps].reverse().find((p) => p.startAt <= from + 1000);
    if (!s) return 0;
    const ss = Math.max(0, (from - s.startAt) / 1000);
    const len = Math.max(1, (to - Math.max(from, s.startAt)) / 1000);
    const out = path.join(await dir(), 'trechos', `mv-${new Date(from).toISOString().replace(/[:.]/g, '-').slice(0, 19)}.mp4`);
    const ok = await run(['-ss', ss.toFixed(2), '-i', s.file, '-t', len.toFixed(2), '-an', '-c', 'copy', '-movflags', '+faststart', out]);
    if (!ok || !fs.existsSync(out)) return 0;
    deps.addTake(out, `🔲 Multiview — ${label}`);
    return 1;
  }

  // automático: só na MUDANÇA (bola começou a rolar / fim de jogo) — o operador manda se mexer à mão
  let prevKey = '';
  setInterval(async () => {
    const st = deps.get();
    const p = st.clock.period;
    const rolling = st.clock.running && (p === '1H' || p === '2H' || p === 'ET1' || p === 'ET2');
    const key = `${p}|${rolling}`;
    const changed = key !== prevKey;
    const wasFT = prevKey.startsWith('FT|');
    prevKey = key;
    if (cfg.auto && changed && rolling && !proc) await start().catch(() => {});
    if (cfg.auto && changed && p === 'FT' && !wasFT && proc) await stop();
  }, 2000);
  process.on('exit', () => { try { proc?.kill(); } catch { /* */ } });

  const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  app.get('/api/multiview', (_req, res) => {
    let snapAt = 0;
    try { snapAt = fs.statSync(snapFile()).mtimeMs; } catch { /* sem foto */ }
    res.json({
      ok: true,
      ...cfg,
      recording: !!proc,
      sec: proc ? Math.round((Date.now() - since) / 1000) : 0,
      parts: parts().length,
      snapAt: proc ? snapAt : 0,
      lastError,
    });
  });
  app.get('/api/multiview/snap', (_req, res) => {
    if (!fs.existsSync(snapFile())) return res.status(404).end();
    res.setHeader('cache-control', 'no-store');
    res.sendFile(snapFile());
  });
  app.post('/api/multiview/cfg', async (req, res) => {
    if (typeof req.body?.auto === 'boolean') cfg.auto = req.body.auto;
    if (typeof req.body?.device === 'string' && req.body.device.trim()) cfg.device = req.body.device.trim();
    save();
    res.json({ ok: true });
  });
  app.post('/api/multiview/start', async (_req, res) => res.json(await start()));
  app.post('/api/multiview/stop', async (_req, res) => res.json(await stop()));
  app.post('/api/multiview/hdmi', async (_req, res) => res.json(await deps.hdmiMultiview()));

  return {
    cut,
    /** pasta das partes + rótulo (pro Replay Studio listar a gravação completa) */
    async recordingDir() {
      const d = await dir();
      return {
        dir: d,
        label: (file: string, mtimeMs: number) => {
          const s = startOf(file);
          return `🔲 Multiview · ${s ? hhmm(s) : '?'}–${hhmm(mtimeMs)} (gravação completa)`;
        },
      };
    },
  };
}
