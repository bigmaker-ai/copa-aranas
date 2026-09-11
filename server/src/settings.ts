import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Configuração que o OPERADOR mexe em tempo real pelo painel (monitor.pyw):
 * conexão com o OBS + lista de câmeras.
 *
 * Mora em `server/runtime-config.json` (fora do git). Na primeira vez é semeado
 * a partir do `server/.env` (OBS_URL / OBS_PASSWORD / OBS_CAMS / OBS_CAM_FILTER);
 * depois disso o JSON manda e o `.env` é ignorado pra esses campos.
 */

const FILE = path.resolve(process.cwd(), 'runtime-config.json');

export interface CamConfig {
  /** id curto sem espaço (vai na URL /cam?id=...) */
  id: string;
  /** rótulo exibido no painel / doca */
  label: string;
  /** nome EXATO da fonte no OBS */
  source: string;
  /** marcada como "pode gravar"? (desmarcada = some da doca e do /cam, mas fica salva) */
  enabled: boolean;
  /** cena de replay PRÓPRIA pros trechos dessa câmera (vazio = usa a cena do replay normal) */
  replayScene?: string;
  /** a Media Source dentro dela */
  replaySource?: string;
}

/**
 * Um "estilo" de replay = um botão no operador. Toca o take na cena/fonte do replay
 * (replay.playScene / replay.playSource), na velocidade `speed`.
 * Ex: "Replay" (100%), "Câmera Lenta" (50%).
 */
export interface ReplayTarget {
  id: string;
  name: string;
  /** 100 = normal · 65/50/25 = câmera lenta */
  speed: number;
  /** toca a vinheta antes? */
  vinheta: boolean;
}

/**
 * Um passo de uma sequência de replay:
 *  - `programa`: toca o último "GRAVAR REPLAY" (replay buffer do programa)
 *  - `cam`:      toca o take mais recente da câmera `camId`
 *  - `scene`:    corta pra cena `scene` do OBS e segura por `seconds`
 */
export interface ReplayStep {
  kind: 'programa' | 'cam' | 'scene';
  /** kind='cam' */
  camId?: string;
  /** kind='scene' */
  scene?: string;
  /** kind='scene': segundos que a cena fica no ar · kind='programa'|'cam': tempo MÁXIMO (0/vazio = vídeo inteiro) */
  seconds?: number;
  /** kind='programa'|'cam' — velocidade (100 normal, 50 lento…) */
  speed?: number;
}

/** Sequência pré-montada: vira um botão só no operador. */
export interface ReplaySequence {
  id: string;
  name: string;
  /** cena do OBS que tem a Media Source onde os vídeos (programa/cam) tocam */
  playScene: string;
  playSource: string;
  steps: ReplayStep[];
}

export interface ReplaySettings {
  /** cena do OBS onde o replay toca */
  playScene: string;
  /** a Media Source dentro dela (o app preenche o arquivo na hora) */
  playSource: string;
  /** cena onde os CLIPES DE CÂMERA (🎥 cinegrafista) tocam — vazio = usa playScene */
  camScene: string;
  /** a Media Source dentro dela — vazio = usa playSource */
  camSource: string;
  vinhetaScene: string;
  vinhetaSource: string;
  /** cena pra onde volta quando o replay acaba (vazio = a que estava antes) */
  liveScene: string;
  targets: ReplayTarget[];
  sequences: ReplaySequence[];
}

export interface Settings {
  obs: { url: string; password: string };
  /** nome do filtro Source Record em cada câmera */
  camFilter: string;
  cams: CamConfig[];
  replay: ReplaySettings;
}

function parseEnvCams(raw: string): CamConfig[] {
  return raw
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [id, label, source] = chunk.split('|').map((s) => s.trim());
      return id ? { id, label: label || id, source: source || label || id, enabled: true } : null;
    })
    .filter((c): c is CamConfig => !!c);
}

function seedFromEnv(): Settings {
  return {
    obs: {
      url: process.env.OBS_URL ?? 'ws://127.0.0.1:4455',
      password: process.env.OBS_PASSWORD ?? '',
    },
    camFilter: process.env.OBS_CAM_FILTER ?? 'Gravar',
    cams: parseEnvCams(process.env.OBS_CAMS ?? ''),
    replay: {
      playScene: process.env.OBS_REPLAY_SCENE ?? 'REPLAY',
      playSource: process.env.OBS_REPLAY_SOURCE ?? 'ReplayFile',
      camScene: process.env.OBS_REPLAY_CAM_SCENE ?? '',
      camSource: process.env.OBS_REPLAY_CAM_SOURCE ?? '',
      vinhetaScene: process.env.OBS_VINHETA_SCENE ?? 'REPLAY-VINHETA',
      vinhetaSource: process.env.OBS_VINHETA_SOURCE ?? 'VinhetaFile',
      liveScene: process.env.OBS_LIVE_SCENE ?? '',
      targets: [{ id: 'replay', name: 'Replay', speed: 100, vinheta: false }],
      sequences: [],
    },
  };
}

const SPEEDS = [25, 40, 50, 65, 80, 100];

