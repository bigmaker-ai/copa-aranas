import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import OBSWebSocket from 'obs-websocket-js';
import { loadSettings, onSettingsChange, updateSettings, type CamConfig } from './settings.js';

export type { CamConfig };

/**
 * Integração com o OBS (obs-websocket v5, embutido no OBS 28+).
 *
 * ─── Replay instantâneo (programa) ───────────────────────────────────────────
 *  1. O OBS precisa estar com o **Replay Buffer LIGADO** (Configurações → Saída → Replay
 *     Buffer; e "Iniciar Replay Buffer" na doca de Controles). O tamanho do buffer = duração.
 *  2. `saveReplay()` → OBS grava os últimos N segundos num arquivo (vira um "take").
 *  3. `airTakes([arquivos], speed)` → toca a VINHETA e emenda os takes em sequência.
 *       - `speed`: 100 = normal · 50 = câmera lenta ½x · 25 = ¼x (campo speed_percent da Media Source).
 *       - quando um take acaba, entra o próximo (com um wipe rápido); no fim, volta ao vivo.
 *  4. `backToLive()` (ou automático) → volta pra cena ao vivo.
 *
 * ─── Câmeras independentes (ex: cinegrafista com o celular) ──────────────────
 *  Precisa do plugin **obs-source-record** (https://github.com/exeldro/obs-source-record).
 *  Cada câmera é uma fonte do OBS com um filtro "Source Record" (nome em settings.camFilter,
 *  padrão "Gravar", modo "Sempre", começa DESLIGADO). `camRecord(id, true/false)` liga/
 *  desliga o filtro → o plugin grava/fecha um arquivo. `ensureCamFilters()` cria os filtros
 *  (o painel chama isso). As câmeras se configuram pelo PAINEL.bat. Ver REPLAY-CAMERAS.md.
 *
 * Conexão do OBS + câmeras + cenas/estilos de replay vêm de settings.ts (editável ao vivo
 * pelo PAINEL.bat). O `.env` (OBS_REPLAY_SCENE, OBS_VINHETA_*, OBS_LIVE_SCENE) só semeia
 * a config na primeira vez. Sobra por env:
 *   OBS_CAM_DIR=       (pasta onde o Source Record salva; vazio = pasta de gravação do OBS)
 *   OBS_SPONSOR_SCENE= / OBS_SPONSOR_SECONDS=   (moldura de patrocínio)
 */

/** moldura de patrocínio estilo Cazé — ver PATROCINIO-OBS.md */
const SPONSOR_SCENE = process.env.OBS_SPONSOR_SCENE ?? 'JOGO + PATROCINIO';
const SPONSOR_SECONDS = Math.max(3, Number(process.env.OBS_SPONSOR_SECONDS ?? 10));
const CAM_DIR_ENV = process.env.OBS_CAM_DIR ?? '';

/** conexão + câmeras + cenas de replay vêm do settings.ts (editável ao vivo pelo painel) */
const obsUrl = () => loadSettings().obs.url || 'ws://127.0.0.1:4455';
const obsPassword = () => loadSettings().obs.password;
const camFilterName = () => loadSettings().camFilter || 'Gravar';
const vinhetaScene = () => loadSettings().replay.vinhetaScene;
const vinhetaSource = () => loadSettings().replay.vinhetaSource;
const liveSceneCfg = () => loadSettings().replay.liveScene;
function replayTarget(id?: string) {
  const ts = loadSettings().replay.targets;
  return ts.find((t) => t.id === id) ?? ts[0];
}

const obs = new OBSWebSocket();
let connected = false;
let connecting: Promise<void> | null = null;
let lastError = '';
let lastLiveScene = '';
let lastSavedPath = '';
let sponsorTimer: ReturnType<typeof setTimeout> | null = null;
let sponsorActive = false;

/**
 * Um passo já resolvido pra tocar: um vídeo (take/programa) ou uma cena que segura N segundos.
 */
export type PlayStep =
  | {
      kind: 'video';
      path: string;
      speed: number;
      takeId: string | null;
      maxMs?: number;
      /** cena/fonte próprias deste passo (vazio = a padrão do replay/sequência) */
      scene?: string;
      source?: string;
    }
  | { kind: 'scene'; scene: string; seconds: number };

/**
 * Sequência de replay em andamento. `steps` = passos resolvidos; `idx` = o atual;
 * `playScene`/`playSource` = onde os passos de vídeo tocam. `sceneTimer` = timer do
 * passo de cena atual. `pendingAfterVinheta` = esperando a vinheta acabar pro passo 0.
 */
let queue:
  | {
      steps: PlayStep[];
      idx: number;
      playScene: string;
      playSource: string;
      pendingAfterVinheta: boolean;
      sceneTimer: ReturnType<typeof setTimeout> | null;
      /** epoch ms em que o passo atual começou — ignora "ended" fantasma da troca de arquivo */
      stepStartedAt: number;
    }
  | null = null;

/** estado do REC de cada câmera independente */
const camState = new Map<string, { recording: boolean; startedAt: number }>();

/** Eventos pro index.ts reagir (patch de estado + cues no overlay). */
export const obsEvents = new EventEmitter();
// 'seam'  -> trocou de take dentro do mesmo replay (wipe curto)
// 'live'  -> replay terminou / cortou -> voltou ao vivo (desliga o selo)

/** chamados a cada conexão nova com o OBS (OBS aberto/reaberto, servidor reiniciado) */
const aoConectar: Array<() => void> = [];
export function onObsConectado(cb: () => void) { aoConectar.push(cb); }
async function ensure(): Promise<void> {
  if (connected) return;
  if (connecting) return connecting;
  connecting = (async () => {
    try {
      await obs.connect(obsUrl(), obsPassword() || undefined);
      connected = true;
      lastError = '';
      console.log('[obs] conectado em', obsUrl());
      for (const cb of aoConectar) { try { cb(); } catch { /* */ } }
    } finally {
      connecting = null;
    }
  })();
  return connecting;
}

/** acesso direto ao OBS pra módulos que montam suas próprias cenas (ex.: patrocínio) */
export async function obsRaw(): Promise<OBSWebSocket> {
  await ensure();
  return obs;
}

/** força reconectar (usado quando o operador troca URL/senha no painel) */
export async function reconnectObs(): Promise<{ connected: boolean; error: string }> {
  connected = false;
  connecting = null;
  try {
    await obs.disconnect();
  } catch {
    /* já estava fora */
  }
  try {
    await ensure();
  } catch (e) {
    lastError = String((e as Error)?.message ?? e);
  }
  return { connected, error: connected ? '' : lastError };
}

// se a URL/senha do OBS mudar (painel), reconecta na hora (mudança só de câmera não mexe)
let lastObsKey = `${obsUrl()}${obsPassword()}`;
onSettingsChange((s) => {
  const key = `${s.obs.url}${s.obs.password}`;
  if (key === lastObsKey) return;
  lastObsKey = key;
  reconnectObs().catch(() => {});
});

/* cena no ar guardada pelos AVISOS do OBS. Perguntar toda hora (GetCurrentProgramScene) já derrubou o
   obs-websocket 2× (09/10 e 12/10) — e nunca perguntar enquanto a coleção de cenas está trocando */
let progCache = '';
let progAt = 0;
let colecaoMudando = false;
obs.on('CurrentProgramSceneChanged', (ev) => { progCache = (ev as { sceneName: string }).sceneName; progAt = Date.now(); });
obs.on('CurrentSceneCollectionChanging', () => { colecaoMudando = true; progCache = ''; progAt = 0; });
obs.on('CurrentSceneCollectionChanged', () => { colecaoMudando = false; progAt = 0; });
obs.on('ConnectionClosed', () => { progAt = 0; colecaoMudando = false; });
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

/** fonte de vídeo efetiva do passo atual (o take pode ter fonte própria) */
function stepSource(): string {
  if (!queue) return '';
  const s = queue.steps[queue.idx];
  return (s?.kind === 'video' && s.source) || queue.playSource;
}

obs.on('MediaInputPlaybackEnded', (ev) => {
  const inputName = (ev as { inputName?: string }).inputName;
  if (inputName === vinhetaSource() && queue?.pendingAfterVinheta) {
    queue.pendingAfterVinheta = false;
    playStep(0).catch(() => {});
  } else if (queue && inputName === stepSource() && queue.steps[queue.idx]?.kind === 'video') {
    // ignora o "ended" fantasma que o OBS dispara na troca de arquivo da Media Source
    if (Date.now() - queue.stepStartedAt < 900) return;
    advanceQueue().catch(() => {});
  }
});

export type ObsResult = { ok: boolean; error?: string; path?: string };

