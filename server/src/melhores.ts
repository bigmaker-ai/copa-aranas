import fs from 'node:fs';
import type { Express } from 'express';
import { MARK, currentProgramScene, obsRaw } from './obs.js';

/**
 * MELHORES MOMENTOS NO AR — cena "[CA] Melhores Momentos": o vídeo gerado (1º tempo ou jogo
 * inteiro) + o overlay por cima (a MESMA fonte das outras cenas: a vinheta continua no corte).
 *  - entrada e saída com a vinheta "MELHORES MOMENTOS" (o corte acontece com a tela coberta)
 *  - selo de canto "MELHORES MOMENTOS" (o mesmo do replay) e o placar some enquanto toca
 *  - acabou o vídeo → vinheta → volta pra cena que estava no ar
 * A cena é montada/conferida pelo "MONTAR TUDO" (usa a que já existe).
 */

export const MELHORES = MARK + 'Melhores Momentos';
const VIDEO = MARK + 'Melhores momentos · vídeo';
const BG = MARK + 'Melhores momentos · fundo';
const COVER_MS = 430; // = HIGHLIGHTS_COVER_MS (overlay/src/remotion/HighlightsSting.tsx)
const LABEL = 'MELHORES MOMENTOS';

export function registerMelhores(
  app: Express,
  deps: {
    /** arquivo pronto dos melhores momentos ('1T' = 1º tempo, 'jogo' = jogo inteiro) */
    file: (which: '1T' | 'jogo') => string | undefined;
    /** o montado por último — fica carregado na cena (dá pra só transicionar no OBS) */
    latest: () => { which: '1T' | 'jogo'; file: string } | null;
    cue: (name: 'hl:enter' | 'hl:exit') => void;
    /** liga/desliga o selo de canto (o do replay) com este texto */
    badge: (on: boolean, label: string) => void;
    liveScene: () => string;
    /** status dos dois vídeos DESTE jogo (gerando % / pronto / erro) — pro app mostrar */
    status?: () => unknown;
  },
) {
  /** a fonte do overlay do jogo (placar) — a URL do :5173 que não é tela de intervalo/escalação */
  async function overlaySource(): Promise<string | undefined> {
    const obs = await obsRaw();
    const { inputs } = (await obs.call('GetInputList', { inputKind: 'browser_source' })) as unknown as { inputs: Array<{ inputName: string }> };
    for (const i of inputs) {
      try {
        const url = String(((await obs.call('GetInputSettings', { inputName: i.inputName })) as any).inputSettings?.url ?? '');
        if (/:5173\b/.test(url) && !/[?&]view=(intervalo|inicio|lineup|referee)\b/.test(url)) return i.inputName;
      } catch {
        /* ignora */
      }
    }
    return undefined;
  }

  async function setup(apply: boolean): Promise<string[]> {
    const notes: string[] = [];
    try {
      const obs = await obsRaw();
      const V = (await obs.call('GetVideoSettings')) as { baseWidth: number; baseHeight: number };
      const full = { positionX: 0, positionY: 0, alignment: 5, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: V.baseWidth, boundsHeight: V.baseHeight, boundsAlignment: 0 };
      const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
      if (!scenes.includes(MELHORES)) {
        if (!apply) return [`criar a cena "${MELHORES}" (vídeo + vinheta + selo)`];
        await obs.call('CreateScene', { sceneName: MELHORES });
        notes.push(`cena "${MELHORES}" criada`);
      }
      if (!apply) return notes;
      const items = ((await obs.call('GetSceneItemList', { sceneName: MELHORES })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
      const names = ((await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string }> }).inputs.map((i) => i.inputName);
      const put = async (name: string, kind: string, settings: Record<string, unknown>) => {
        const it = items.find((i) => i.sourceName === name);
        if (it) return it.sceneItemId;
        if (names.includes(name)) return ((await obs.call('CreateSceneItem', { sceneName: MELHORES, sourceName: name })) as any).sceneItemId as number;
        return ((await obs.call('CreateInput', { sceneName: MELHORES, inputName: name, inputKind: kind, inputSettings: settings as any })) as any).sceneItemId as number;
      };
      const bg = await put(BG, 'color_source_v3', { color: 0xff04140a, width: V.baseWidth, height: V.baseHeight });
      const vid = await put(VIDEO, 'ffmpeg_source', { is_local_file: true, looping: false, restart_on_activate: false, close_when_inactive: false });
      const order: number[] = [bg, vid];
      const ov = await overlaySource();
      if (ov) order.push(await put(ov, 'browser_source', {}));
      else notes.push(`⚠ "${MELHORES}": não achei a fonte do placar (overlay) — rode o MONTAR TUDO de novo depois de pôr o placar na cena ao vivo`);
      for (const [i, id] of order.entries()) await obs.call('SetSceneItemIndex', { sceneName: MELHORES, sceneItemId: id, sceneItemIndex: i }).catch(() => {});
      for (const id of [bg, vid]) await obs.call('SetSceneItemTransform', { sceneName: MELHORES, sceneItemId: id, sceneItemTransform: full as any }).catch(() => {});
      if (!notes.length) notes.push(`tela "${MELHORES}" conferida`);
    } catch (e) {
      notes.push(`⚠ melhores momentos: ${String((e as Error)?.message ?? e)}`);
    }
    return notes;
  }

  let onAir = false;
  let busy = false;
  let selfAt = 0; // troca de cena feita POR NÓS
  let lastProgram = '';
  let loaded = ''; // arquivo carregado na cena agora

  /** deixa o último vídeo pronto carregado (parado no começo) — o operador pode só transicionar no OBS */
  async function prime() {
    if (onAir || busy) return;
    const l = deps.latest();
    if (!l) {
      // nada pronto DESTE jogo: tira qualquer vídeo da cena (nunca fica um de jogo anterior carregado)
      if (loaded) {
        const obs = await obsRaw();
        await obs.call('SetInputSettings', { inputName: VIDEO, inputSettings: { local_file: '' } as any }).catch(() => {});
        loaded = '';
        console.log('[melhores] cena esvaziada (nenhum vídeo pronto deste jogo)');
      }
      return;
    }
    if (l.file === loaded) return;
    const obs = await obsRaw();
    const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
    if (!scenes.includes(MELHORES)) return; // o MONTAR TUDO cria
    await obs.call('SetInputSettings', { inputName: VIDEO, inputSettings: { local_file: l.file, is_local_file: true } as any });
    await obs.call('TriggerMediaInputAction', { inputName: VIDEO, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' }).catch(() => {});
    loaded = l.file;
    which = l.which;
    console.log(`[melhores] pronto na cena "${MELHORES}" — é só transicionar no OBS`);
  }
  // ao ligar: o OBS pode estar com o vídeo de um jogo anterior na cena → confere e esvazia se não for deste jogo
  setTimeout(async () => {
    try {
      const obs = await obsRaw();
      const cur = String(((await obs.call('GetInputSettings', { inputName: VIDEO })) as any).inputSettings?.local_file ?? '');
      if (cur && cur !== deps.latest()?.file) loaded = cur; // o prime() abaixo troca/esvazia
    } catch { /* OBS fechado / cena não existe */ }
  }, 4000);
  setInterval(() => prime().catch(() => {}), 3000);

  /** o operador transicionou pra cena DIRETO NO OBS: vinheta, vídeo do começo, volta sozinho no fim */
  async function manualAir() {
    if (onAir || busy || !loaded) return;
    busy = true;
    try {
      const obs = await obsRaw();
      backTo = lastProgram && lastProgram !== MELHORES ? lastProgram : deps.liveScene();
      await obs.call('TriggerMediaInputAction', { inputName: VIDEO, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' }).catch(() => {});
      deps.cue('hl:enter');
      deps.badge(true, LABEL);
      await sleep(COVER_MS);
      await obs.call('TriggerMediaInputAction', { inputName: VIDEO, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' }).catch(() => {});
      onAir = true;
      console.log('[melhores] no ar (transição feita no OBS)');
    } finally {
      busy = false;
    }
  }
  let backTo = '';
  let which: '1T' | 'jogo' = 'jogo';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function air(w: '1T' | 'jogo'): Promise<{ ok: boolean; error?: string }> {
    if (busy || onAir) return { ok: false, error: 'os melhores momentos já estão no ar' };
    const file = deps.file(w);
    if (!file || !fs.existsSync(file)) return { ok: false, error: `gere primeiro o vídeo dos melhores momentos (${w === '1T' ? '1º tempo' : 'jogo inteiro'})` };
    busy = true;
    try {
      const obs = await obsRaw();
      const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
      if (!scenes.includes(MELHORES)) await setup(true);
      if (loaded !== file) {
        await obs.call('SetInputSettings', { inputName: VIDEO, inputSettings: { local_file: file, is_local_file: true } as any });
        loaded = file;
      }
      await obs.call('TriggerMediaInputAction', { inputName: VIDEO, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' }).catch(() => {});
      const cur = await currentProgramScene();
      backTo = cur && cur !== MELHORES ? cur : deps.liveScene();
      which = w;
      // vinheta entra → com a tela coberta corta pra cena e o vídeo começa
      deps.cue('hl:enter');
      await sleep(COVER_MS);
      deps.badge(true, LABEL);
      selfAt = Date.now();
      await obs.call('SetCurrentProgramScene', { sceneName: MELHORES });
      await obs.call('TriggerMediaInputAction', { inputName: VIDEO, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' }).catch(() => {});
      onAir = true;
      console.log(`[melhores] no ar (${w === '1T' ? '1º tempo' : 'jogo'})`);
      return { ok: true };
    } catch (e) {
      deps.badge(false, 'REPLAY');
      return { ok: false, error: String((e as Error)?.message ?? e) };
    } finally {
      busy = false;
    }
  }

  async function back(): Promise<{ ok: boolean; error?: string }> {
    if (!onAir) return { ok: true };
    onAir = false;
    try {
      const obs = await obsRaw();
      deps.cue('hl:exit');
      await sleep(COVER_MS);
      selfAt = Date.now();
      await obs.call('SetCurrentProgramScene', { sceneName: backTo || deps.liveScene() });
      deps.badge(false, 'REPLAY');
      await obs.call('TriggerMediaInputAction', { inputName: VIDEO, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' }).catch(() => {});
      console.log('[melhores] fim — de volta ao vivo');
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  }

  // vídeo acabou → volta sozinho; o operador trocou a cena na mão → só desliga o selo
  let watching = false;
  setInterval(async () => {
    if (watching) return;
    try {
      const obs = await obsRaw();
      watching = true;
      obs.on('MediaInputPlaybackEnded', (ev: any) => {
        if (ev?.inputName === VIDEO && onAir) back().catch(() => {});
      });
      obs.on('CurrentProgramSceneChanged', (ev: any) => {
        const name = String(ev?.sceneName ?? '');
        const self = Date.now() - selfAt < 2500;
        if (name === MELHORES && !onAir && !busy && !self) {
          if (!loaded) {
            // não tem vídeo pronto DESTE jogo: não deixa a cena vazia no ar → volta pra de antes
            console.log('[melhores] transicionaram sem vídeo pronto — voltando');
            selfAt = Date.now();
            obs.call('SetCurrentProgramScene', { sceneName: lastProgram || deps.liveScene() }).catch(() => {});
          } else manualAir().catch(() => {});
        }
        if (onAir && !busy && name !== MELHORES) {
          onAir = false;
          deps.badge(false, 'REPLAY');
          obs.call('TriggerMediaInputAction', { inputName: VIDEO, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' }).catch(() => {});
        }
        if (name !== MELHORES) lastProgram = name;
      });
      obs.on('ConnectionClosed', () => { watching = false; });
    } catch {
      watching = false;
    }
  }, 3000);

  app.get('/api/melhores', (_req, res) => res.json({ ok: true, onAir, which, scene: MELHORES, loaded: loaded ? (which === '1T' ? '1º tempo' : 'jogo inteiro') : '', status: deps.status?.() }));
  app.post(['/api/melhores/air', '/api/highlights/air'], async (req, res) => res.json(await air(req.body?.which === '1T' ? '1T' : 'jogo')));
  app.post('/api/melhores/back', async (_req, res) => res.json(await back()));

  return { setup };
}
