import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadSettings } from './settings.js';

/**
 * SAÚDE DO OBS — o problema de 27/11/2026 (e de uma transmissão antes):
 *   1. o OBS foi fechado com a gravação "[CA] Gravar jogo inteiro" (plugin Source Record) ligada e TRAVOU no
 *      fechamento: a janela some, mas o processo continua vivo, escondido;
 *   2. ele continua segurando a pasta do navegador do OBS (CEF, plugin_config/obs-browser/lockfile);
 *   3. o OBS aberto depois sobe com "CEF failed to initialize (21)" → nenhuma fonte navegador funciona:
 *      sem overlay, sem placar, sem animação. (Criar outra coleção "resolvia" só porque, nesse meio-tempo,
 *      o OBS escondido terminava de fechar.)
 * Aqui: as peças do botão manual "CONSERTAR O OBS" do painel (obscolecao.ts → /api/obs/consertar): achar os
 * OBS (e o escondido: sem janela e sem WebSocket), fechar à força e dizer quando nem o Windows consegue fechar.
 *
 * Tudo assíncrono (execFile) — nada de spawnSync aqui, pra não segurar o servidor durante o jogo.
 */

export interface ObsProc {
  pid: number;
  /** quando abriu (ms desde 1970) */
  start: number;
  /** tem janela na tela */
  janela: boolean;
  /** é o OBS com o servidor WebSocket (o que o sistema controla) */
  ws: boolean;
}

const run = (cmd: string, args: string[], timeout = 8000): Promise<string> =>
  new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', windowsHide: true, timeout }, (_e, out) => resolve(String(out ?? '')));
  });

const BROWSER_DIR = path.join(process.env.APPDATA ?? '', 'obs-studio', 'plugin_config', 'obs-browser');

/** os obs64.exe rodando, com janela? com WebSocket? */
export async function listarObs(): Promise<ObsProc[]> {
  if (process.platform !== 'win32') return [];
  const ps = await run('powershell', [
    '-NoProfile', '-NonInteractive', '-Command',
    "Get-Process obs64 -ErrorAction SilentlyContinue | ForEach-Object { '{0}|{1}|{2}' -f $_.Id, [int64](($_.StartTime.ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds), [int64]$_.MainWindowHandle }",
  ]);
  const procs = ps.split(/\r?\n/).map((l) => l.trim().split('|')).filter((p) => p.length === 3 && +p[0] > 0)
    .map(([pid, start, hwnd]) => ({ pid: +pid, start: +start, janela: +hwnd !== 0, ws: false }));
  if (!procs.length) return [];
  // quem está ESCUTANDO a porta do WebSocket (4455) = o OBS que o sistema controla
  let porta = 4455;
  try { porta = +(new URL(loadSettings().obs.url || 'ws://127.0.0.1:4455').port || 4455); } catch { /* 4455 */ }
  const ns = await run('netstat', ['-ano', '-p', 'TCP']);
  const ouvindo = new Set<number>();
  for (const l of ns.split(/\r?\n/)) {
    const m = /:(\d+)\s+\S+\s+LISTEN\w*\s+(\d+)\s*$/i.exec(l.trim());
    if (m && +m[1] === porta) ouvindo.add(+m[2]);
  }
  for (const p of procs) p.ws = ouvindo.has(p.pid);
  return procs;
}

/** o OBS que está de fato funcionando: o do WebSocket; senão o que tem janela */
export const obsVivos = (l: ObsProc[]) => (l.some((p) => p.ws) ? l.filter((p) => p.ws) : l.filter((p) => p.janela));

/**
 * OBS ESCONDIDO = sem janela, sem WebSocket, aberto há mais de 90 s (um OBS abrindo também ainda não tem
 * janela — por isso a idade) e MAIS ANTIGO que o OBS que está funcionando. Sem OBS funcionando, `semVivo`
 * decide se conta (o botão "Consertar" conta; a checagem automática não).
 */
export function obsEscondidos(l: ObsProc[], semVivo = false): ObsProc[] {
  const vivos = obsVivos(l);
  const agora = Date.now();
  const maisNovo = Math.max(0, ...vivos.map((p) => p.start));
  return l.filter((p) => !vivos.includes(p) && agora - p.start > 90_000 && (vivos.length ? p.start < maisNovo : semVivo));
}

/** fecha à força (/F não passa pelo fechamento do OBS, que é onde ele trava) e confere se morreu */
export async function matar(pids: number[]): Promise<{ fechados: number[]; presos: number[] }> {
  if (!pids.length) return { fechados: [], presos: [] };
  for (const pid of pids) await run('taskkill', ['/PID', String(pid), '/T', '/F']);
  for (let i = 0; i < 10; i++) {
    const vivos = new Set((await listarObs()).map((p) => p.pid));
    if (!pids.some((p) => vivos.has(p))) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const vivos = new Set((await listarObs()).map((p) => p.pid));
  const presos = pids.filter((p) => vivos.has(p));
  const fechados = pids.filter((p) => !vivos.has(p));
  if (fechados.length) console.log(`[obs] fechei OBS travado/escondido: ${fechados.join(', ')}`);
  if (presos.length) console.log(`[obs] OBS ${presos.join(', ')} NÃO fecha (preso no Windows) — só reiniciando o PC`);
  return { fechados, presos };
}

/** páginas do navegador do OBS que sobraram sem OBS nenhum aberto (também seguram a pasta do navegador) */
export async function matarPaginasOrfas(): Promise<void> {
  if (process.platform !== 'win32') return;
  if ((await listarObs()).length) return;
  await run('taskkill', ['/IM', 'obs-browser-page.exe', '/T', '/F']);
}

/** a pasta do navegador do OBS está presa por alguém? (só faz sentido com nenhum OBS aberto) */
export function navegadorPreso(): boolean {
  const f = path.join(BROWSER_DIR, 'lockfile');
  if (!fs.existsSync(f)) return false;
  try {
    fs.closeSync(fs.openSync(f, 'r+'));
    return false;
  } catch (e) {
    return /EBUSY|EPERM|EACCES/i.test(String((e as NodeJS.ErrnoException)?.code ?? e));
  }
}
