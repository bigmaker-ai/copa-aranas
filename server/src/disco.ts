import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';

/**
 * ESPAÇO EM DISCO da pasta de gravação — o sistema grava bastante ao mesmo tempo (câmera limpa,
 * multiview, backup do OBS, celulares: ~20–30 GB num jogo de 2 h).
 *  - menos de 25 GB livres: aviso (no Preparar e na aba Rede)
 *  - menos de 3 GB: para as gravações extras sozinho (a transmissão continua) — disco cheio trava o
 *    Windows e o OBS
 */

export const WARN_GB = 25;
export const CRIT_GB = 3;

export interface DiskInfo { dir: string; freeGB: number; totalGB: number; level: 'ok' | 'warn' | 'crit' }

export function diskOf(dir: string): DiskInfo | null {
  try {
    let d = dir;
    while (d && !fs.existsSync(d)) d = path.dirname(d);
    const s = fs.statfsSync(d || process.cwd());
    const freeGB = (s.bavail * s.bsize) / 1e9;
    const totalGB = (s.blocks * s.bsize) / 1e9;
    return { dir, freeGB: Math.round(freeGB * 10) / 10, totalGB: Math.round(totalGB), level: freeGB < CRIT_GB ? 'crit' : freeGB < WARN_GB ? 'warn' : 'ok' };
  } catch {
    return null;
  }
}

export function registerDisco(app: Express, deps: { recordDir: () => Promise<string>; onCritical: () => Promise<void> }) {
  let last: DiskInfo | null = null;
  let stopped = false;
  async function check() {
    const dir = (await deps.recordDir().catch(() => '')) || process.cwd();
    last = diskOf(dir);
    if (last?.level === 'crit' && !stopped) {
      stopped = true;
      console.log(`[disco] ⚠ só ${last.freeGB} GB livres em ${dir} — parando as gravações extras (a transmissão continua)`);
      await deps.onCritical().catch(() => {});
    }
    if (last && last.level !== 'crit') stopped = false;
  }
  void check();
  setInterval(() => void check(), 30_000);
  app.get('/api/disco', async (_req, res) => { await check(); res.json({ ok: true, disk: last, stoppedForSpace: stopped }); });
  return { info: () => last };
}
