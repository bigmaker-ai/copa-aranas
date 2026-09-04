import 'dotenv/config';
import OBSWebSocket from 'obs-websocket-js';

/**
 * Integração com o OBS (obs-websocket v5, embutido no OBS 28+).
 *
 * Fluxo de replay instantâneo:
 *  1. O OBS precisa estar com o **Replay Buffer LIGADO** (Configurações → Saída → Replay Buffer;
 *     e o botão "Iniciar Replay Buffer" na doca de Controles). O tamanho do buffer = duração do replay.
 *  2. `saveReplay()` → OBS grava os últimos N segundos num arquivo.
 *  3. `airReplay()` → toca primeiro a VINHETA (cena/fonte fixas — ver setup-vinheta-replay.mjs);
 *     quando ela acaba, toca o replay de verdade (aponta a Media Source, troca pra cena de replay).
 *     Se a cena da vinheta não existir, toca o replay direto (sem vinheta).
 *  4. `backToLive()` (ou automático ao terminar o vídeo do replay) → volta pra cena ao vivo.
 *
 * Config por variável de ambiente (server/.env):
 *   OBS_URL=ws://127.0.0.1:4455
 *   OBS_PASSWORD=...            (a senha do WebSocket Server no OBS)
 *   OBS_REPLAY_SCENE=REPLAY     (cena que tem a Media Source do replay)
 *   OBS_REPLAY_SOURCE=ReplayFile (nome da Media Source)
 *   OBS_VINHETA_SCENE=REPLAY-VINHETA  (cena com a vinheta que toca ANTES do replay)
 *   OBS_VINHETA_SOURCE=VinhetaFile
 *   OBS_LIVE_SCENE=             (opcional; vazio = volta pra cena que estava antes)
 */

const URL = process.env.OBS_URL ?? 'ws://127.0.0.1:4455';
const PASSWORD = process.env.OBS_PASSWORD ?? '';
const REPLAY_SCENE = process.env.OBS_REPLAY_SCENE ?? 'REPLAY';
const REPLAY_SOURCE = process.env.OBS_REPLAY_SOURCE ?? 'ReplayFile';
const VINHETA_SCENE = process.env.OBS_VINHETA_SCENE ?? 'REPLAY-VINHETA';
const VINHETA_SOURCE = process.env.OBS_VINHETA_SOURCE ?? 'VinhetaFile';
const LIVE_SCENE = process.env.OBS_LIVE_SCENE ?? '';
/** moldura de patrocínio estilo Cazé — ver PATROCINIO-OBS.md */
const SPONSOR_SCENE = process.env.OBS_SPONSOR_SCENE ?? 'JOGO + PATROCINIO';
const SPONSOR_SECONDS = Math.max(3, Number(process.env.OBS_SPONSOR_SECONDS ?? 10));

const obs = new OBSWebSocket();
let connected = false;
let connecting: Promise<void> | null = null;
let lastError = '';
let lastLiveScene = '';
let lastSavedPath = '';
let sponsorTimer: ReturnType<typeof setTimeout> | null = null;
let sponsorActive = false;
/** caminho do replay esperando a vinheta terminar pra entrar no ar */
let pendingReplayPath: string | null = null;

async function ensure(): Promise<void> {
  if (connected) return;
  if (connecting) return connecting;
  connecting = (async () => {
    try {
      await obs.connect(URL, PASSWORD || undefined);
      connected = true;
      lastError = '';
      console.log('[obs] conectado em', URL);
    } finally {
      connecting = null;
    }
  })();
  return connecting;
}

obs.on('ConnectionClosed', () => {
  if (connected) console.log('[obs] conexão caiu');
  connected = false;
});
obs.on('ConnectionError', (e) => {
  connected = false;
  lastError = String((e as Error)?.message ?? e);
});

// tenta conectar de tempos em tempos (OBS pode subir depois do server)
ensure().catch((e) => {
  lastError = String(e?.message ?? e);
});
setInterval(() => {
  ensure().catch((e) => {
    lastError = String(e?.message ?? e);
  });
}, 6000);

obs.on('MediaInputPlaybackEnded', (ev) => {
  const inputName = (ev as { inputName?: string }).inputName;
  if (inputName === VINHETA_SOURCE && pendingReplayPath) {
    // a vinheta acabou -> agora sim toca o replay de verdade
    const path = pendingReplayPath;
    pendingReplayPath = null;
    playReplayNow(path).catch(() => {});
  } else if (inputName === REPLAY_SOURCE) {
    // o replay acabou -> volta ao vivo sozinho
    backToLive().catch(() => {});
  }
});

export type ObsResult = { ok: boolean; error?: string; path?: string };

