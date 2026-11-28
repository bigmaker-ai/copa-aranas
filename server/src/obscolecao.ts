import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import { obsRaw } from './obs.js';
import { listarObs, matar, matarPaginasOrfas, navegadorPreso, obsEscondidos } from './obssaude.js';

/**
 * COLEÇÃO DE CENAS DO OBS — qual coleção o sistema usa (fica salva em obs-colecao.json, vale depois de
 * desligar o PC). Ao ligar o sistema (atalho "Copa Aranas" na área de trabalho):
 *   - OBS fechado → abre o OBS já nessa coleção (obs64 --collection "nome")
 *   - OBS aberto noutra coleção → troca pra ela, MAS NUNCA com o OBS gravando ou transmitindo
 * No painel: escolher uma coleção que já existe ou criar uma nova.
 */

const CFG = path.resolve(process.cwd(), 'obs-colecao.json');
const SCENES_DIR = path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'obs-studio', 'basic', 'scenes');
const OBS_EXES = [
  path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'obs-studio', 'bin', '64bit', 'obs64.exe'),
  'D:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe',
  'D:\\obs-studio\\bin\\64bit\\obs64.exe',
];

interface Cfg { colecao: string; abrirObs: boolean }
const load = (): Cfg => {
  try { return { colecao: '', abrirObs: true, ...JSON.parse(fs.readFileSync(CFG, 'utf8')) }; } catch { return { colecao: '', abrirObs: true }; }
};
const save = (c: Cfg) => fs.writeFileSync(CFG, JSON.stringify(c, null, 1));

const obsExe = () => OBS_EXES.find((f) => fs.existsSync(f)) ?? '';
function obsRunning(): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq obs64.exe', '/NH'], { encoding: 'utf8', windowsHide: true });
    return /obs64\.exe/i.test(String(r.stdout));
  } catch {
    return false;
  }
}

