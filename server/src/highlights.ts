import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pythonCmd } from './pydeps.js';

/**
 * MELHORES MOMENTOS — corta o pedaço de cada lance dos replays salvos e junta num vídeo só
 * (com a vinheta entre os lances, se tiver). Usa o ffmpeg: o do PATH, ou o que vem com a
 * biblioteca Python imageio-ffmpeg (instalada sozinha num PC novo).
 */

export const OUT_DIR = path.resolve(process.cwd(), 'highlights');

let ffmpegExe: string | null = null;
export function ffmpeg(): string | null {
  if (ffmpegExe) return ffmpegExe;
  if (spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }).status === 0) return (ffmpegExe = 'ffmpeg');
  const r = spawnSync(pythonCmd(), ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' });
  const p = (r.stdout || '').trim();
  if (r.status === 0 && p && fs.existsSync(p)) return (ffmpegExe = p);
  return null;
}

function run(args: string[]): Promise<{ code: number; err: string }> {
  return new Promise((resolve) => {
    const exe = ffmpeg();
    if (!exe) return resolve({ code: -1, err: 'ffmpeg não encontrado' });
    const p = spawn(exe, ['-hide_banner', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    p.on('exit', (code) => resolve({ code: code ?? -1, err }));
    p.on('error', (e) => resolve({ code: -1, err: String(e) }));
  });
}

/** duração (s) de um vídeo */
export async function duration(file: string): Promise<number> {
  const r = await run(['-i', file]);
  const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(r.err);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

// todos os pedaços no MESMO formato → dá pra juntar sem recodificar de novo
const NORM = [
  '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
  '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
];

export interface Piece {
  file: string;
  /** início do corte (s) */
  start: number;
  len: number;
}

/**
 * Monta o vídeo. `onProgress(0–1)`. Devolve o caminho do .mp4.
 */
/** onde o card entra na vinheta "Melhores momentos" (1920x1080): acima da caixa do texto, grande */
const MM_CARD = { x: 300, y: 70, w: 860 };

export async function buildHighlights(
  pieces: Piece[],
  outName: string,
  vinheta: string | undefined,
  onProgress: (p: number) => void,
  /** outDir = pasta do jogo (dentro da pasta geral); abertura = vinheta do COMEÇO; encerramento = do FIM */
  /** cardAbertura/cardEncerramento: card de patrocinador (png) por cima da vinheta "Melhores momentos" */
  /** sting: a animação rápida do replay (faixas diagonais, com transparência) passa POR CIMA de cada corte —
   *  `cover` = segundo em que ela cobre a tela inteira (o corte fica escondido ali) */
  opts: { outDir?: string; abertura?: string; encerramento?: string; cardAbertura?: string; cardEncerramento?: string; sting?: { file: string; cover: number } } = {},
): Promise<{ ok: boolean; file?: string; seconds?: number; error?: string }> {
  const OUT = opts.outDir || OUT_DIR;
  if (!ffmpeg()) return { ok: false, error: 'ffmpeg não encontrado (instale os ajudantes na aba Preparar)' };
  if (!pieces.length) return { ok: false, error: 'nenhum lance com replay salvo ainda' };
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(OUT, '.tmp-'));
  try {
    const parts: string[] = [];
    let vin: string | null = null;
    if (vinheta && fs.existsSync(vinheta)) {
      vin = path.join(tmp, 'vinheta.mp4');
      // vinheta sem áudio ganha silêncio (o concat exige áudio em todos)
      const r = await run(['-i', vinheta, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest', '-map', '0:v:0', '-map', '1:a:0', ...NORM, vin]);
      if (r.code !== 0) vin = null;
    }
    // vinhetas de ABERTURA e de ENCERRAMENTO (escolhidas no painel)
    const prep = async (src: string | undefined, nome: string, card?: string): Promise<string | null> => {
      if (!src || !fs.existsSync(src)) return null;
      const out = path.join(tmp, nome);
      // vinheta "Melhores momentos": o card do patrocinador entra GRANDE no espaço acima do texto
      if (card && fs.existsSync(card) && /melhores momentos/i.test(path.basename(src))) {
        const vf = NORM[NORM.indexOf('-vf') + 1];
        const fc = `[0:v]${vf}[b];[1:v]scale=${MM_CARD.w}:-1,format=rgba,fade=t=in:st=0.35:d=0.35:alpha=1[c];[b][c]overlay=${MM_CARD.x}:${MM_CARD.y}:shortest=1,format=yuv420p[v]`;
        const rest = NORM.filter((_, i) => i !== NORM.indexOf('-vf') && i !== NORM.indexOf('-vf') + 1);
        const rc = await run(['-i', src, '-loop', '1', '-i', card, '-filter_complex', fc, '-map', '[v]', '-map', '0:a:0', ...rest, '-shortest', out]);
        if (rc.code === 0) return out;
      }
      let r = await run(['-i', src, '-map', '0:v:0', '-map', '0:a:0', ...NORM, out]);
      if (r.code !== 0) r = await run(['-i', src, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest', '-map', '0:v:0', '-map', '1:a:0', ...NORM, out]);
      return r.code === 0 ? out : null;
    };
    const ab = await prep(opts.abertura, 'abertura.mp4', opts.cardAbertura);
    const enc = opts.encerramento === opts.abertura && opts.cardEncerramento === opts.cardAbertura ? ab : await prep(opts.encerramento, 'encerramento.mp4', opts.cardEncerramento);
    if (ab) parts.push(ab);
    const inicio = parts.length;
    for (let i = 0; i < pieces.length; i++) {
      const pc = pieces[i];
      const out = path.join(tmp, `p${i}.mp4`);
      // com o áudio do replay; se o arquivo não tiver áudio, cai no silêncio abaixo
      const r = await run(['-ss', pc.start.toFixed(2), '-t', pc.len.toFixed(2), '-i', pc.file, '-map', '0:v:0', '-map', '0:a:0', ...NORM, out]);
      if (r.code !== 0) {
        // sem áudio no replay: silêncio no lugar (o concat exige áudio em todos)
        const r2 = await run(['-ss', pc.start.toFixed(2), '-t', pc.len.toFixed(2), '-i', pc.file, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:v:0', '-map', '1:a:0', '-shortest', ...NORM, out]);
        if (r2.code !== 0) continue;
      }
      if (vin && parts.length > inicio) parts.push(vin);
      parts.push(out);
      onProgress((i + 1) / (pieces.length + 1));
    }
    if (parts.length === inicio) return { ok: false, error: 'não consegui cortar nenhum lance' };
    if (enc) parts.push(enc);
    const list = path.join(tmp, 'lista.txt');
    fs.writeFileSync(list, parts.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    const file = path.join(OUT, `${outName}.mp4`);
    const sting = opts.sting && fs.existsSync(opts.sting.file) && parts.length > 1 ? opts.sting : null;
    const juntado = sting ? path.join(tmp, 'juntado.mp4') : file;
    const r = await run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', juntado]);
    if (r.code !== 0) return { ok: false, error: `ffmpeg falhou ao juntar: ${r.err.slice(-300)}` };
    if (sting) {
      // onde ficam os cortes (fim de cada pedaço) → a animação entra centrada no corte
      const cortes: number[] = [];
      let acc = 0;
      for (const p of parts.slice(0, -1)) { acc += await duration(p); cortes.push(acc); }
      const n = cortes.length;
      const fc = [`[1:v]format=yuva420p,split=${n}${cortes.map((_, k) => `[s${k}]`).join('')}`];
      cortes.forEach((t, k) => fc.push(`[s${k}]setpts=PTS-STARTPTS+${Math.max(0, t - sting.cover).toFixed(3)}/TB[t${k}]`));
      let prev = '[0:v]';
      cortes.forEach((_, k) => { fc.push(`${prev}[t${k}]overlay=eof_action=pass:format=auto${k === n - 1 ? ',format=yuv420p' : ''}[v${k}]`); prev = `[v${k}]`; });
      const r2 = await run(['-i', juntado, '-i', sting.file, '-filter_complex', fc.join(';'), '-map', prev, '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'copy', '-movflags', '+faststart', file]);
      if (r2.code !== 0) fs.copyFileSync(juntado, file); // sem a animação, mas com o vídeo
    }
    onProgress(1);
    return { ok: true, file, seconds: await duration(file) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
