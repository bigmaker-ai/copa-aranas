import { MARK, obsRaw } from './obs.js';

/**
 * ÁUDIO NAS CENAS DE REPLAY — replay não leva o som do vídeo (era o som do lance, com o narrador
 * de alguns segundos atrás): fica só o áudio AO VIVO da cena principal (microfone/mesa).
 *  - muta as fontes de vídeo das cenas de replay (arquivo do replay, Replay Studio, melhores momentos)
 *  - as fontes de áudio da cena principal (ex.: a câmera da ATEM, que traz o som da mesa) entram nas
 *    cenas de replay fora da tela (invisíveis): o som ao vivo continua durante o replay
 *  - o overlay (placar) passa o som dele pro OBS (efeitos sonoros das animações)
 * O "Mic/Aux" global do OBS já toca em todas as cenas.
 */

const REPLAY_SCENE = /replay|melhores momentos/i;
const VIDEO_KINDS = /ffmpeg_source|vlc_source|browser_source/;
const AUDIO_KINDS = /dshow_input|wasapi_input_capture|wasapi_output_capture|decklink|av_capture|coreaudio/;

export async function replayAudioSetup(apply: boolean, liveScene: string): Promise<string[]> {
  const notes: string[] = [];
  try {
    const obs = await obsRaw();
    const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
    const replayScenes = scenes.filter((s) => REPLAY_SCENE.test(s) && s !== liveScene);
    const kinds = new Map(((await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string; inputKind: string }> }).inputs.map((i) => [i.inputName, i.inputKind]));
    const url = async (n: string) => {
      try { return String(((await obs.call('GetInputSettings', { inputName: n })) as any).inputSettings?.url ?? ''); } catch { return ''; }
    };
    const isOverlay = async (n: string) => kinds.get(n) === 'browser_source' && /:5173\b/.test(await url(n));
    const hasAudio = async (n: string) => { try { await obs.call('GetInputMute', { inputName: n }); return true; } catch { return false; } };

    // fontes de áudio da cena principal (as que não são globais)
    const liveAudio: string[] = [];
    if (scenes.includes(liveScene)) {
      const items = ((await obs.call('GetSceneItemList', { sceneName: liveScene })) as any).sceneItems as Array<{ sourceName: string; inputKind?: string }>;
      for (const it of items) if (AUDIO_KINDS.test(it.inputKind ?? kinds.get(it.sourceName) ?? '') && (await hasAudio(it.sourceName))) liveAudio.push(it.sourceName);
    }

    let muted = 0, added = 0;
    for (const sc of replayScenes) {
      const items = ((await obs.call('GetSceneItemList', { sceneName: sc })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number; inputKind?: string }>;
      for (const it of items) {
        const k = it.inputKind ?? kinds.get(it.sourceName) ?? '';
        // a música (hino/copa/jogo) continua tocando no replay: não muta
        if (!VIDEO_KINDS.test(k) || it.sourceName.startsWith(MARK + 'Música') || (await isOverlay(it.sourceName))) continue;
        const m = ((await obs.call('GetInputMute', { inputName: it.sourceName }).catch(() => null)) as { inputMuted: boolean } | null);
        if (!m || m.inputMuted) continue;
        if (!apply) { notes.push(`tirar o som do vídeo "${it.sourceName}" (replay só com o áudio ao vivo)`); continue; }
        await obs.call('SetInputMute', { inputName: it.sourceName, inputMuted: true });
        muted++;
      }
      for (const a of liveAudio) {
        if (items.some((i) => i.sourceName === a)) continue;
        if (!apply) { notes.push(`levar o áudio ao vivo ("${a}") pra cena "${sc}"`); continue; }
        const id = ((await obs.call('CreateSceneItem', { sceneName: sc, sourceName: a })) as any).sceneItemId as number;
        // fora da tela e minúscula: só o som aparece
        await obs.call('SetSceneItemTransform', { sceneName: sc, sceneItemId: id, sceneItemTransform: { positionX: -400, positionY: -400, boundsType: 'OBS_BOUNDS_STRETCH', boundsWidth: 2, boundsHeight: 2, alignment: 5 } as any }).catch(() => {});
        await obs.call('SetSceneItemIndex', { sceneName: sc, sceneItemId: id, sceneItemIndex: 0 }).catch(() => {});
        added++;
      }
    }
    // o overlay manda o som (efeitos das animações) pro OBS
    for (const [n] of kinds) {
      if (!(await isOverlay(n))) continue;
      const st = ((await obs.call('GetInputSettings', { inputName: n })) as any).inputSettings ?? {};
      if (/[?&]view=(intervalo|inicio)\b/.test(String(st.url ?? '')) || st.reroute_audio === true) continue;
      if (!apply) { notes.push(`deixar o som do overlay "${n}" ir pro OBS (efeitos das animações)`); continue; }
      await obs.call('SetInputSettings', { inputName: n, inputSettings: { reroute_audio: true } as any }).catch(() => {});
    }
    if (apply && (muted || added)) notes.push(`replay sem o som do vídeo: ${muted} fonte(s) mutada(s)${added ? `, áudio ao vivo levado pra ${added} cena(s)` : ''}`);
    else if (apply) notes.push('áudio das cenas de replay conferido (só o som ao vivo)');
  } catch (e) {
    notes.push(`⚠ áudio do replay: ${String((e as Error)?.message ?? e)}`);
  }
  return notes;
}

export { MARK };
