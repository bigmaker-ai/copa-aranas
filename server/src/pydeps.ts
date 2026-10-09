import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Python dos "ajudantes" (impedimento 3D, ouvinte do narrador).
 * Num PC novo, as bibliotecas (requirements.txt na raiz) são instaladas SOZINHAS na
 * primeira vez que um ajudante precisa delas — o operador não precisa rodar nada.
 */

const REQS = path.resolve(process.cwd(), '..', 'requirements.txt');

export function pythonCmd(): string {
  if (process.env.CALIB_PYTHON) return process.env.CALIB_PYTHON;
  const local = process.env.LOCALAPPDATA ?? '';
  for (const v of ['Python312', 'Python313', 'Python311']) {
    const p = path.join(local, 'Programs', 'Python', v, 'python.exe');
    if (fs.existsSync(p)) return p;
  }
  return 'python';
}

/** módulo Python → nome do pacote no pip */
const PKG: Record<string, string> = {
  cv2: 'opencv-python',
  numpy: 'numpy',
  sounddevice: 'sounddevice',
  faster_whisper: 'faster-whisper',
  imageio_ffmpeg: 'imageio-ffmpeg',
};

const ready = new Set<string>();
let installing: Promise<void> | null = null;
export let pyDepsStatus = '';

function missing(mods: string[]): string[] {
  const out: string[] = [];
  for (const m of mods) {
    if (ready.has(m)) continue;
    const r = spawnSync(pythonCmd(), ['-c', `import ${m}`], { encoding: 'utf8', timeout: 60_000 });
    if (r.status === 0) ready.add(m);
    else out.push(m);
  }
  return out;
}

/** só confere (sem instalar): quais módulos faltam → nomes dos pacotes */
export function missingPy(mods: string[]): string[] {
  return missing(mods).map((m) => PKG[m] ?? m);
}

/** garante que os módulos existem; se faltar, instala pelo pip (uma vez) */
export async function ensurePy(mods: string[]): Promise<{ ok: boolean; error?: string }> {
  let miss = missing(mods);
  if (!miss.length) return { ok: true };
  if (!installing) {
    installing = new Promise<void>((resolve) => {
      const pkgs = miss.map((m) => PKG[m] ?? m);
      pyDepsStatus = `instalando ${pkgs.join(', ')}… (só na primeira vez, pode levar alguns minutos)`;
      console.log('[python]', pyDepsStatus);
      const args = fs.existsSync(REQS)
        ? ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', REQS]
        : ['-m', 'pip', 'install', '--disable-pip-version-check', ...pkgs];
      const p = spawn(pythonCmd(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
      p.stdout.on('data', (d) => process.stdout.write(`[pip] ${d}`));
      p.stderr.on('data', (d) => process.stdout.write(`[pip] ${d}`));
      p.on('error', (e) => {
        pyDepsStatus = `não consegui rodar o Python (${e.message}) — instale o Python 3.12`;
        resolve();
      });
      p.on('exit', (code) => {
        pyDepsStatus = code === 0 ? '' : `o pip falhou (código ${code}) — veja o console do servidor`;
        resolve();
      });
    }).finally(() => {
      installing = null;
    });
  }
  await installing;
  miss = missing(mods);
  return miss.length
    ? { ok: false, error: pyDepsStatus || `faltam bibliotecas Python: ${miss.map((m) => PKG[m] ?? m).join(', ')}` }
    : { ok: true };
}
