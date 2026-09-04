import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import OBSWebSocket from 'obs-websocket-js';

const SRC_ART = 'D:/Freelas/03 - Copa Aranãs/00 - Arquivos/02 - Patrocinadores/artes lado tela';
const DST_ART = 'D:/Freelas/03 - Copa Aranãs/00 - Arquivos/02 - Patrocinadores/molduras-patrocinio';

// janela do jogo — grande o suficiente pra cobrir a janela verde de QUALQUER arte
const GAME = { x: 60, y: 45, w: 1500, h: 844 };
const SCENE = 'JOGO + PATROCINIO';
const SLIDES = 'PATROCINIO-SLIDES';
const SLIDE_MS = 10000;

// 1. copia só os PNG pra uma pasta limpa
fs.mkdirSync(DST_ART, { recursive: true });
for (const f of fs.readdirSync(DST_ART)) fs.unlinkSync(path.join(DST_ART, f));
let n = 0;
for (const f of fs.readdirSync(SRC_ART)) {
  if (/\.png$/i.test(f)) { fs.copyFileSync(path.join(SRC_ART, f), path.join(DST_ART, f)); n++; }
}
console.log(`${n} artes -> ${DST_ART}`);

const obs = new OBSWebSocket();
await obs.connect(process.env.OBS_URL, process.env.OBS_PASSWORD);
const V = await obs.call('GetVideoSettings');
console.log('canvas', V.baseWidth, V.baseHeight);

// lê a cena de origem
const LIVE = process.env.OBS_LIVE_SCENE || 'Cena';
const src = await obs.call('GetSceneItemList', { sceneName: LIVE });
console.log('\nfontes da cena', LIVE + ':');
for (const it of src.sceneItems) console.log('  -', it.sourceName, `(${it.inputKind})`);

// 2. cria a cena (ou limpa se já existir)
const { scenes } = await obs.call('GetSceneList');
if (scenes.some((s) => s.sceneName === SCENE)) {
  const cur = await obs.call('GetSceneItemList', { sceneName: SCENE });
  for (const it of cur.sceneItems) await obs.call('RemoveSceneItem', { sceneName: SCENE, sceneItemId: it.sceneItemId });
  console.log(`\ncena "${SCENE}" já existia — limpei`);
} else {
  await obs.call('CreateScene', { sceneName: SCENE });
  console.log(`\ncena "${SCENE}" criada`);
}

// 3. reconstrói a pilha na ordem: fundo → SLIDESHOW → jogo → overlay
//    (o jogo fica POR CIMA da arte, cobrindo a janela verde; as bordas da
//     arte aparecem em volta)
const isBg = (k) => k === 'color_source_v3' || k === 'color_source' || k === 'image_source';
const isGame = (k) => k === 'dshow_input' || k === 'game_capture' || k === 'window_capture';
const isBrowser = (k) => k === 'browser_source';

const winTransform = {
  positionX: GAME.x,
  positionY: GAME.y,
  boundsType: 'OBS_BOUNDS_SCALE_INNER',
  boundsAlignment: 0,
  boundsWidth: GAME.w,
  boundsHeight: GAME.h,
};

async function addExisting(sourceName, transform) {
  const { sceneItemId } = await obs.call('CreateSceneItem', { sceneName: SCENE, sourceName, sceneItemEnabled: true });
  if (transform) await obs.call('SetSceneItemTransform', { sceneName: SCENE, sceneItemId, sceneItemTransform: transform });
  return sceneItemId;
}

const bg = src.sceneItems.filter((i) => isBg(i.inputKind));
const game = src.sceneItems.filter((i) => isGame(i.inputKind));
const browsers = src.sceneItems.filter((i) => isBrowser(i.inputKind));
const others = src.sceneItems.filter((i) => !isBg(i.inputKind) && !isGame(i.inputKind) && !isBrowser(i.inputKind));

for (const it of bg) { await addExisting(it.sourceName); console.log(`  ${it.sourceName} -> fundo`); }

// 4. slideshow das artes (logo acima do fundo)
const slidesExist = await obs.call('GetInputList').then((r) => r.inputs.some((i) => i.inputName === SLIDES));
if (slidesExist) await obs.call('RemoveInput', { inputName: SLIDES });
await obs.call('CreateInput', {
  sceneName: SCENE,
  inputName: SLIDES,
  inputKind: 'slideshow_v2',
  inputSettings: {
    files: fs.readdirSync(DST_ART).map((f) => ({ value: path.join(DST_ART, f).replace(/\\/g, '/') })),
    slide_time: SLIDE_MS,
    transition: 'fade',
    transition_speed: 700,
    loop: true,
    randomize: false,
  },
  sceneItemEnabled: true,
});
console.log(`  ${SLIDES} -> arte (${SLIDE_MS / 1000}s cada)`);

for (const it of others) { await addExisting(it.sourceName); console.log(`  ${it.sourceName} -> tela cheia`); }
for (const it of game) { await addExisting(it.sourceName, winTransform); console.log(`  ${it.sourceName} -> JANELA ${GAME.w}x${GAME.h} @ ${GAME.x},${GAME.y}`); }
for (const it of browsers) { await addExisting(it.sourceName, winTransform); console.log(`  ${it.sourceName} -> janela`); }

// 5. transição Move — obs-websocket não cria transição; o cliente faz 1 clique na UI
console.log('\n>>> Falta na UI do OBS: caixa de transicoes -> + -> Move -> nome "Patrocinio"');
console.log('>>> Guia completo: PATROCINIO-OBS.md');

await obs.disconnect();
console.log('\nOK');