/** coleções que existem no PC (lidas dos arquivos do OBS — funciona com o OBS fechado) */
function colecoesNoDisco(): string[] {
  const out: string[] = [];
  try {
    for (const f of fs.readdirSync(SCENES_DIR)) {
      if (!f.endsWith('.json')) continue;
      let name = f.replace(/\.json$/, '').replace(/_/g, ' ');
      try {
        const j = JSON.parse(fs.readFileSync(path.join(SCENES_DIR, f), 'utf8')) as { name?: string };
        if (j.name) name = j.name;
      } catch { /* fica o nome do arquivo */ }
      out.push(name);
    }
  } catch { /* sem OBS instalado */ }
  return [...new Set(out)].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** OBS conectado: coleção atual + lista + se está gravando/transmitindo */
async function doObs(): Promise<{ atual: string; lista: string[]; ocupado: string } | null> {
  try {
    const obs = await obsRaw();
    const l = (await obs.call('GetSceneCollectionList')) as { currentSceneCollectionName: string; sceneCollections: string[] };
    const rec = (await obs.call('GetRecordStatus')) as { outputActive: boolean };
    const str = (await obs.call('GetStreamStatus')) as { outputActive: boolean };
    const ocupado = str.outputActive ? 'transmitindo' : rec.outputActive ? 'gravando' : '';
    return { atual: l.currentSceneCollectionName, lista: l.sceneCollections, ocupado };
  } catch {
    return null;
  }
}

/** alguma cena "· gravação" com o filtro Source Record LIGADO? Trocar de coleção destrói essas cenas →
 *  a gravação do plugin para → o OBS trava e fecha (source-record.dll, release_output_stopped) */
async function gravandoCameras(): Promise<boolean> {
  try {
    const obs = await obsRaw();
    const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
    for (const sc of scenes.filter((s) => / · gravação$/.test(s))) {
      const f = (await obs.call('GetSourceFilter', { sourceName: sc, filterName: '[CA] Gravar jogo inteiro' }).catch(() => null)) as { filterEnabled?: boolean } | null;
      if (f?.filterEnabled) return true;
    }
    return false;
  } catch {
    return true; // na dúvida, não troca
  }
}

function abrirObs(colecao: string): { ok: boolean; error?: string } {
  const exe = obsExe();
  if (!exe) return { ok: false, error: 'não achei o OBS instalado (obs64.exe)' };
  try {
    const args = colecao ? ['--collection', colecao] : [];
    // o OBS precisa abrir com a pasta dele como pasta atual (senão não acha os próprios arquivos)
    const p = spawn(exe, args, { cwd: path.dirname(exe), detached: true, stdio: 'ignore', windowsHide: false });
    p.unref();
    console.log(`[obs] abrindo o OBS${colecao ? ` na coleção "${colecao}"` : ''}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** troca a coleção no OBS aberto (ou cria) — nunca gravando/transmitindo */
async function aplicar(colecao: string, criar: boolean): Promise<{ ok: boolean; error?: string; nota?: string }> {
  const o = await doObs();
  if (!o) return { ok: true, nota: 'salvo — vale quando o OBS abrir' };
  if (o.atual === colecao && !criar) return { ok: true, nota: 'o OBS já está nessa coleção' };
  if (o.ocupado) return { ok: true, nota: `salvo — o OBS está ${o.ocupado}, então não troquei agora (troca na próxima vez que ligar)` };
  if (await gravandoCameras()) return { ok: true, nota: 'salvo — o OBS está gravando as câmeras (jogo inteiro); trocar de coleção agora pode travar o OBS. Feche o OBS e abra de novo pelo painel (ele já abre nessa coleção)' };
  try {
    const obs = await obsRaw();
    if (criar && !o.lista.includes(colecao)) {
      await obs.call('CreateSceneCollection', { sceneCollectionName: colecao });
      return { ok: true, nota: `coleção "${colecao}" criada e aberta no OBS` };
    }
    if (!o.lista.includes(colecao)) return { ok: false, error: `o OBS não tem a coleção "${colecao}"` };
    await obs.call('SetCurrentSceneCollection', { sceneCollectionName: colecao });
    return { ok: true, nota: `OBS trocado pra "${colecao}"` };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

export function registerObsColecao(app: Express) {
  app.get('/api/obs/colecao', async (_req, res) => {
    const c = load();
    const o = await doObs();
    const colecoes = [...new Set([...(o?.lista ?? []), ...colecoesNoDisco()])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    res.json({ ok: true, ...c, colecoes, atual: o?.atual ?? '', conectado: !!o, ocupado: o?.ocupado ?? '', obsAberto: obsRunning(), obsInstalado: !!obsExe() });
  });
  app.post('/api/obs/colecao', async (req, res) => {
    const nome = String(req.body?.nome ?? '').trim().slice(0, 60);
    const criar = !!req.body?.criar;
    const c = load();
    if (typeof req.body?.abrirObs === 'boolean') c.abrirObs = req.body.abrirObs;
    if (nome) c.colecao = nome;
    save(c);
    if (!nome) return res.json({ ok: true, nota: 'salvo' });
    res.json(await aplicar(nome, criar));
  });
  app.post('/api/obs/abrir', (_req, res) => {
    if (obsRunning()) return res.json({ ok: true, nota: 'o OBS já está aberto' });
    res.json(abrirObs(load().colecao));
  });

  /* BOTÃO "CONSERTAR O OBS" (manual, no painel) — pro caso de 27/11 (ver obssaude.ts): fecha TODOS os OBS
     à força (o fechamento normal é onde ele trava), inclusive o escondido, e abre um limpo.
     Nunca com o OBS transmitindo ou gravando. */
  app.post('/api/obs/consertar', async (_req, res) => {
    const o = await doObs();
    if (o?.ocupado) return res.json({ ok: false, error: `o OBS está ${o.ocupado} — pare antes de consertar` });
    const l = await listarObs();
    const esc = obsEscondidos(l, true).length;
    const r = await matar(l.map((p) => p.pid));
    if (r.presos.length) return res.json({ ok: false, error: 'um OBS travou dentro do Windows e não fecha — reinicie o computador' });
    await matarPaginasOrfas();
    if (navegadorPreso()) return res.json({ ok: false, error: 'a pasta do navegador do OBS continua presa — reinicie o computador' });
    const a = abrirObs(load().colecao);
    if (!a.ok) return res.json(a);
    res.json({ ok: true, nota: `${esc ? `fechei ${esc} OBS travado(s) escondido(s) e ` : ''}reabri o OBS — espere uns segundos ele carregar` });
  });

  /* AO LIGAR O SISTEMA: abre o OBS na coleção salva (ou troca, se já estiver aberto e parado) */
  setTimeout(async () => {
    const c = load();
    if (!c.colecao) return;
    if (!obsRunning()) {
      if (c.abrirObs) abrirObs(c.colecao);
      return;
    }
    // já aberto: espera conectar e confere (até ~40 s)
    for (let i = 0; i < 20; i++) {
      const o = await doObs();
      if (o) {
        if (o.atual !== c.colecao) {
          const r = await aplicar(c.colecao, false);
          console.log('[obs] coleção ao ligar:', r.nota ?? r.error);
        }
        return;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }, 2500);
}