/** só as câmeras marcadas como "pode gravar" (a doca / o /cam usam esta lista) */
export function obsCams(): Array<CamConfig & { recording: boolean }> {
  return loadSettings()
    .cams.filter((c) => c.enabled !== false)
    .map((c) => ({ ...c, recording: !!camState.get(c.id)?.recording }));
}

export function obsStatus() {
  const rep = loadSettings().replay;
  return {
    connected,
    url: obsUrl(),
    camFilter: camFilterName(),
    replayTargets: rep.targets,
    replaySequences: rep.sequences.map((s) => ({ id: s.id, name: s.name })),
    vinhetaScene: rep.vinhetaScene,
    vinhetaSource: rep.vinhetaSource,
    lastSavedPath,
    sponsorScene: SPONSOR_SCENE,
    sponsorSeconds: SPONSOR_SECONDS,
    sponsorActive,
    cams: obsCams(),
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
    const target = liveSceneCfg() || lastLiveScene;
    if (target) await obs.call('SetCurrentProgramScene', { sceneName: target });
    sponsorActive = false;
    return { ok: true };
  } catch (e) {
    sponsorActive = false;
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** o OBS avisa quando termina de salvar um replay — o caminho vem certinho aqui */
obs.on('ReplayBufferSaved', (ev) => {
  const p = (ev as { savedReplayPath?: string }).savedReplayPath;
  if (p) lastSavedPath = p;
});

export async function saveReplay(): Promise<ObsResult> {
  try {
    await ensure();
    const st = await obs.call('GetReplayBufferStatus');
    if (!st.outputActive) {
      return { ok: false, error: 'o Replay Buffer não está ligado no OBS (doca Controles → Iniciar Replay Buffer)' };
    }
    const before = lastSavedPath;
    await obs.call('SaveReplayBuffer');
    // espera o OBS TERMINAR de salvar (evento ReplayBufferSaved -> lastSavedPath muda).
    // sem isso, "GetLastReplayBufferReplay" devolve o replay ANTERIOR.
    for (let i = 0; i < 30 && lastSavedPath === before; i++) {
      await new Promise((r) => setTimeout(r, 120));
    }
    if (lastSavedPath === before) {
      // fallback: alguns builds não mandam o evento — pergunta e torce
      try {
        const last = await obs.call('GetLastReplayBufferReplay');
        if (last.savedReplayPath) lastSavedPath = last.savedReplayPath;
      } catch {
        /* segue */
      }
    }
    const fresh = lastSavedPath !== before ? lastSavedPath : '';
    return { ok: true, path: fresh };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** toca o passo `idx`: um vídeo (Media Source) ou uma cena que segura N segundos */
async function playStep(idx: number): Promise<void> {
  if (!queue) return;
  const step = queue.steps[idx];
  if (!step) return;
  console.log(
    `[replay] passo ${idx + 1}/${queue.steps.length}:`,
    step.kind === 'video' ? `vídeo (${step.path.split(/[\\/]/).pop()})` : `cena "${step.scene}" ${step.seconds}s`,
  );
  queue.stepStartedAt = Date.now();
  if (queue.sceneTimer) {
    clearTimeout(queue.sceneTimer);
    queue.sceneTimer = null;
  }
  if (step.kind === 'scene') {
    await obs.call('SetCurrentProgramScene', { sceneName: step.scene });
    queue.sceneTimer = setTimeout(() => {
      advanceQueue().catch(() => {});
    }, Math.max(1, step.seconds) * 1000);
    return;
  }
  const scene = step.scene || queue.playScene;
  const source = step.source || queue.playSource;
  await obs.call('SetInputSettings', {
    inputName: source,
    inputSettings: {
      local_file: step.path,
      is_local_file: true,
      looping: false,
      restart_on_activate: true,
      // câmera lenta: 100 = normal, 50 = ½x, 25 = ¼x (OBS aceita 25–200)
      speed_percent: Math.max(25, Math.min(200, Math.round(step.speed))),
    },
    overlay: true,
  });
  await obs.call('SetCurrentProgramScene', { sceneName: scene });
  await obs
    .call('TriggerMediaInputAction', {
      inputName: source,
      mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART',
    })
    .catch(() => {});
  // passo de vídeo com tempo máximo (sequências) — avança mesmo se o vídeo for mais longo
  if (step.maxMs && step.maxMs > 0) {
    queue.sceneTimer = setTimeout(() => {
      advanceQueue().catch(() => {});
    }, step.maxMs);
  }
}

/** passa pro próximo passo (ou volta ao vivo se acabou) */
async function advanceQueue(): Promise<void> {
  if (!queue) return;
  if (queue.sceneTimer) {
    clearTimeout(queue.sceneTimer);
    queue.sceneTimer = null;
  }
  const next = queue.idx + 1;
  if (next >= queue.steps.length) {
    queue = null;
    await backToLive();
    return;
  }
  queue.idx = next;
  const step = queue.steps[next];
  obsEvents.emit('seam', step.kind === 'video' ? step.takeId : null);
  await playStep(next);
}

/**
 * Toca uma sequência de passos já resolvidos, em ordem, avançando sozinho.
 * @param playScene  cena do OBS onde os passos de VÍDEO tocam
 * @param playSource Media Source dentro dela
 * @param wantVinheta toca a vinheta antes do passo 0?
 */
export async function airSteps(
  steps: PlayStep[],
  playScene: string,
  playSource: string,
  wantVinheta: boolean,
): Promise<ObsResult> {
  try {
    await ensure();
    if (steps.length === 0) {
      return { ok: false, error: 'nada pra tocar — grave um replay ou uma câmera primeiro' };
    }

    const cur = await obs.call('GetCurrentProgramScene');
    lastLiveScene =
      (cur as { currentProgramSceneName?: string; sceneName?: string }).currentProgramSceneName ??
      (cur as { sceneName?: string }).sceneName ??
      lastLiveScene;

    if (queue?.sceneTimer) clearTimeout(queue.sceneTimer);
    queue = {
      steps,
      idx: 0,
      playScene,
      playSource,
      pendingAfterVinheta: false,
      sceneTimer: null,
      stepStartedAt: Date.now(),
    };

    const firstVideo = steps.find((s): s is Extract<PlayStep, { kind: 'video' }> => s.kind === 'video');
    if (firstVideo) lastSavedPath = firstVideo.path;

    if (wantVinheta) {
      try {
        await obs.call('SetCurrentProgramScene', { sceneName: vinhetaScene() });
        await obs.call('TriggerMediaInputAction', {
          inputName: vinhetaSource(),
          mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART',
        });
        queue.pendingAfterVinheta = true;
      } catch {
        await playStep(0);
      }
    } else {
      await playStep(0);
    }
    return { ok: true, path: firstVideo?.path };
  } catch (e) {
    queue = null;
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/**
 * Estilo de replay: toca take(s) numa cena/velocidade (ReplayTarget). Chama o motor de passos.
 */
export async function airTakes(
  paths: string[],
  speedIn?: number,
  ids: string[] = [],
  targetId?: string,
): Promise<ObsResult> {
  const list = paths.filter(Boolean);
  if (list.length === 0) {
    return { ok: false, error: 'nenhum take pra tocar — grave um replay ou uma câmera primeiro' };
  }
  const rep = loadSettings().replay;
  const t = replayTarget(targetId);
  if (!t) return { ok: false, error: 'nenhum estilo de replay configurado no painel' };
  const speed = speedIn && speedIn > 0 ? speedIn : t.speed;
  const steps: PlayStep[] = list.map((path, i) => ({
    kind: 'video',
    path,
    speed,
    takeId: ids[i] ?? null,
  }));
  return airSteps(steps, rep.playScene, rep.playSource, t.vinheta);
}

/** compat: toca o último replay gravado */
export async function airReplay(speed?: number): Promise<ObsResult> {
  try {
    await ensure();
    const last = await obs.call('GetLastReplayBufferReplay').catch(() => null);
    const path = last?.savedReplayPath || lastSavedPath;
    if (!path) return { ok: false, error: 'nenhum replay gravado ainda — aperte "gravar" primeiro' };
    return airTakes([path], speed);
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

export async function backToLive(): Promise<ObsResult> {
  try {
    await ensure();
    if (queue?.sceneTimer) clearTimeout(queue.sceneTimer);
    queue = null;
    const target = liveSceneCfg() || lastLiveScene;
    if (!target) return { ok: false, error: 'não sei pra qual cena voltar — defina a "cena ao vivo" no painel' };
    await obs.call('SetCurrentProgramScene', { sceneName: target });
    obsEvents.emit('live');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/* ───── operar o replay AO VIVO (pausar, câmera lenta na hora, avançar/voltar) ───── */

/** a Media Source do passo de vídeo que está no ar agora, ou null */
function liveVideoSource(): string | null {
  if (!queue) return null;
  return queue.steps[queue.idx]?.kind === 'video' ? stepSource() : null;
}

export async function replayPause(pause: boolean): Promise<ObsResult> {
  const src = liveVideoSource();
  if (!src) return { ok: false, error: 'nenhum replay tocando agora' };
  try {
    await ensure();
    await obs.call('TriggerMediaInputAction', {
      inputName: src,
      mediaAction: pause
        ? 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE'
        : 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY',
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** pula pra `toMs` (absoluto) ou desloca `offsetMs` (relativo, pode ser negativo) */
export async function replaySeek(toMs?: number, offsetMs?: number): Promise<ObsResult> {
  const src = liveVideoSource();
  if (!src) return { ok: false, error: 'nenhum replay tocando agora' };
  try {
    await ensure();
    if (typeof toMs === 'number') {
      await obs.call('SetMediaInputCursor', {
        inputName: src,
        mediaCursor: Math.max(0, Math.round(toMs)),
      });
    } else if (typeof offsetMs === 'number') {
      await obs.call('OffsetMediaInputCursor', {
        inputName: src,
        mediaCursorOffset: Math.round(offsetMs),
      });
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/**
 * Muda a velocidade do replay no ar. O OBS **recarrega a mídia** (o lance recomeça),
 * então: emite o wipe pra cobrir, tenta voltar pra ~onde estava, e segue tocando.
 * Se a posição não "colar" (limitação do OBS), o lance recomeça devagar — o operador
 * usa a barra pra pular pra frente.
 */
export async function replaySpeed(speed: number): Promise<ObsResult> {
  const src = liveVideoSource();
  if (!src) return { ok: false, error: 'nenhum replay tocando agora' };
  const pct = Math.max(25, Math.min(200, Math.round(speed)));
  try {
    await ensure();
    obsEvents.emit('seam', null); // wipe cobre o pisca do reload
    if (queue) queue.stepStartedAt = Date.now(); // ignora o "ended" fantasma

    let cursor = 0;
    try {
      const st = (await obs.call('GetMediaInputStatus', { inputName: src })) as {
        mediaCursor?: number;
      };
      cursor = st.mediaCursor ?? 0;
    } catch {
      /* segue */
    }

    await obs.call('SetInputSettings', {
      inputName: src,
      inputSettings: { speed_percent: pct },
      overlay: true,
    });

    // best-effort: depois do reload, tenta voltar pra onde estava (algumas vezes)
    if (cursor > 500) {
      (async () => {
        for (let i = 0; i < 5; i++) {
          await new Promise((r) => setTimeout(r, 150));
          await obs
            .call('SetMediaInputCursor', { inputName: src, mediaCursor: cursor })
            .catch(() => {});
        }
      })();
    }

    if (queue) {
      const step = queue.steps[queue.idx];
      if (step?.kind === 'video') step.speed = pct;
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** raio-x da sequência/replay pra depurar */
export async function replayDebug() {
  let currentScene = '';
  let mediaState = '';
  let mediaCursor = 0;
  let mediaDuration = 0;
  try {
    await ensure();
    const cur = (await obs.call('GetCurrentProgramScene')) as {
      currentProgramSceneName?: string;
      sceneName?: string;
    };
    currentScene = cur.currentProgramSceneName ?? cur.sceneName ?? '';
    if (queue) {
      const st = (await obs.call('GetMediaInputStatus', { inputName: stepSource() })) as {
        mediaState?: string;
        mediaCursor?: number;
        mediaDuration?: number;
      };
      mediaState = st.mediaState ?? '';
      mediaCursor = st.mediaCursor ?? 0;
      mediaDuration = st.mediaDuration ?? 0;
    }
  } catch (e) {
    return { error: String((e as Error)?.message ?? e) };
  }
  return {
    connected,
    currentScene,
    queue: queue
      ? {
          idx: queue.idx,
          playScene: queue.playScene,
          playSource: queue.playSource,
          steps: queue.steps.map((s) =>
            s.kind === 'video'
              ? {
                  kind: 'video',
                  file: s.path.split(/[\\/]/).pop(),
                  speed: s.speed,
                  maxMs: s.maxMs,
                  scene: s.scene || queue!.playScene,
                  source: s.source || queue!.playSource,
                }
              : { kind: 'scene', scene: s.scene, seconds: s.seconds },
          ),
        }
      : null,
    media: { mediaState, mediaCursor, mediaDuration },
  };
}

export async function replayStatus(): Promise<{
  ok: boolean;
  playing: boolean;
  paused: boolean;
  cursorMs: number;
  durationMs: number;
  speed: number;
}> {
  const off = { ok: false, playing: false, paused: false, cursorMs: 0, durationMs: 0, speed: 100 };
  const src = liveVideoSource();
  if (!src || !queue) return off;
  try {
    await ensure();
    const st = (await obs.call('GetMediaInputStatus', { inputName: src })) as {
      mediaState?: string;
      mediaDuration?: number;
      mediaCursor?: number;
    };
    const step = queue.steps[queue.idx];
    return {
      ok: true,
      playing: st.mediaState === 'OBS_MEDIA_STATE_PLAYING',
      paused: st.mediaState === 'OBS_MEDIA_STATE_PAUSED',
      cursorMs: st.mediaCursor ?? 0,
      durationMs: st.mediaDuration ?? 0,
      speed: step?.kind === 'video' ? step.speed : 100,
    };
  } catch {
    return off;
  }
}

/* ─────────────────── CÂMERAS INDEPENDENTES (plugin obs-source-record) ─────────────────── */

async function camRecordDir(): Promise<string> {
  if (CAM_DIR_ENV) return CAM_DIR_ENV;
  try {
    const r = (await obs.call('GetRecordDirectory')) as { recordDirectory?: string };
    return r.recordDirectory ?? '';
  } catch {
    return '';
  }
}

/** arquivo de vídeo mais recente da pasta, gravado depois de `since`, de preferência da câmera `hint` */
function newestVideoSince(dir: string, since: number, hint: string): string | null {
  try {
    const vids = fs
      .readdirSync(dir)
      .filter((f) => /\.(mp4|mkv|mov|flv|ts|m4v)$/i.test(f))
      .map((f) => {
        const full = path.join(dir, f);
        let mtime = 0;
        try {
          mtime = fs.statSync(full).mtimeMs;
        } catch {
          /* ignore */
        }
        return { f, full, mtime };
      })
      .filter((x) => x.mtime >= since - 5000)
      .sort((a, b) => b.mtime - a.mtime);
    if (vids.length === 0) return null;
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const h = norm(hint);
    const match = vids.find((x) => h && norm(x.f).includes(h));
    return (match ?? vids[0]).full;
  } catch {
    return null;
  }
}

export function camConfig(id: string): CamConfig | undefined {
  return loadSettings().cams.find((c) => c.id === id);
}

const SOURCE_RECORD_KINDS = ['source_record_filter', 'source_record'];
/** obs-source-record: record_mode 1 = "Sempre / Always" (grava enquanto o filtro estiver LIGADO) */
const RECORD_MODE_ALWAYS = 1;

/**
 * Acha o filtro de gravação da fonte, seja qual for o nome:
 *  1) o nome configurado (camFilter, padrão "Gravar")
 *  2) qualquer filtro do tipo Source Record
 *  3) um filtro cujo nome sugira gravação ("source record", "gravar", "record")
 */
async function resolveCamFilter(source: string): Promise<string | null> {
  try {
    const list = (await obs.call('GetSourceFilterList', { sourceName: source })) as {
      filters: Array<{ filterName: string; filterKind: string }>;
    };
    const want = camFilterName();
    if (list.filters.some((f) => f.filterName === want)) return want;
    const byKind = list.filters.find((f) =>
      SOURCE_RECORD_KINDS.some((k) => (f.filterKind || '').includes(k)),
    );
    if (byKind) return byKind.filterName;
    const byName = list.filters.find((f) =>
      /source[ _-]?record|gravar|record/i.test(f.filterName || ''),
    );
    return byName ? byName.filterName : null;
  } catch {
    return null;
  }
}

/** nomes das fontes do OBS (pro painel escolher qual é a câmera, sem digitar) */
export async function listObsInputs(): Promise<Array<{ name: string; kind: string }>> {
  try {
    await ensure();
    const r = (await obs.call('GetInputList')) as {
      inputs: Array<{ inputName: string; inputKind: string }>;
    };
    return r.inputs
      .map((i) => ({ name: i.inputName, kind: i.inputKind }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

/** um frame de uma fonte/cena do OBS, em JPEG (Buffer), pra miniatura de take */
export async function obsScreenshot(name: string, w = 320, h = 180): Promise<Buffer | null> {
  try {
    await ensure();
    const r = (await obs.call('GetSourceScreenshot', {
      sourceName: name,
      imageFormat: 'jpg',
      imageWidth: w,
      imageHeight: h,
    })) as { imageData?: string };
    const data = r.imageData ?? '';
    const b64 = data.includes(',') ? data.slice(data.indexOf(',') + 1) : data;
    return b64 ? Buffer.from(b64, 'base64') : null;
  } catch {
    return null;
  }
}

/** cena do programa agora (pra tirar o frame do replay do programa) */
export async function currentProgramScene(): Promise<string> {
  try {
    await ensure();
    if (colecaoMudando) return '';
    if (progCache && Date.now() - progAt < 60_000) return progCache;
    const cur = (await obs.call('GetCurrentProgramScene')) as {
      currentProgramSceneName?: string;
      sceneName?: string;
    };
    progCache = cur.currentProgramSceneName ?? cur.sceneName ?? '';
    progAt = Date.now();
    return progCache;
  } catch {
    return '';
  }
}

/** nomes das cenas do OBS (pro painel escolher a cena de replay / ao vivo) */
export async function listObsScenes(): Promise<string[]> {
  try {
    await ensure();
    const r = (await obs.call('GetSceneList')) as unknown as {
      scenes: Array<{ sceneName?: string }>;
    };
    return r.scenes.map((s) => String(s.sceneName ?? '')).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Garante o filtro "Gravar" (Source Record) em cada câmera — o que o
 * `setup-cameras.mjs` fazia, agora chamável pelo painel.
 */
export async function ensureCamFilters(): Promise<
  Array<{ id: string; source: string; ok: boolean; note: string }>
> {
  const filter = camFilterName();
  const kinds = ['source_record_filter', 'source_record'];
  const out: Array<{ id: string; source: string; ok: boolean; note: string }> = [];
  const cams = loadSettings().cams.filter((c) => c.enabled !== false);
  try {
    await ensure();
  } catch {
    return cams.map((c) => ({
      id: c.id,
      source: c.source,
      ok: false,
      note: 'OBS não conectado',
    }));
  }
  const dir = await camRecordDir();
  for (const cam of cams) {
    try {
      // dá erro claro se a fonte não existir
      await obs.call('GetSourceFilterList', { sourceName: cam.source });
      // já tem um filtro Source Record (com qualquer nome)?
      const existing = await resolveCamFilter(cam.source);
      if (existing) {
        // deixa em Modo "Sempre" + começa desligado (não mexe no encoder/pasta)
        await obs
          .call('SetSourceFilterSettings', {
            sourceName: cam.source,
            filterName: existing,
            filterSettings: { record_mode: RECORD_MODE_ALWAYS },
            overlay: true,
          })
          .catch(() => {});
        await obs
          .call('SetSourceFilterEnabled', {
            sourceName: cam.source,
            filterName: existing,
            filterEnabled: false,
          })
          .catch(() => {});
        out.push({
          id: cam.id,
          source: cam.source,
          ok: true,
          note:
            existing === filter
              ? 'filtro pronto (Modo "Sempre")'
              : `filtro "${existing}" pronto (Modo "Sempre")`,
        });
        continue;
      }
      let made = false;
      for (const kind of kinds) {
        try {
          await obs.call('CreateSourceFilter', {
            sourceName: cam.source,
            filterName: filter,
            filterKind: kind,
            filterSettings: {
              path: dir,
              filename_formatting: `${cam.id}_%CCYY-%MM-%DD_%hh-%mm-%ss`,
              rec_format: 'mp4',
            },
          });
          made = true;
          break;
        } catch {
          /* tenta o próximo kind */
        }
      }
      if (made) {
        await obs
          .call('SetSourceFilterEnabled', {
            sourceName: cam.source,
            filterName: filter,
            filterEnabled: false,
          })
          .catch(() => {});
        out.push({ id: cam.id, source: cam.source, ok: true, note: 'filtro criado — confira Modo "Sempre" + NVENC no OBS' });
      } else {
        out.push({
          id: cam.id,
          source: cam.source,
          ok: false,
          note: 'não criei o filtro (plugin obs-source-record instalado? fonte existe?)',
        });
      }
    } catch (e) {
      out.push({
        id: cam.id,
        source: cam.source,
        ok: false,
        note: `fonte "${cam.source}" não encontrada no OBS`,
      });
      void e;
    }
  }
  return out;
}

/** pasta pra onde o filtro Source Record escreve (setting `path`), ou a pasta de gravação do OBS */
async function camFilterDir(source: string, filter: string): Promise<string> {
  try {
    const f = (await obs.call('GetSourceFilter', {
      sourceName: source,
      filterName: filter,
    })) as { filterSettings?: { path?: string; record_mode?: unknown } };
    if (f.filterSettings?.path && String(f.filterSettings.path).trim()) {
      return String(f.filterSettings.path);
    }
  } catch {
    /* segue pro fallback */
  }
  return camRecordDir();
}

/** guarda, por câmera, pasta + filtro descobertos no start (pra achar o arquivo no stop) */
const camRun = new Map<string, { filter: string; dir: string }>();

/**
 * Diagnóstico do filtro de gravação de uma câmera (pro painel mostrar o que está errado).
 */
export async function camCheck(id: string): Promise<{
  ok: boolean;
  source?: string;
  filter?: string;
  mode?: unknown;
  path?: string;
  hint?: string;
  error?: string;
}> {
  const cam = camConfig(id);
  if (!cam) return { ok: false, error: 'câmera não está na lista' };
  try {
    await ensure();
    const filter = await resolveCamFilter(cam.source);
    if (!filter) {
      return { ok: false, source: cam.source, hint: 'sem filtro Source Record na fonte' };
    }
    const f = (await obs.call('GetSourceFilter', {
      sourceName: cam.source,
      filterName: filter,
    })) as { filterSettings?: Record<string, unknown> };
    const s = f.filterSettings ?? {};
    // se ainda não tem record_mode salvo, o padrão do plugin é "Sempre" (1)
    const mode = s.record_mode ?? RECORD_MODE_ALWAYS;
    const path = String(s.path ?? '') || (await camRecordDir());
    const modeOk = mode === RECORD_MODE_ALWAYS;
    return {
      ok: true,
      source: cam.source,
      filter,
      mode,
      path,
      hint: modeOk
        ? 'ok'
        : `o Modo do filtro está em ${mode} (não é "Sempre"). O painel corrige pra "Sempre" no "criar gravadores no OBS".`,
    };
  } catch (e) {
    return { ok: false, source: cam.source, error: String((e as Error)?.message ?? e) };
  }
}

/**
 * Liga (`on=true`) ou desliga (`on=false`) a gravação de uma câmera independente.
 * Ao desligar, espera o arquivo fechar e devolve o caminho dele em `path`.
 */
export async function camRecord(id: string, on: boolean): Promise<ObsResult> {
  const cam = camConfig(id);
  if (!cam) return { ok: false, error: `câmera "${id}" não está na lista de câmeras do painel` };
  try {
    await ensure();
    const filter = await resolveCamFilter(cam.source);
    if (!filter) {
      return {
        ok: false,
        error: `a fonte "${cam.source}" não tem um filtro Source Record — adicione um no OBS (Filtros → + → Source Record), ou use "criar gravadores no OBS" no painel`,
      };
    }

    if (on) {
      // garante Modo "Sempre" (grava enquanto o filtro estiver ligado) sem mexer
      // no encoder/pasta que o operador escolheu
      await obs
        .call('SetSourceFilterSettings', {
          sourceName: cam.source,
          filterName: filter,
          filterSettings: { record_mode: RECORD_MODE_ALWAYS },
          overlay: true,
        })
        .catch(() => {});
      const dir = await camFilterDir(cam.source, filter);
      camRun.set(id, { filter, dir });
      await obs.call('SetSourceFilterEnabled', {
        sourceName: cam.source,
        filterName: filter,
        filterEnabled: true,
      });
      camState.set(id, { recording: true, startedAt: Date.now() });
      return { ok: true };
    }

    await obs.call('SetSourceFilterEnabled', {
      sourceName: cam.source,
      filterName: filter,
      filterEnabled: false,
    });
    const started = camState.get(id)?.startedAt ?? Date.now() - 60_000;
    camState.set(id, { recording: false, startedAt: 0 });
    // o plugin leva um instante pra fechar o arquivo (moov atom etc.)
    await new Promise((r) => setTimeout(r, 2000));
    const dir = camRun.get(id)?.dir || (await camFilterDir(cam.source, filter));
    camRun.delete(id);
    const file = dir ? newestVideoSince(dir, started, cam.id) : null;
    return { ok: true, path: file ?? undefined };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

export function camIsRecording(id: string): boolean {
  return !!camState.get(id)?.recording;
}

/* ─────────────── REPLAY STUDIO (programa à parte: navegar/pausar/zoom ao vivo) ───────────────
 * O vídeo NÃO toca numa Media Source: toca numa FONTE NAVEGADOR (página /replay-out) que
 * espelha em tempo real o que o operador faz no Studio (/replay-studio) — posição, pausa,
 * velocidade contínua e zoom suave. Aqui fica só a parte do OBS: montar a cena e cortar.
 */

// a cena/fonte do Studio que existir de fato no OBS (resolveStudio): o nome antigo "REPLAY MANUAL"
// ou a nossa "[CA] REPLAY MANUAL" criada pelo "Montar tudo"
let STUDIO_SCENE = process.env.OBS_STUDIO_SCENE ?? 'REPLAY MANUAL';
let STUDIO_SOURCE = process.env.OBS_STUDIO_SOURCE ?? 'Replay Manual (navegador)';
let studioResolvedAt = 0;
async function resolveStudioCached(): Promise<void> {
  if (Date.now() - studioResolvedAt < 30_000) return;
  studioResolvedAt = Date.now();
  await resolveStudio().catch(() => {});
}

export function studioNames() {
  return { scene: STUDIO_SCENE, source: STUDIO_SOURCE };
}

/** pastas onde moram os replays: pasta de gravação do OBS + pasta das câmeras */
export async function studioDirs(): Promise<string[]> {
  const out = new Set<string>();
  try {
    await ensure();
    const r = (await obs.call('GetRecordDirectory')) as { recordDirectory?: string };
    if (r.recordDirectory) out.add(path.resolve(r.recordDirectory));
  } catch {
    /* OBS fora — fica só com o que der */
  }
  if (CAM_DIR_ENV) out.add(path.resolve(CAM_DIR_ENV));
  // pastas extras (ex: vídeos de teste / de outro jogo), separadas por ";"
  for (const d of (process.env.STUDIO_DIRS ?? '').split(';').map((x) => x.trim()).filter(Boolean)) {
    out.add(path.resolve(d));
  }
  return [...out];
}

/** cria (ou atualiza) a cena REPLAY MANUAL com a fonte navegador apontando pro /replay-out */
export async function studioSetup(outUrl: string): Promise<ObsResult & { notes?: string[] }> {
  const notes: string[] = [];
  try {
    await ensure();
    await resolveStudio();
    studioResolvedAt = Date.now();
    const vs = (await obs.call('GetVideoSettings')) as {
      baseWidth: number;
      baseHeight: number;
      fpsNumerator: number;
      fpsDenominator: number;
    };
    const fps = Math.max(30, Math.round(vs.fpsNumerator / (vs.fpsDenominator || 1)));
    const settings = {
      url: outUrl,
      width: vs.baseWidth,
      height: vs.baseHeight,
      // padrão da fonte navegador é 30 fps — replay a 60 precisa disto
      fps_custom: true,
      fps,
      reroute_audio: true, // som do replay entra no mixer do OBS
      shutdown: false, // continua tocando fora do ar → corta já no quadro certo
      restart_when_active: false,
      css: 'body { background: #000; margin: 0; overflow: hidden; }',
    };

    const scenes = await listObsScenes();
    if (!scenes.includes(STUDIO_SCENE)) {
      await obs.call('CreateScene', { sceneName: STUDIO_SCENE });
      notes.push(`cena "${STUDIO_SCENE}" criada`);
    }
    const inputs = await listObsInputs();
    if (inputs.some((i) => i.name === STUDIO_SOURCE)) {
      await obs.call('SetInputSettings', {
        inputName: STUDIO_SOURCE,
        inputSettings: settings as any,
        overlay: true,
      });
      notes.push(`fonte "${STUDIO_SOURCE}" atualizada (${vs.baseWidth}x${vs.baseHeight} @${fps})`);
      const items = (await obs.call('GetSceneItemList', { sceneName: STUDIO_SCENE })) as unknown as {
        sceneItems: Array<{ sourceName: string }>;
      };
      if (!items.sceneItems.some((it) => it.sourceName === STUDIO_SOURCE)) {
        await obs.call('CreateSceneItem', { sceneName: STUDIO_SCENE, sourceName: STUDIO_SOURCE });
        notes.push('fonte colocada na cena');
      }
    } else {
      await obs.call('CreateInput', {
        sceneName: STUDIO_SCENE,
        inputName: STUDIO_SOURCE,
        inputKind: 'browser_source',
        inputSettings: settings as any,
      });
      notes.push(`fonte navegador "${STUDIO_SOURCE}" criada (${vs.baseWidth}x${vs.baseHeight} @${fps})`);
    }
    return { ok: true, notes };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e), notes };
  }
}

/** corta o programa pra cena do Studio (lembra a cena ao vivo pra voltar) */
export async function studioAir(): Promise<ObsResult> {
  try {
    await ensure();
    await resolveStudioCached();
    const cur = await currentProgramScene();
    if (cur && cur !== STUDIO_SCENE) lastLiveScene = cur;
    // se tinha replay "automático" tocando, para a fila (senão ela corta por cima)
    if (queue?.sceneTimer) clearTimeout(queue.sceneTimer);
    queue = null;
    await obs.call('SetCurrentProgramScene', { sceneName: STUDIO_SCENE });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

export async function studioOnAir(): Promise<boolean> {
  await resolveStudioCached();
  return (await currentProgramScene()) === STUDIO_SCENE;
}

/* ─────────────── PREPARAR O JOGO: conferir e montar o OBS sozinho ───────────────
 * O operador leigo só precisa LIGAR o WebSocket do OBS. O resto o botão "Montar tudo no OBS"
 * faz. Regras: USA o que já existe (cena configurada, ou uma nossa "[CA] ..."); só CRIA o que
 * falta, sempre com a marca "[CA]" no nome (não confunde com cena criada na mão); NUNCA apaga.
 * Sem `apply`, só PLANEJA (a tela mostra "vou criar…/vou usar…" antes do clique).
 */

export const MARK = '[CA] ';
const CAPTURE_KINDS = /dshow_input|av_capture|v4l2|decklink|ndi|ffmpeg_source_live|game_capture|camera/i;

async function sceneItemsFull(scene: string): Promise<Array<{ sourceName: string; inputKind?: string }>> {
  try {
    const r = (await obs.call('GetSceneItemList', { sceneName: scene })) as unknown as {
      sceneItems: Array<{ sourceName: string; inputKind?: string }>;
    };
    return r.sceneItems;
  } catch {
    return [];
  }
}
async function sceneSources(scene: string): Promise<string[]> {
  return (await sceneItemsFull(scene)).map((i) => i.sourceName);
}

/** fontes navegador cujo endereço bate com `re` */
async function browserInputs(re: RegExp): Promise<string[]> {
  const out: string[] = [];
  for (const i of await listObsInputs()) {
    if (i.kind !== 'browser_source') continue;
    try {
      const s = (await obs.call('GetInputSettings', { inputName: i.name })) as { inputSettings: { url?: string } };
      if (re.test(String(s.inputSettings?.url ?? ''))) out.push(i.name);
    } catch {
      /* ignora */
    }
  }
  return out;
}
/** o overlay do PLACAR (página principal :5173, ou ?view=all). As telas cheias (?view=split, inicio, intervalo…)
 *  NÃO contam — senão o fundo da tela dividida (logo grande da Copa) ia parar em cima da câmera do celular */
const overlayInputs = () => browserInputs(/:5173\b(?!.*[?&]view=(?!all\b))/);

/** acha a cena/fonte do Replay Studio que já existe (nome antigo, nosso marcado) */
async function resolveStudio(scenes?: string[]): Promise<void> {
  const sc = scenes ?? (await listObsScenes());
  const cands = [process.env.OBS_STUDIO_SCENE, 'REPLAY MANUAL', `${MARK}REPLAY MANUAL`].filter(Boolean) as string[];
  STUDIO_SCENE = cands.find((c) => sc.includes(c)) ?? `${MARK}REPLAY MANUAL`;
  const outs = await browserInputs(/\/replay-out\b/);
  // prefere a que JÁ ESTÁ dentro da cena do Studio (pode haver outras soltas/antigas)
  const inScene = sc.includes(STUDIO_SCENE) ? await sceneSources(STUDIO_SCENE) : [];
  STUDIO_SOURCE = outs.find((n) => inScene.includes(n)) ?? outs[0] ?? (process.env.OBS_STUDIO_SOURCE || `${MARK}Replay Manual (navegador)`);
}

/** cenas que são "nossas" (replay, vinheta, studio) — não servem como cena ao vivo */
function ourScenes(): Set<string> {
  const rep = loadSettings().replay;
  return new Set([rep.playScene, rep.vinhetaScene, rep.camScene, STUDIO_SCENE].filter(Boolean));
}

/** sugere a cena ao vivo: a que tem a câmera (dispositivo de captura), fora as nossas */
async function suggestLive(scenes: string[]): Promise<string> {
  const ours = ourScenes();
  for (const s of scenes) {
    if (ours.has(s) || s.startsWith(MARK)) continue;
    if ((await sceneItemsFull(s)).some((i) => CAPTURE_KINDS.test(i.inputKind ?? ''))) return s;
  }
  const cur = await currentProgramScene();
  return cur && !ours.has(cur) && !cur.startsWith(MARK) ? cur : '';
}

export interface ObsPreflight {
  connected: boolean;
  error: string;
  scenes: string[];
  liveScene: string;
  liveExists: boolean;
  suggestedLive: string;
  overlaySources: string[];
  overlayInLive: boolean;
  replayBuffer: { active: boolean; error: string };
  replayScene: { scene: string; source: string; ok: boolean };
  studioScene: boolean;
  vinheta: { scene: string; ok: boolean };
  /** o que o "Montar tudo" vai fazer (vazio = nada a fazer) */
  plan: string[];
}

export async function obsPreflight(o?: { overlayUrl: string; studioUrl: string; vinhetaFile?: string }): Promise<ObsPreflight> {
  const rep = loadSettings().replay;
  const live = liveSceneCfg() || lastLiveScene;
  const out: ObsPreflight = {
    connected: false, error: '', scenes: [], liveScene: live, liveExists: false, suggestedLive: '', overlaySources: [],
    overlayInLive: false, replayBuffer: { active: false, error: '' },
    replayScene: { scene: rep.playScene, source: rep.playSource, ok: false }, studioScene: false,
    vinheta: { scene: rep.vinhetaScene, ok: false }, plan: [],
  };
  try {
    await ensure();
  } catch (e) {
    out.error = String((e as Error)?.message ?? e) || lastError;
    return out;
  }
  out.connected = true;
  out.scenes = await listObsScenes();
  await resolveStudio(out.scenes);
  out.liveExists = !!live && out.scenes.includes(live);
  if (!out.liveExists) out.suggestedLive = await suggestLive(out.scenes);
  out.overlaySources = await overlayInputs();
  if (out.liveExists) {
    const inLive = await sceneSources(live);
    out.overlayInLive = out.overlaySources.some((s) => inLive.includes(s));
  }
  try {
    const st = (await obs.call('GetReplayBufferStatus')) as { outputActive: boolean };
    out.replayBuffer.active = !!st.outputActive;
  } catch (e) {
    out.replayBuffer.error = String((e as Error)?.message ?? e);
  }
  const inputs = (await listObsInputs()).map((i) => i.name);
  out.replayScene.ok = !!rep.playScene && out.scenes.includes(rep.playScene) && inputs.includes(rep.playSource);
  out.studioScene = out.scenes.includes(STUDIO_SCENE);
  out.vinheta.ok = !!rep.vinhetaScene && out.scenes.includes(rep.vinhetaScene) && inputs.includes(rep.vinhetaSource);
  if (o) out.plan = (await obsSetupAll({ ...o, apply: false })).notes;
  return out;
}

/** liga o Replay Buffer (e, se estiver desativado nas configurações, ativa com 30 s) */
export async function startReplayBuffer(): Promise<ObsResult> {
  try {
    await ensure();
    try {
      await obs.call('StartReplayBuffer');
      return { ok: true };
    } catch {
      /* desativado nas configurações de saída → ativa nos dois modos (simples e avançado) */
    }
    const params: Array<[string, string, string]> = [
      ['SimpleOutput', 'RecRB', 'true'], ['SimpleOutput', 'RecRBTime', '30'],
      ['AdvOut', 'RecRB', 'true'], ['AdvOut', 'RecRBTime', '30'],
    ];
    for (const [cat, name, value] of params) {
      await obs
        .call('SetProfileParameter', { parameterCategory: cat, parameterName: name, parameterValue: value })
        .catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 400));
    await obs.call('StartReplayBuffer');
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: `não consegui ligar o Replay Buffer (${String((e as Error)?.message ?? e)}) — no OBS: Configurações → Saída → Replay Buffer → Ativar, e depois "Iniciar Replay Buffer"`,
    };
  }
}

async function fillCanvas(scene: string, source: string) {
  const item = (await obs.call('GetSceneItemId', { sceneName: scene, sourceName: source })) as { sceneItemId: number };
  const V = (await obs.call('GetVideoSettings')) as { baseWidth: number; baseHeight: number };
  await obs.call('SetSceneItemTransform', {
    sceneName: scene,
    sceneItemId: item.sceneItemId,
    sceneItemTransform: {
      positionX: 0, positionY: 0, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsAlignment: 0,
      boundsWidth: V.baseWidth, boundsHeight: V.baseHeight,
    } as any,
  });
}

/**
 * "Montar tudo no OBS". `apply: false` = só planeja (devolve "vou criar…/vou usar…").
 */
export async function obsSetupAll(o: {
  overlayUrl: string;
  studioUrl: string;
  vinhetaFile?: string;
  apply?: boolean;
}): Promise<ObsResult & { notes: string[] }> {
  const apply = o.apply !== false;
  const notes: string[] = [];
  const say = (feito: string, plano: string) => notes.push(apply ? feito : plano);
  try {
    await ensure();
    let rep = loadSettings().replay;
    const scenes = await listObsScenes();
    const inputs = (await listObsInputs()).map((i) => i.name);
    await resolveStudio(scenes);
    const live = liveSceneCfg() || lastLiveScene;
    const liveOk = !!live && scenes.includes(live);
    const saveRep = (patch: Partial<typeof rep>) => {
      rep = { ...rep, ...patch };
      if (apply) updateSettings({ replay: rep });
    };
    const created = new Set<string>();

    /* 1) cena do replay + Fonte de Mídia (o sistema põe o arquivo na hora) */
    let playScene = rep.playScene;
    let playSource = rep.playSource;
    if (!playScene || !scenes.includes(playScene)) {
      // cena configurada não existe → usa a nossa marcada se já tiver, senão cria
      playScene = `${MARK}Replay`;
      playSource = `${MARK}Replay - arquivo`; // o que o sistema cria leva a marca
      if (!scenes.includes(playScene)) {
        if (apply) await obs.call('CreateScene', { sceneName: playScene });
        created.add(playScene);
        say(`cena "${playScene}" criada`, `criar a cena "${playScene}"`);
      } else say(`usando a cena "${playScene}"`, `usar a cena "${playScene}" (já existe)`);
      saveRep({ playScene, playSource });
    }
    // a fonte configurada não existe → usa/cria a nossa, com a marca
    if (!playSource || !inputs.includes(playSource)) {
      playSource = `${MARK}Replay - arquivo`;
      saveRep({ playSource });
    }
    if (!inputs.includes(playSource)) {
      if (apply) {
        await obs.call('CreateInput', {
          sceneName: playScene, inputName: playSource, inputKind: 'ffmpeg_source',
          inputSettings: { is_local_file: true, looping: false, restart_on_activate: true } as any,
        });
        await fillCanvas(playScene, playSource).catch(() => {});
      }
      saveRep({ playSource });
      say(`fonte de mídia "${playSource}" criada`, `criar a fonte de mídia "${playSource}" na cena "${playScene}"`);
    }

    /* 2) vinheta do replay (opcional: só se tiver o arquivo) */
    if (o.vinhetaFile) {
      let vScene = rep.vinhetaScene;
      let vSource = rep.vinhetaSource;
      if (!vScene || !scenes.includes(vScene)) {
        vScene = `${MARK}Vinheta`;
        vSource = `${MARK}Vinheta - arquivo`; // o que o sistema cria leva a marca
        if (!scenes.includes(vScene)) {
          if (apply) await obs.call('CreateScene', { sceneName: vScene });
          say(`cena "${vScene}" criada`, `criar a cena "${vScene}"`);
        }
        saveRep({ vinhetaScene: vScene, vinhetaSource: vSource });
      }
      if (!vSource || !inputs.includes(vSource)) {
        vSource = `${MARK}Vinheta - arquivo`;
        saveRep({ vinhetaSource: vSource });
      }
      if (!inputs.includes(vSource)) {
        if (apply) {
          await obs.call('CreateInput', {
            sceneName: vScene, inputName: vSource, inputKind: 'ffmpeg_source',
            inputSettings: { local_file: o.vinhetaFile, is_local_file: true, looping: false, restart_on_activate: true } as any,
          });
          await fillCanvas(vScene, vSource).catch(() => {});
        }
        saveRep({ vinhetaSource: vSource });
        say(`vinheta "${vSource}" criada (${o.vinhetaFile.split(/[\\/]/).pop()})`, `criar a vinheta "${vSource}" na cena "${vScene}"`);
      }
    }

    /* 3) Replay Studio (REPLAY MANUAL) */
    if (!scenes.includes(STUDIO_SCENE) || !(await sceneSources(STUDIO_SCENE)).includes(STUDIO_SOURCE)) {
      if (apply) {
        const st = await studioSetup(o.studioUrl);
        if (!st.ok) notes.push(`⚠ ${STUDIO_SCENE}: ${st.error}`);
        else notes.push(...(st.notes ?? []));
      } else notes.push(scenes.includes(STUDIO_SCENE) ? `pôr a tela do Replay Studio na cena "${STUDIO_SCENE}"` : `criar a cena "${STUDIO_SCENE}" (Replay Studio)`);
    }

    /* 4) overlay (placar) por cima: cena ao vivo + replay + replay manual */
    const ovs = await overlayInputs();
    const ovName = ovs[0] ?? `${MARK}Overlay`;
    const overlayScenes = [liveOk ? live : '', playScene, STUDIO_SCENE].filter(Boolean);
    if (!liveOk) notes.push('⚠ escolha a "cena ao vivo" (a da câmera) pra eu pôr o placar nela');
    for (const sc of overlayScenes) {
      const exists = scenes.includes(sc) || created.has(sc) || sc === STUDIO_SCENE;
      if (!exists) continue;
      const has = (await sceneSources(sc)).some((s) => ovs.includes(s) || s === ovName);
      if (has) continue;
      if (apply) {
        const V = (await obs.call('GetVideoSettings')) as { baseWidth: number; baseHeight: number };
        const nowInputs = (await listObsInputs()).map((i) => i.name);
        if (!ovs.length && !nowInputs.includes(ovName)) {
          await obs.call('CreateInput', {
            sceneName: sc, inputName: ovName, inputKind: 'browser_source',
            inputSettings: { url: o.overlayUrl, width: V.baseWidth, height: V.baseHeight, shutdown: false, restart_when_active: false } as any,
          });
        } else {
          await obs.call('CreateSceneItem', { sceneName: sc, sourceName: ovName });
        }
        // por cima de tudo
        const item = (await obs.call('GetSceneItemId', { sceneName: sc, sourceName: ovName })) as { sceneItemId: number };
        const items = await sceneItemsFull(sc);
        await obs.call('SetSceneItemIndex', { sceneName: sc, sceneItemId: item.sceneItemId, sceneItemIndex: items.length - 1 }).catch(() => {});
      }
      say(`placar (overlay) colocado na cena "${sc}"`, `pôr o placar (overlay "${ovName}") por cima na cena "${sc}"`);
    }

    /* 5) Replay Buffer: tempo (≥ 45 s) e ligado */
    const rbSec = await replayBufferSeconds();
    if (rbSec !== null && rbSec < 45) {
      if (apply) {
        const r = await setReplayBufferSeconds(RB_RECOMMENDED);
        notes.push(r.ok ? `Replay Buffer agora guarda ${RB_RECOMMENDED} s (era ${rbSec} s)` : `⚠ não consegui mudar o Replay Buffer: ${r.error}`);
      } else notes.push(`aumentar o Replay Buffer de ${rbSec} s para ${RB_RECOMMENDED} s (o lance nunca some)`);
    }
    const rb = (await obs.call('GetReplayBufferStatus').catch(() => ({ outputActive: false }))) as { outputActive: boolean };
    if (!rb.outputActive) {
      if (apply) {
        const r = await startReplayBuffer();
        notes.push(r.ok ? 'Replay Buffer ligado' : `⚠ ${r.error}`);
      } else notes.push('ligar o Replay Buffer');
    }
    if (apply && !notes.length) notes.push('já estava tudo montado');
    return { ok: true, notes };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e), notes };
  }
}

/* ─────────────── tempo do Replay Buffer ───────────────
 * Com 20 s (padrão comum) o operador precisa "acertar" o momento; com 60 s o lance sempre
 * está lá — e o sistema salva sozinho nos lances marcados (lances.ts).
 */
export const RB_RECOMMENDED = 60;

export async function replayBufferSeconds(): Promise<number | null> {
  try {
    await ensure();
    const mode = ((await obs.call('GetProfileParameter', { parameterCategory: 'Output', parameterName: 'Mode' })) as { parameterValue: string }).parameterValue;
    const cat = mode === 'Advanced' ? 'AdvOut' : 'SimpleOutput';
    const v = ((await obs.call('GetProfileParameter', { parameterCategory: cat, parameterName: 'RecRBTime' })) as { parameterValue: string }).parameterValue;
    return Number(v) || null;
  } catch {
    return null;
  }
}

/** muda o tempo do Replay Buffer (reinicia o buffer pra valer — perde só o que estava guardado) */
export async function setReplayBufferSeconds(sec: number): Promise<ObsResult> {
  try {
    await ensure();
    for (const cat of ['SimpleOutput', 'AdvOut']) {
      await obs.call('SetProfileParameter', { parameterCategory: cat, parameterName: 'RecRBTime', parameterValue: String(sec) });
      // tamanho máximo em MB: 60 s em 1080p60 cabe folgado em 1 GB
      await obs.call('SetProfileParameter', { parameterCategory: cat, parameterName: 'RecRBSize', parameterValue: '1024' }).catch(() => {});
    }
    const st = (await obs.call('GetReplayBufferStatus').catch(() => ({ outputActive: false }))) as { outputActive: boolean };
    if (st.outputActive) {
      await obs.call('StopReplayBuffer');
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 250));
        const s2 = (await obs.call('GetReplayBufferStatus')) as { outputActive: boolean };
        if (!s2.outputActive) break;
      }
    }
    await obs.call('StartReplayBuffer');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/* ─────────────── câmeras SEM FIO (celular com Larix → SRT) e corte pelo celular ─────────────── */

/** corta o programa do OBS pra uma cena (lembra a ao vivo, pro "voltar") */
export async function obsCutTo(scene: string): Promise<ObsResult> {
  try {
    await ensure();
    if (!scene) return { ok: false, error: 'cena não configurada (escolha a cena ao vivo na aba Preparar)' };
    const cur = await currentProgramScene();
    if (cur && cur !== scene && !cur.startsWith(MARK)) lastLiveScene = cur;
    await obs.call('SetCurrentProgramScene', { sceneName: scene });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/**
 * Cena "[CA] Sem fio — <nome>" com uma Fonte de Mídia ESPERANDO o celular por SRT na porta.
 * O app Larix no celular "liga" nela (srt://IP-do-PC:porta). Placar por cima.
 */
export async function obsSetupWireless(name: string, port: number): Promise<ObsResult & { scene?: string; note?: string }> {
  const scene = `${MARK}Sem fio — ${name}`;
  const source = `${MARK}Sem fio ${port}`;
  try {
    await ensure();
    const scenes = await listObsScenes();
    const inputs = (await listObsInputs()).map((i) => i.name);
    let note = '';
    if (!scenes.includes(scene)) {
      await obs.call('CreateScene', { sceneName: scene });
      note = `cena "${scene}" criada no OBS`;
    }
    // latência 300 ms: estável no Wi-Fi do roteador e ainda rápido
    const settings = {
      is_local_file: false,
      input: `srt://0.0.0.0:${port}?mode=listener&latency=300000`,
      input_format: 'mpegts',
      reconnect_delay_sec: 1,
      buffering_mb: 1,
      hw_decode: true,
      clear_on_media_end: false,
      close_when_inactive: false,
      restart_on_activate: false,
    };
    if (!inputs.includes(source)) {
      await obs.call('CreateInput', { sceneName: scene, inputName: source, inputKind: 'ffmpeg_source', inputSettings: settings as any });
      await fillCanvas(scene, source).catch(() => {});
    } else {
      await obs.call('SetInputSettings', { inputName: source, inputSettings: settings as any, overlay: true });
      await poeOuRecria(scene, source, 'ffmpeg_source', settings);
    }
    // placar por cima (se já existir a fonte do overlay)
    const ovs = await overlayInputs();
    if (ovs[0] && !(await sceneSources(scene)).includes(ovs[0])) await obs.call('CreateSceneItem', { sceneName: scene, sourceName: ovs[0] }).catch(() => {});
    return { ok: true, scene, note };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/**
 * Cena "[CA] Drone" com uma Fonte de Mídia lendo o repasse LOCAL do drone (UDP/MPEG-TS, sem buffer).
 * O sistema recebe o RTMP do app do drone e repassa pra cá sem recodificar (drone.ts). Placar por cima.
 */
export const DRONE_SCENE = `${MARK}Drone`;
export async function obsSetupDrone(udpUrl: string): Promise<ObsResult & { scene?: string; created?: boolean }> {
  const scene = DRONE_SCENE;
  const source = DRONE_SOURCE;
  try {
    await ensure();
    const scenes = await listObsScenes();
    const inputs = (await listObsInputs()).map((i) => i.name);
    const settings = {
      is_local_file: false,
      input: udpUrl,
      input_format: 'mpegts',
      ffmpeg_options: 'fflags=nobuffer',
      reconnect_delay_sec: 1,
      buffering_mb: 0,
      hw_decode: true,
      clear_on_media_end: false,
      close_when_inactive: false,
      restart_on_activate: false,
    };
    const created = !scenes.includes(scene);
    if (created) await obs.call('CreateScene', { sceneName: scene });
    if (!inputs.includes(source)) {
      await obs.call('CreateInput', { sceneName: scene, inputName: source, inputKind: 'ffmpeg_source', inputSettings: settings as any });
      await fillCanvas(scene, source).catch(() => {});
    } else {
      await obs.call('SetInputSettings', { inputName: source, inputSettings: settings as any, overlay: true });
      await poeOuRecria(scene, source, 'ffmpeg_source', settings);
    }
    const ovs = await overlayInputs();
    if (ovs[0] && !(await sceneSources(scene)).includes(ovs[0])) await obs.call('CreateSceneItem', { sceneName: scene, sourceName: ovs[0] }).catch(() => {});
    return { ok: true, scene, created };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** a fonte de mídia está tocando no OBS? (OBS_MEDIA_STATE_PLAYING = imagem chegando lá) */
export async function obsMediaPlaying(input: string): Promise<boolean | null> {
  try {
    await ensure();
    const r = (await obs.call('GetMediaInputStatus', { inputName: input })) as { mediaState?: string };
    return r.mediaState === 'OBS_MEDIA_STATE_PLAYING';
  } catch {
    return null; // OBS fechado / fonte não existe
  }
}
export const DRONE_SOURCE = `${MARK}Drone (imagem)`;

/** a cena do drone está no ar agora? */
export async function obsIsOnAir(scene: string): Promise<boolean> {
  try {
    await ensure();
    return (await currentProgramScene()) === scene;
  } catch {
    return false;
  }
}

/* ─────────────── pasta onde o OBS salva os replays (e gravações) ─────────────── */

export async function getRecordDir(): Promise<string> {
  try {
    await ensure();
    return ((await obs.call('GetRecordDirectory')) as { recordDirectory?: string }).recordDirectory ?? '';
  } catch {
    return '';
  }
}

/** muda a pasta (cria se não existir). O Replay Buffer passa a salvar lá no próximo replay. */
export async function setRecordDir(dir: string): Promise<ObsResult & { dir?: string }> {
  try {
    await ensure();
    const abs = path.resolve(dir);
    fs.mkdirSync(abs, { recursive: true });
    try {
      await obs.call('SetRecordDirectory' as any, { recordDirectory: abs } as any);
    } catch {
      // OBS antigo (sem SetRecordDirectory): grava direto no perfil
      for (const [cat, name] of [['SimpleOutput', 'FilePath'], ['AdvOut', 'RecFilePath']]) {
        await obs.call('SetProfileParameter', { parameterCategory: cat, parameterName: name, parameterValue: abs }).catch(() => {});
      }
    }
    return { ok: true, dir: await getRecordDir() };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/* ─────────────── câmera de CELULAR pelo navegador (WebRTC) → cena no OBS ─────────────── */

/** põe a fonte (que já existe) na cena. Se ela ficou ÓRFÃ (sobrou de outra coleção de cenas / OBS reiniciado),
 *  o OBS recusa ("Failed to create the scene item") → apaga a travada e cria de novo */
async function poeOuRecria(scene: string, source: string, inputKind: string, settings: object) {
  if ((await sceneSources(scene)).includes(source)) return;
  try {
    await obs.call('CreateSceneItem', { sceneName: scene, sourceName: source });
  } catch {
    await obs.call('RemoveInput', { inputName: source }).catch(() => {});
    for (let k = 0; k < 20 && (await listObsInputs()).some((i) => i.name === source); k++) await new Promise((r) => setTimeout(r, 100));
    await obs.call('CreateInput', { sceneName: scene, inputName: source, inputKind, inputSettings: settings as any });
  }
}

/** cena "[CA] Cel — <nome>" com uma fonte navegador que mostra a imagem do celular (+ placar por cima) */
export async function obsSetupPhoneCam(name: string, viewUrl: string): Promise<ObsResult & { scene?: string; source?: string; created?: boolean }> {
  const scene = `${MARK}Cel — ${name}`;
  const source = `${MARK}Cel ${name} (imagem)`;
  try {
    await ensure();
    const scenes = await listObsScenes();
    const inputs = (await listObsInputs()).map((i) => i.name);
    const V = (await obs.call('GetVideoSettings')) as { baseWidth: number; baseHeight: number; fpsNumerator: number; fpsDenominator: number };
    const fps = Math.max(30, Math.round(V.fpsNumerator / (V.fpsDenominator || 1)));
    const settings = {
      url: viewUrl, width: V.baseWidth, height: V.baseHeight, fps_custom: true, fps,
      reroute_audio: true, shutdown: false, restart_when_active: false,
      css: 'body { background: #000; margin: 0; overflow: hidden; }',
    };
    const created = !scenes.includes(scene);
    if (created) await obs.call('CreateScene', { sceneName: scene });
    if (!inputs.includes(source)) {
      await obs.call('CreateInput', { sceneName: scene, inputName: source, inputKind: 'browser_source', inputSettings: settings as any });
    } else {
      await obs.call('SetInputSettings', { inputName: source, inputSettings: settings as any, overlay: true });
      await poeOuRecria(scene, source, 'browser_source', settings);
    }
    // o SOM da câmera do celular (microfone/lapela do cinegrafista): vai pra live E toca no retorno do PC
    await obs.call('SetInputAudioMonitorType', { inputName: source, monitorType: 'OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT' }).catch(() => {});
    await obs.call('SetInputMute', { inputName: source, inputMuted: false }).catch(() => {});
    // limpa telas cheias que entraram por engano (fundo/molduras da tela dividida cobriam a imagem)
    for (const it of ((await obs.call('GetSceneItemList', { sceneName: scene })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>) {
      if (it.sourceName.startsWith(`${MARK}Dividida`)) await obs.call('RemoveSceneItem', { sceneName: scene, sceneItemId: it.sceneItemId }).catch(() => {});
    }
    const ovs = await overlayInputs();
    if (ovs[0] && !(await sceneSources(scene)).includes(ovs[0])) await obs.call('CreateSceneItem', { sceneName: scene, sourceName: ovs[0] }).catch(() => {});
    return { ok: true, scene, source, created };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** apaga a cena e a fonte de uma câmera de celular (só as nossas, "[CA] Cel — …") */
export async function obsRemovePhoneCam(scene: string, source: string): Promise<ObsResult> {
  try {
    await ensure();
    if (!scene.startsWith(MARK) || !source.startsWith(MARK)) return { ok: false, error: 'só apago o que o sistema criou' };
    if ((await currentProgramScene()) === scene) return { ok: false, error: 'essa câmera está no ar — volte pra outra cena antes' };
    await obs.call('RemoveInput', { inputName: source }).catch(() => {});
    await obs.call('RemoveScene', { sceneName: scene }).catch(() => {});
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** "VOLTAR": a cena ao vivo configurada (se existir) → senão a que estava antes → senão a da câmera */
export async function obsBackLive(): Promise<ObsResult> {
  try {
    await ensure();
    const scenes = await listObsScenes();
    const cfgLive = liveSceneCfg();
    const target = (cfgLive && scenes.includes(cfgLive) && cfgLive) || (lastLiveScene && scenes.includes(lastLiveScene) && lastLiveScene) || (await suggestLive(scenes));
    if (!target) return { ok: false, error: 'não sei pra qual cena voltar — escolha a "cena ao vivo" na aba Preparar' };
    await obs.call('SetCurrentProgramScene', { sceneName: target });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** problemas do OBS que um leigo não enxerga: dois OBS abertos / navegador do OBS (CEF) quebrado */
export function obsHealth(): { instances: number; cefFailed: boolean } {
  let instances = 0;
  let cefFailed = false;
  if (process.platform === 'win32') {
    try {
      const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq obs64.exe', '/NH'], { encoding: 'utf8' });
      instances = (String(r.stdout).match(/obs64\.exe/gi) || []).length;
    } catch {
      /* ignora */
    }
    try {
      const dir = path.join(process.env.APPDATA ?? '', 'obs-studio', 'logs');
      const last = fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
      if (last) cefFailed = /CEF failed to initialize/i.test(fs.readFileSync(path.join(dir, last.f), 'utf8'));
    } catch {
      /* ignora */
    }
  }
  return { instances, cefFailed };
}
