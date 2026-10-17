import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { MARK, currentProgramScene, obsRaw } from './obs.js';
import { dados } from './dados.js';

/**
 * VINHETA "SHOW DO INTERVALO" na IDA e na VOLTA da tela de intervalo — com o CARD de um patrocinador
 * (sorteado; na volta sai outro) no lugar da logo de baixo do vídeo.
 *  - as cópias com cada card são geradas por scripts/vinheta-patrocinio.py em
 *    "06 - Vinhetas transmissão/_com patrocinador" (sozinho, em segundo plano, quando faltar alguma)
 *  - como o websocket do OBS não cria transição "stinger", o sistema faz igual: a MESMA fonte de vídeo
 *    fica no topo da cena de origem e da de destino; toca; aos 2 s (tela coberta) troca a cena por baixo;
 *    o vídeo termina sumindo suave (já vem com o fade na cópia)
 */

const SRC = MARK + 'Vinheta intervalo';
const CUT_MS = 2000; // a vinheta cobre a tela inteira a partir daqui
const SCRIPT = path.resolve(process.cwd(), '../scripts/vinheta-patrocinio.py');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function registerVinhetaIntervalo(app: Express, deps: { liveScene: () => string }) {
  const original = () => dados('06 - Vinhetas transmissão', 'Show do intervalo.webm');
  const pasta = () => dados('06 - Vinhetas transmissão', '_com patrocinador');
  const copias = () => {
    try { return fs.readdirSync(pasta()).filter((f) => /^Show do intervalo - .+\.webm$/i.test(f)).map((f) => path.join(pasta(), f)); } catch { return []; }
  };
  let ultimo = '';
  let gerando = false;
  let busy = false;

  /** gera (em segundo plano) as cópias que faltam — sponsor novo / vídeo trocado */
  function gerar() {
    if (gerando || !fs.existsSync(original())) return;
    gerando = true;
    const p = spawn('python', ['-W', 'ignore', SCRIPT, 'show', pasta(), original()], { windowsHide: true, stdio: 'ignore' });
    p.on('exit', () => { gerando = false; console.log(`[vinheta] cópias com patrocinador: ${copias().length}`); });
    p.on('error', () => { gerando = false; });
  }
  setTimeout(gerar, 20_000);

  function sorteia(): string | undefined {
    const list = copias();
    if (!list.length) return fs.existsSync(original()) ? original() : undefined;
    const pool = list.length > 1 ? list.filter((f) => f !== ultimo) : list;
    ultimo = pool[Math.floor(Math.random() * pool.length)];
    return ultimo;
  }

  /** a fonte da vinheta no TOPO da cena (cria/reaproveita), tela cheia */
  async function noTopo(scene: string) {
    const obs = await obsRaw();
    const V = (await obs.call('GetVideoSettings')) as { baseWidth: number; baseHeight: number };
    const names = ((await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string }> }).inputs.map((i) => i.inputName);
    const items = ((await obs.call('GetSceneItemList', { sceneName: scene })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
    let id = items.find((i) => i.sourceName === SRC)?.sceneItemId;
    if (id == null) {
      id = names.includes(SRC)
        ? (((await obs.call('CreateSceneItem', { sceneName: scene, sourceName: SRC })) as any).sceneItemId as number)
        : (((await obs.call('CreateInput', {
            sceneName: scene, inputName: SRC, inputKind: 'ffmpeg_source',
            inputSettings: { is_local_file: true, looping: false, restart_on_activate: false, close_when_inactive: false, clear_on_media_end: true } as any,
          })) as any).sceneItemId as number);
      await obs.call('SetSceneItemTransform', {
        sceneName: scene, sceneItemId: id,
        sceneItemTransform: { positionX: 0, positionY: 0, alignment: 5, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: V.baseWidth, boundsHeight: V.baseHeight, boundsAlignment: 0 } as any,
      }).catch(() => {});
    }
    const n = (((await obs.call('GetSceneItemList', { sceneName: scene })) as any).sceneItems as unknown[]).length;
    await obs.call('SetSceneItemIndex', { sceneName: scene, sceneItemId: id, sceneItemIndex: n - 1 }).catch(() => {});
    await obs.call('SetSceneItemEnabled', { sceneName: scene, sceneItemId: id, sceneItemEnabled: true }).catch(() => {});
  }

  /** vinheta por cima e troca pra `to` com a tela coberta. false = sem vinheta (trocou direto) */
  async function para(to: string): Promise<boolean> {
    const obs = await obsRaw();
    const from = await currentProgramScene();
    const file = sorteia();
    if (!file || busy || !from || from === to) {
      await obs.call('SetCurrentProgramScene', { sceneName: to });
      return false;
    }
    busy = true;
    try {
      await noTopo(from);
      await noTopo(to);
      await obs.call('SetInputSettings', { inputName: SRC, inputSettings: { local_file: file, is_local_file: true, looping: false, clear_on_media_end: true } as any });
      await obs.call('TriggerMediaInputAction', { inputName: SRC, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' }).catch(() => {});
      await sleep(CUT_MS);
      await obs.call('SetCurrentProgramScene', { sceneName: to });
      console.log(`[vinheta] ${from} → ${to} (${path.basename(file)})`);
      // terminou: tira o arquivo da fonte (senão o OBS, ao abrir, tocaria a última vinheta por cima do jogo)
      setTimeout(() => { obs.call('SetInputSettings', { inputName: SRC, inputSettings: { local_file: '' } as any }).catch(() => {}); }, 7000);
      return true;
    } catch (e) {
      console.log('[vinheta] falhou, trocando direto:', (e as Error)?.message);
      await obs.call('SetCurrentProgramScene', { sceneName: to }).catch(() => {});
      return false;
    } finally {
      busy = false;
    }
  }

  /** MONTAR TUDO: a fonte da vinheta no topo da cena ao vivo e da tela de intervalo (vazia, só toca quando entra/sai do intervalo) */
  async function setup(apply: boolean, intervalo: string): Promise<string[]> {
    try {
      const live = deps.liveScene();
      if (!live) return [];
      const obs = await obsRaw();
      const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
      const alvo = [live, intervalo].filter((s) => scenes.includes(s));
      let falta = false;
      for (const sc of alvo) {
        const it = ((await obs.call('GetSceneItemList', { sceneName: sc })) as any).sceneItems as Array<{ sourceName: string }>;
        if (!it.some((i) => i.sourceName === SRC)) falta = true;
      }
      if (!apply) return falta ? [`pôr a vinheta "Show do intervalo" (com card de patrocinador) na ida/volta do intervalo`] : [];
      for (const sc of alvo) await noTopo(sc);
      if (!copias().length) gerar();
      return [`vinheta do intervalo conferida (${copias().length} versões com patrocinador)`];
    } catch (e) {
      return [`⚠ vinheta do intervalo: ${String((e as Error)?.message ?? e)}`];
    }
  }

  app.get('/api/vinheta-intervalo', (_req, res) => {
    res.json({ ok: true, original: fs.existsSync(original()), copias: copias().length, gerando, pasta: pasta() });
  });
  app.post('/api/vinheta-intervalo/gerar', (_req, res) => { gerar(); res.json({ ok: true }); });

  return { para, liveScene: deps.liveScene, setup };
}
export type VinhetaIntervalo = ReturnType<typeof registerVinhetaIntervalo>;