function sanitizeTargets(input: unknown, fallback: ReplayTarget[]): ReplayTarget[] {
  if (!Array.isArray(input)) return fallback;
  const seen = new Set<string>();
  const out: ReplayTarget[] = [];
  for (const raw of input) {
    const r = raw as Partial<ReplayTarget>;
    const name = String(r?.name ?? '').trim();
    if (!name) continue;
    let id =
      String(r?.id ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') ||
      name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
      `alvo${out.length + 1}`;
    while (seen.has(id)) id += 'x';
    seen.add(id);
    const speed = Number(r?.speed);
    out.push({ id, name, speed: SPEEDS.includes(speed) ? speed : 100, vinheta: r?.vinheta === true });
  }
  return out.length ? out : fallback;
}

function sanitizeSteps(input: unknown): ReplayStep[] {
  if (!Array.isArray(input)) return [];
  const out: ReplayStep[] = [];
  for (const raw of input) {
    const r = (raw ?? {}) as Partial<ReplayStep>;
    const maxS = Math.round(Number(r.seconds));
    const vidSecs = maxS >= 1 && maxS <= 120 ? maxS : undefined;
    if (r.kind === 'programa') {
      out.push({
        kind: 'programa',
        speed: SPEEDS.includes(Number(r.speed)) ? Number(r.speed) : 100,
        ...(vidSecs ? { seconds: vidSecs } : {}),
      });
    } else if (r.kind === 'cam') {
      const camId = String(r.camId ?? '').trim();
      if (camId)
        out.push({
          kind: 'cam',
          camId,
          speed: SPEEDS.includes(Number(r.speed)) ? Number(r.speed) : 100,
          ...(vidSecs ? { seconds: vidSecs } : {}),
        });
    } else if (r.kind === 'scene') {
      const scene = String(r.scene ?? '').trim();
      if (scene) {
        const s = Math.round(Number(r.seconds));
        out.push({ kind: 'scene', scene, seconds: s >= 1 && s <= 60 ? s : 4 });
      }
    }
  }
  return out;
}

function sanitizeSequences(input: unknown): ReplaySequence[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: ReplaySequence[] = [];
  for (const raw of input) {
    const r = (raw ?? {}) as Partial<ReplaySequence>;
    const name = String(r.name ?? '').trim();
    const steps = sanitizeSteps(r.steps);
    if (!name || steps.length === 0) continue;
    let id =
      String(r.id ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') ||
      name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
      `seq${out.length + 1}`;
    while (seen.has(id)) id += 'x';
    seen.add(id);
    out.push({
      id,
      name,
      playScene: String(r.playScene ?? '').trim(),
      playSource: String(r.playSource ?? '').trim() || 'ReplayFile',
      steps,
    });
  }
  return out;
}

function sanitizeReplay(input: unknown, seed: ReplaySettings): ReplaySettings {
  const r = (input ?? {}) as Partial<ReplaySettings>;
  return {
    playScene: r.playScene !== undefined ? String(r.playScene).trim() : seed.playScene,
    playSource: (String(r.playSource ?? '').trim() || seed.playSource),
    camScene: r.camScene !== undefined ? String(r.camScene).trim() : seed.camScene,
    camSource: r.camSource !== undefined ? String(r.camSource).trim() : seed.camSource,
    vinhetaScene: r.vinhetaScene !== undefined ? String(r.vinhetaScene).trim() : seed.vinhetaScene,
    vinhetaSource: (String(r.vinhetaSource ?? '').trim() || seed.vinhetaSource),
    liveScene: r.liveScene !== undefined ? String(r.liveScene).trim() : seed.liveScene,
    targets: sanitizeTargets(r.targets, seed.targets),
    sequences: r.sequences !== undefined ? sanitizeSequences(r.sequences) : seed.sequences,
  };
}

function sanitizeCams(input: unknown): CamConfig[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: CamConfig[] = [];
  for (const raw of input) {
    const r = raw as Partial<CamConfig>;
    let id = String(r?.id ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const label = String(r?.label ?? '').trim();
    const source = String(r?.source ?? '').trim();
    if (!id) id = `cam${out.length + 1}`;
    if (seen.has(id)) continue;
    if (!source && !label) continue;
    seen.add(id);
    const rs = String(r?.replayScene ?? '').trim();
    out.push({
      id,
      label: label || id,
      source: source || label,
      enabled: r?.enabled !== false,
      ...(rs ? { replayScene: rs, replaySource: String(r?.replaySource ?? '').trim() || 'ReplayFile' } : {}),
    });
  }
  return out;
}

let current: Settings | null = null;
const listeners: Array<(s: Settings) => void> = [];

export function loadSettings(): Settings {
  if (current) return current;
  const seed = seedFromEnv();
  try {
    if (fs.existsSync(FILE)) {
      const raw = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Partial<Settings>;
      current = {
        obs: { ...seed.obs, ...(raw.obs ?? {}) },
        camFilter: (raw.camFilter ?? seed.camFilter) || 'Gravar',
        cams: raw.cams ? sanitizeCams(raw.cams) : seed.cams,
        replay: sanitizeReplay(raw.replay, seed.replay),
      };
      return current;
    }
  } catch {
    /* json quebrado — usa o seed */
  }
  current = seed;
  return current;
}

function persist(s: Settings): void {
  try {
    fs.writeFileSync(FILE, JSON.stringify(s, null, 2));
  } catch {
    /* disco / permissão — não é fatal */
  }
}

/** aplica um patch, salva, e avisa quem estiver ouvindo (ex: obs.ts pra reconectar) */
export function updateSettings(patch: {
  obs?: Partial<Settings['obs']>;
  camFilter?: string;
  cams?: unknown;
  replay?: unknown;
}): Settings {
  const cur = loadSettings();
  const next: Settings = {
    obs: { ...cur.obs, ...(patch.obs ?? {}) },
    camFilter: (patch.camFilter ?? cur.camFilter) || 'Gravar',
    cams: patch.cams !== undefined ? sanitizeCams(patch.cams) : cur.cams,
    replay: patch.replay !== undefined ? sanitizeReplay(patch.replay, cur.replay) : cur.replay,
  };
  current = next;
  persist(next);
  for (const fn of listeners) {
    try {
      fn(next);
    } catch {
      /* ignore */
    }
  }
  return next;
}

export function onSettingsChange(fn: (s: Settings) => void): void {
  listeners.push(fn);
}
