import fs from 'node:fs';
import path from 'node:path';
import {
  createInitialState,
  clockPause,
  clockSet,
  clockSetPeriod,
  clockStart,
  type ClockAction,
  type OverlayState,
  type StatePatch,
} from '@aranas/shared';

// STATE_FILE = outro arquivo de estado (testes sem mexer no jogo de verdade)
const STATE_FILE = path.resolve(process.cwd(), process.env.STATE_FILE || 'state.json');

/** Deep-merge simples: objetos são mesclados, o resto (inclusive arrays) é substituído. */
function deepMerge<T>(target: T, patch: any): T {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return patch as T;
  }
  const out: any = Array.isArray(target) ? [...(target as any)] : { ...target };
  for (const key of Object.keys(patch)) {
    const pv = patch[key];
    if (pv && typeof pv === 'object' && !Array.isArray(pv)) {
      out[key] = deepMerge(out[key] ?? {}, pv);
    } else {
      out[key] = pv;
    }
  }
  return out;
}

export class StateStore {
  private state: OverlayState;
  private saveTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.state = StateStore.load() ?? createInitialState();
  }

  /** Carrega o último estado salvo (sobrevive a restart do server / hot-reload). */
  private static load(): OverlayState | null {
    try {
      if (!fs.existsSync(STATE_FILE)) return null;
      const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as OverlayState;
      const base = createInitialState();
      // mescla sobre o initial pra herdar campos novos do schema; zera o efêmero
      return {
        ...base,
        ...raw,
        clock: { ...base.clock, ...raw.clock, running: false, updatedAt: Date.now() },
        visibility: { ...base.visibility, ...raw.visibility, nameMode: 'name' },
        activeSponsor: null,
        sponsorRotation: { ...base.sponsorRotation, ...raw.sponsorRotation },
        nameSwap: { ...base.nameSwap, ...raw.nameSwap },
        // replay: mantém os takes/fila (sobrevive a hot-reload no meio do jogo),
        // mas zera o que é "no ar agora"
        replay: {
          ...base.replay!,
          ...(raw.replay ?? {}),
          active: false,
          nowPlaying: null,
          speed: raw.replay?.speed ?? 100,
        },
      };
    } catch {
      return null;
    }
  }

  private persist(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        fs.writeFileSync(STATE_FILE, JSON.stringify(this.state));
      } catch {
        /* disco cheio / permissão — não é fatal */
      }
    }, 250);
  }

  get(): OverlayState {
    return this.state;
  }

  /** Aplica um patch parcial e devolve o novo estado (com rev++). */
  patch(patch: StatePatch): OverlayState {
    const merged = deepMerge(this.state, patch);
    this.state = { ...merged, rev: this.state.rev + 1 };
    this.persist();
    return this.state;
  }

  score(team: 'home' | 'away', opts: { delta?: number; value?: number }): OverlayState {
    const current = this.state.score[team];
    const next =
      opts.value !== undefined
        ? Math.max(0, opts.value)
        : Math.max(0, current + (opts.delta ?? 0));
    return this.patch({ score: { [team]: next } as any });
  }

  clock(op: ClockAction): OverlayState {
    const c = this.state.clock;
    let next = c;
    switch (op.action) {
      case 'start':
        next = clockStart(c);
        break;
      case 'pause':
        next = clockPause(c);
        break;
      case 'set':
        next = clockSet(c, op.ms);
        break;
      case 'period':
        next = clockSetPeriod(c, op.period);
        break;
      case 'stoppage':
        next = { ...c, stoppageMin: Math.max(0, op.minutes) };
        break;
    }
    this.state = { ...this.state, clock: next, rev: this.state.rev + 1 };
    this.persist();
    return this.state;
  }
}
