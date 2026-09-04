/**
 * Cria a cena/fonte da VINHETA de replay no OBS (roda com o OBS aberto):
 *   cena "REPLAY-VINHETA" -> Media Source "VinhetaFile" apontando pro .webm.
 *
 * server/src/obs.ts: airReplay() toca essa vinheta primeiro; quando ela acaba
 * (evento MediaInputPlaybackEnded), toca o replay de verdade na cena REPLAY.
 *
 * Rode:  node server/setup-vinheta-replay.mjs
 */
import 'dotenv/config';
import fs from 'node:fs';
import OBSWebSocket from 'obs-websocket-js';

const SCENE = process.env.OBS_VINHETA_SCENE || 'REPLAY-VINHETA';
const SOURCE = process.env.OBS_VINHETA_SOURCE || 'VinhetaFile';
const FILE =
  process.env.OBS_VINHETA_PATH ||
  'D:/Freelas/03 - Copa Aranãs/00 - Arquivos/06 - Vinhetas transmissão/Replay-Vinheta.webm';

if (!fs.existsSync(FILE)) {
  console.error('Arquivo não encontrado:', FILE);
  process.exit(1);
}

const obs = new OBSWebSocket();
await obs.connect(process.env.OBS_URL, process.env.OBS_PASSWORD);

const { scenes } = await obs.call('GetSceneList');
if (!scenes.some((s) => s.sceneName === SCENE)) {
  await obs.call('CreateScene', { sceneName: SCENE });
  console.log(`cena "${SCENE}" criada`);
} else {
  console.log(`cena "${SCENE}" já existia`);
}

const { inputs } = await obs.call('GetInputList');
if (inputs.some((i) => i.inputName === SOURCE)) {
  await obs.call('RemoveInput', { inputName: SOURCE });
  await new Promise((r) => setTimeout(r, 300));
}
await obs.call('CreateInput', {
  sceneName: SCENE,
  inputName: SOURCE,
  inputKind: 'ffmpeg_source',
  inputSettings: {
    local_file: FILE,
    is_local_file: true,
    looping: false,
    restart_on_activate: true,
  },
  sceneItemEnabled: true,
});
console.log(`fonte "${SOURCE}" -> ${FILE}`);

// deixa a fonte preenchendo a tela (16:9 dentro do canvas)
const { sceneItemId } = await obs
  .call('GetSceneItemList', { sceneName: SCENE })
  .then((r) => r.sceneItems.find((i) => i.sourceName === SOURCE));
const V = await obs.call('GetVideoSettings');
await obs.call('SetSceneItemTransform', {
  sceneName: SCENE,
  sceneItemId,
  sceneItemTransform: {
    positionX: 0,
    positionY: 0,
    boundsType: 'OBS_BOUNDS_SCALE_INNER',
    boundsAlignment: 0,
    boundsWidth: V.baseWidth,
    boundsHeight: V.baseHeight,
  },
});

console.log('\nOK — cena de vinheta pronta.');
await obs.disconnect();
