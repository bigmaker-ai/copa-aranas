import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * RECORTES DA GRAVAÇÃO DO PROGRAMA (o que foi ao ar): um trecho [t0, t1] em hora real vira
 *  - <pasta>/Horizontal/<nome>.mp4  (1920×1080, como saiu na transmissão)
 *  - <pasta>/Vertical/<nome>.mp4    (1080×1920: o vídeo deitado no meio, fundo da Copa com a logo em cima)
 * O trecho pode passar de uma parte da gravação pra outra: as partes são emendadas.
 * Usado pela gravação automática dos patrocinadores e pelos VIRAIS.
 */

export type Trecho = { path: string; start: number; end: number | null };
const FUNDO = path.resolve(process.cwd(), 'assets/fundo-vertical.png');
/** onde o vídeo deitado entra no fundo vertical (entre as duas linhas verdes) */
const V_TOPO = 654;

export const limpaNome = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
export const carimbo = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}h${p(d.getMinutes())}m${p(d.getSeconds())}`;
};

function ffmpeg(args: string[]): Promise<{ code: number; err: string }> {
  return new Promise((ok) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...args], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (b) => { err = (err + b).slice(-800); });
    p.on('exit', (c) => ok({ code: c ?? 1, err }));
    p.on('error', (e) => ok({ code: 1, err: String(e) }));
  });
}
const ultimaLinha = (e: string) => e.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';

/** corta [t0, t1] dos trechos e salva as duas versões; devolve os caminhos */
export async function recortar(trechos: Trecho[], t0: number, t1: number, pasta: string, nome: string): Promise<{ horizontal: string; vertical: string }> {
  const partes = trechos
    .filter((s) => s.path && fs.existsSync(s.path) && s.start < t1 && (s.end ?? Date.now()) > t0)
    .sort((a, b) => a.start - b.start)
    .map((s) => {
      const de = Math.max(t0, s.start);
      const ate = Math.min(t1, s.end ?? Date.now());
      return { path: s.path, ss: (de - s.start) / 1000, dur: (ate - de) / 1000 };
    })
    .filter((p) => p.dur > 0.3);
  if (!partes.length) throw new Error('a gravação do jogo não tem esse trecho (o OBS estava gravando?)');
  const hDir = path.join(pasta, 'Horizontal');
  const vDir = path.join(pasta, 'Vertical');
  fs.mkdirSync(hDir, { recursive: true });
  fs.mkdirSync(vDir, { recursive: true });
  const base = limpaNome(nome);
  const h = path.join(hDir, `${base}.mp4`);
  const v = path.join(vDir, `${base}.mp4`);

  // HORIZONTAL: cada parte recortada e emendada (mesmo tamanho/áudio pra emendar sem erro)
  const ins: string[] = [];
  let fil = '';
  partes.forEach((p, i) => {
    ins.push('-ss', p.ss.toFixed(2), '-t', p.dur.toFixed(2), '-i', p.path);
    fil += `[${i}:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30[v${i}];[${i}:a]aresample=48000,aformat=channel_layouts=stereo[a${i}];`;
  });
  fil += partes.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${partes.length}:v=1:a=1[v][a]`;
  let x = await ffmpeg([...ins, '-filter_complex', fil, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', h]);
  if (x.code !== 0) {
    // gravação sem áudio: tenta só o vídeo
    const filV = partes.map((_, i) => `[${i}:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30[v${i}];`).join('') + partes.map((_, i) => `[v${i}]`).join('') + `concat=n=${partes.length}:v=1:a=0[v]`;
    x = await ffmpeg([...ins, '-filter_complex', filV, '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-movflags', '+faststart', h]);
  }
  if (x.code !== 0 || !fs.existsSync(h)) throw new Error(`ffmpeg: ${ultimaLinha(x.err) || x.code}`);

  // VERTICAL: fundo da Copa + o vídeo deitado no meio (sem tarja preta)
  const temFundo = fs.existsSync(FUNDO);
  const fundo = temFundo ? ['-loop', '1', '-i', FUNDO] : ['-f', 'lavfi', '-i', 'color=c=0x07130b:s=1080x1920'];
  const y = await ffmpeg(['-i', h, ...fundo, '-filter_complex', `[1:v]scale=1080:1920,setsar=1[bg];[0:v]scale=1080:-2[vid];[bg][vid]overlay=0:${V_TOPO}:shortest=1,format=yuv420p[v]`,
    '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'copy', '-movflags', '+faststart', '-shortest', v]);
  if (y.code !== 0 || !fs.existsSync(v)) throw new Error(`ffmpeg (vertical): ${ultimaLinha(y.err) || y.code}`);
  return { horizontal: h, vertical: v };
}
