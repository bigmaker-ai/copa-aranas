import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { NextFunction, Request, Response } from 'express';

/**
 * FOTOS DE JOGADOR/TÉCNICO
 *  - /rostos/players/<time>/<n>.png → versão quadrada com o ROSTO no centro (scripts/rostos.py), pra
 *    bolinha do app e das animações mostrar o rosto, não o peito. Ainda não gerada → a foto original.
 *  - cadastro aponta .png mas a foto é .jpg (ou o contrário) → entrega a que existir.
 */
const EXTS = ['.png', '.jpg', '.jpeg', '.webp'];

function findFile(pub: string, rel: string): string | null {
  const abs = path.join(pub, rel);
  if (!abs.startsWith(pub)) return null;
  if (fs.existsSync(abs)) return abs;
  const stem = abs.replace(/\.[a-z0-9]+$/i, '');
  for (const e of EXTS) if (fs.existsSync(stem + e)) return stem + e;
  return null;
}

/** middleware: /players, /coaches e /rostos com troca de extensão e volta pra original */
export function photoFallback(pub: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    let rel: string;
    try { rel = decodeURIComponent(req.path); } catch { return next(); }
    if (!/^\/(players|coaches|rostos)\//.test(rel)) return next();
    const f = findFile(pub, rel) ?? (rel.startsWith('/rostos/') ? findFile(pub, rel.slice('/rostos'.length)) : null);
    if (!f) return next();
    res.setHeader('cache-control', 'public, max-age=3600');
    res.sendFile(f);
  };
}

/** gera os rostos que faltam (fotos novas) — roda em segundo plano ao ligar o servidor */
export function makeRostos() {
  const root = path.resolve(process.cwd(), '..');
  const script = path.join(root, 'scripts', 'rostos.py');
  const candidates = [
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Python', 'Python312', 'python.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Python', 'Python313', 'python.exe'),
    'python',
  ];
  const py = candidates.find((c) => c === 'python' || fs.existsSync(c))!;
  const p = spawn(py, [script], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  p.stdout.on('data', (b) => { const t = String(b).trim(); if (t) console.log(`[fotos] ${t}`); });
  p.on('error', () => { /* sem Python: fica a foto original */ });
}
