import { MARK, currentProgramScene, obsBackLive, obsCutTo, obsRaw } from './obs.js';

/**
 * TAKE DO CINEGRAFISTA NO AR "COMO CÂMERA" (não como replay): o vídeo gravado entra igual à imagem
 * ao vivo da câmera do celular — em TELA CHEIA (cena "[CA] Take no ar", com o placar por cima) ou na
 * TELA DIVIDIDA (jogo + take). Sem vinheta nem barras de replay. Acabou o vídeo → volta pro jogo.
 * O replay continua mestre: com replay no ar, não entra.
 */

export const TAKE_SCENE = MARK + 'Take no ar';
export const TAKE_SOURCE = MARK + 'Take (vídeo)';

export function registerTakeAr(deps: {
  airLock: () => Promise<string | null>;
  /** tela dividida: põe/tira a fonte 'take' */
  dividida: { entrar: (f: string) => Promise<{ ok: boolean; error?: string }>; sair: () => Promise<{ ok: boolean; error?: string }>; fonte: () => string };
}) {
  let fim: ReturnType<typeof setTimeout> | null = null;

  /** cena + fonte do take (cria se faltar), com o placar por cima */
  async function garante(file: string, loop = false) {
    const obs = await obsRaw();
    const V = (await obs.call('GetVideoSettings')) as { baseWidth: number; baseHeight: number };
    const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
    const inputs = ((await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string }> }).inputs.map((i) => i.inputName);
    if (!scenes.includes(TAKE_SCENE)) await obs.call('CreateScene', { sceneName: TAKE_SCENE });
    const settings = { is_local_file: true, local_file: file, looping: loop, restart_on_activate: true, close_when_inactive: true, clear_on_media_end: false };
    if (!inputs.includes(TAKE_SOURCE)) {
      await obs.call('CreateInput', { sceneName: TAKE_SCENE, inputName: TAKE_SOURCE, inputKind: 'ffmpeg_source', inputSettings: settings as any });
    } else {
      await obs.call('SetInputSettings', { inputName: TAKE_SOURCE, inputSettings: settings as any, overlay: true });
    }
    const items = ((await obs.call('GetSceneItemList', { sceneName: TAKE_SCENE })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
    let id = items.find((i) => i.sourceName === TAKE_SOURCE)?.sceneItemId;
    if (id == null) id = (((await obs.call('CreateSceneItem', { sceneName: TAKE_SCENE, sourceName: TAKE_SOURCE })) as any).sceneItemId as number);
    await obs.call('SetSceneItemTransform', {
      sceneName: TAKE_SCENE, sceneItemId: id,
      sceneItemTransform: { positionX: 0, positionY: 0, alignment: 5, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsAlignment: 0, boundsWidth: V.baseWidth, boundsHeight: V.baseHeight } as any,
    }).catch(() => {});
    await obs.call('SetSceneItemIndex', { sceneName: TAKE_SCENE, sceneItemId: id, sceneItemIndex: 0 }).catch(() => {});
    // placar por cima (a mesma fonte do overlay da cena ao vivo)
    const ov = MARK + 'Overlay';
    if (inputs.includes(ov) && !items.some((i) => i.sourceName === ov)) await obs.call('CreateSceneItem', { sceneName: TAKE_SCENE, sourceName: ov }).catch(() => {});
  }

  /** põe o take no ar: 'cheia' (tela cheia) ou 'dividida' (jogo + take); `loop` = fica rodando até tirar */
  async function tocar(file: string, dur: number, modo: 'cheia' | 'dividida', loop = false, fonteDiv = 'take'): Promise<{ ok: boolean; error?: string; blocked?: boolean }> {
    const lock = await deps.airLock().catch(() => null);
    if (lock) return { ok: false, blocked: true, error: lock };
    try {
      await garante(file, loop);
      const obs = await obsRaw();
      if (fim) clearTimeout(fim);
      fim = null;
      modoAtual = modo;
      if (modo === 'dividida') {
        const r = await deps.dividida.entrar(fonteDiv);
        if (!r.ok) return r;
      } else {
        const r = await obsCutTo(TAKE_SCENE);
        if (!r.ok) return r;
      }
      await obs.call('TriggerMediaInputAction', { inputName: TAKE_SOURCE, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' }).catch(() => {});
      console.log(`[take] no ar (${modo}${loop ? ', em loop' : ''}): ${file}`);
      if (loop) return { ok: true }; // em loop: só sai quando tirarem (⏹ no app)
      // acabou o vídeo → volta pro jogo (se ainda estiver nele)
      fim = setTimeout(async () => {
        fim = null;
        if (modo === 'dividida') { if (deps.dividida.fonte() === fonteDiv) await deps.dividida.sair().catch(() => {}); }
        else if ((await currentProgramScene().catch(() => '')) === TAKE_SCENE) await obsBackLive().catch(() => {});
      }, Math.max(2, dur) * 1000 + 400);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  }

  let modoAtual: 'cheia' | 'dividida' = 'cheia';
  /** tira o take do ar (o loop não acaba sozinho) */
  async function sair(): Promise<{ ok: boolean; error?: string }> {
    if (fim) { clearTimeout(fim); fim = null; }
    try {
      if (['take', 'replayclip'].includes(deps.dividida.fonte())) return await deps.dividida.sair();
      if ((await currentProgramScene().catch(() => '')) === TAKE_SCENE) return await obsBackLive();
      return { ok: true };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  }

  return { tocar, sair, modo: () => modoAtual };
}
