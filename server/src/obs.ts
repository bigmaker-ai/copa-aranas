import 'dotenv/config';
import OBSWebSocket from 'obs-websocket-js';

/**
 * Integração com o OBS (obs-websocket v5, embutido no OBS 28+).
 *
 * Fluxo de replay instantâneo:
 *  1. O OBS precisa estar com o **Replay Buffer LIGADO** (Configurações → Saída → Replay Buffer;
 *     e o botão "Iniciar Replay Buffer" na doca de Controles). O tamanho do buffer = duração do replay.
 *  2. `saveReplay()` → OBS grava os últimos N segundos num arquivo.
 *  3. `airReplay()` → aponta a Media Source pro arquivo, troca pra cena de replay, dá play.
 *  4. `backToLive()` (ou automático ao terminar o vídeo) → volta pra cena ao vivo.
 *
 * Config por variável de ambiente (server/.env):
 *   OBS_URL=ws://127.0.0.1:4455
 *   OBS_PASSWORD=...            (a senha do WebSocket Server no OBS)
 *   OBS_REPLAY_SCENE=REPLAY     (cena que tem a Media Source do replay)
 *   OBS_REPLAY_SOURCE=ReplayFile (nome da Media Source)
 *   OBS_LIVE_SCENE=             (opcional; vazio = volta pra cena que estava antes)
 */

const URL = process.env.OBS_URL ?? 'ws://127.0.0.1:4455';
const PASSWORD = process.env.OBS_PASSWORD ?? '';
const REPLAY_SCENE = process.env.OBS_REPLAY_SCENE ?? 'REPLAY';
const REPLAY_SOURCE = process.env.OBS_REPLAY_SOURCE ?? 'ReplayFile';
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

// volta ao vivo sozinho quando o replay termina
obs.on('MediaInputPlaybackEnded', (ev) => {
  if ((ev as { inputName?: string }).inputName === REPLAY_SOURCE) {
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
    return { ok: true, path };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

export async function backToLive(): Promise<ObsResult> {
  try {
    await ensure();
    const target = LIVE_SCENE || lastLiveScene;
    if (!target) return { ok: false, error: 'não sei pra qual cena voltar — defina OBS_LIVE_SCENE no .env' };
    await obs.call('SetCurrentProgramScene', { sceneName: target });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}