export function obsStatus() {
  return {
    connected,
    url: URL,
    replayScene: REPLAY_SCENE,
    replaySource: REPLAY_SOURCE,
    vinhetaScene: VINHETA_SCENE,
    vinhetaSource: VINHETA_SOURCE,
    lastSavedPath,
    sponsorScene: SPONSOR_SCENE,
    sponsorSeconds: SPONSOR_SECONDS,
    sponsorActive,
    error: connected ? '' : lastError,
  };
}

/**
 * Moldura de patrocínio: `on` → troca pra cena do patrocínio e volta sozinho
 * depois de OBS_SPONSOR_SECONDS. `off` → volta na hora.
 */
export async function sponsorFrame(on: boolean): Promise<ObsResult> {
  try {
    await ensure();
    if (sponsorTimer) {
      clearTimeout(sponsorTimer);
      sponsorTimer = null;
    }
    if (on) {
      const cur = await obs.call('GetCurrentProgramScene');
      const name =
        (cur as { currentProgramSceneName?: string; sceneName?: string }).currentProgramSceneName ??
        (cur as { sceneName?: string }).sceneName;
      if (name && name !== SPONSOR_SCENE) lastLiveScene = name;
      await obs.call('SetCurrentProgramScene', { sceneName: SPONSOR_SCENE });
      sponsorActive = true;
      sponsorTimer = setTimeout(() => {
        sponsorFrame(false).catch(() => {});
      }, SPONSOR_SECONDS * 1000);
      return { ok: true };
    }
    const target = LIVE_SCENE || lastLiveScene;
    if (target) await obs.call('SetCurrentProgramScene', { sceneName: target });
    sponsorActive = false;
    return { ok: true };
  } catch (e) {
    sponsorActive = false;
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

export async function saveReplay(): Promise<ObsResult> {
  try {
    await ensure();
    const st = await obs.call('GetReplayBufferStatus');
    if (!st.outputActive) {
      return { ok: false, error: 'o Replay Buffer não está ligado no OBS (doca Controles → Iniciar Replay Buffer)' };
    }
    await obs.call('SaveReplayBuffer');
    // o arquivo aparece um instante depois; busca o caminho
    await new Promise((r) => setTimeout(r, 400));
    try {
      const last = await obs.call('GetLastReplayBufferReplay');
      lastSavedPath = last.savedReplayPath ?? '';
    } catch {
      /* algumas versões demoram — segue */
    }
    return { ok: true, path: lastSavedPath };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** aponta a Media Source pro arquivo, troca pra cena de replay, dá play — o replay DE VERDADE */
async function playReplayNow(path: string): Promise<void> {
  await obs.call('SetInputSettings', {
    inputName: REPLAY_SOURCE,
    inputSettings: { local_file: path, is_local_file: true, looping: false, restart_on_activate: true },
    overlay: true,
  });
  await obs.call('SetCurrentProgramScene', { sceneName: REPLAY_SCENE });
  await obs
    .call('TriggerMediaInputAction', {
      inputName: REPLAY_SOURCE,
      mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART',
    })
    .catch(() => {});
}

export async function airReplay(): Promise<ObsResult> {
  try {
    await ensure();
    const last = await obs.call('GetLastReplayBufferReplay').catch(() => null);
    const path = last?.savedReplayPath || lastSavedPath;
    if (!path) return { ok: false, error: 'nenhum replay gravado ainda — aperte "gravar" primeiro' };
    lastSavedPath = path;

    const cur = await obs.call('GetCurrentProgramScene');
    lastLiveScene = (cur as { currentProgramSceneName?: string; sceneName?: string }).currentProgramSceneName
      ?? (cur as { sceneName?: string }).sceneName
      ?? lastLiveScene;

    // tenta tocar a vinheta primeiro (setup-vinheta-replay.mjs); se a cena não
    // existir (ex.: PC novo sem essa configuração), toca o replay direto
    pendingReplayPath = null;
    try {
      await obs.call('SetCurrentProgramScene', { sceneName: VINHETA_SCENE });
      await obs.call('TriggerMediaInputAction', {
        inputName: VINHETA_SOURCE,
        mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART',
      });
      pendingReplayPath = path;
    } catch {
      await playReplayNow(path);
    }
    return { ok: true, path };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

export async function backToLive(): Promise<ObsResult> {
  try {
    await ensure();
    pendingReplayPath = null;
    const target = LIVE_SCENE || lastLiveScene;
    if (!target) return { ok: false, error: 'não sei pra qual cena voltar — defina OBS_LIVE_SCENE no .env' };
    await obs.call('SetCurrentProgramScene', { sceneName: target });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}
