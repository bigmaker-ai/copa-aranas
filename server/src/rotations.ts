import type { OverlayState } from '@aranas/shared';
import type { StateStore } from './state-store.js';

type Broadcast = (state: OverlayState) => void;

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Controla os dois "rodízios" automáticos, do lado do servidor (fonte da verdade):
 *  - logo de patrocinador no centro do placar (score <-> sponsor)
 *  - nome do time <-> cidade na coluna dos nomes
 *
 * Sempre que a config muda no estado, o servidor chama `sync()` para reprogramar.
 */
export class Rotations {
  private sponsorTick?: ReturnType<typeof setTimeout>;
  private sponsorHide?: ReturnType<typeof setTimeout>;
  private nameTick?: ReturnType<typeof setTimeout>;
  private nameHide?: ReturnType<typeof setTimeout>;
  private bag: number[] = [];

  constructor(
    private store: StateStore,
    private broadcast: Broadcast,
  ) {}

  sync(): void {
    this.syncSponsor();
    this.syncName();
  }

  stop(): void {
    clearTimeout(this.sponsorTick);
    clearTimeout(this.sponsorHide);
    clearTimeout(this.nameTick);
    clearTimeout(this.nameHide);
  }

  /* ─────────────── rodízio de patrocinador ─────────────── */

  private enabledSlots() {
    return this.store.get().sponsorRotation.slots.filter((s) => s.enabled && s.url);
  }

  private syncSponsor(): void {
    clearTimeout(this.sponsorTick);
    this.sponsorTick = undefined;
    const r = this.store.get().sponsorRotation;
    if (!r.enabled || this.enabledSlots().length === 0) return;
    const interval = Math.max(5, r.intervalSec) * 1000;
    const tick = () => {
      this.showRandomSponsor(false);
      this.sponsorTick = setTimeout(tick, interval);
    };
    this.sponsorTick = setTimeout(tick, interval);
  }

  /** Mostra já uma logo aleatória. `force` ignora as travas (usado no botão "testar agora"). */
  showRandomSponsor(force: boolean): void {
    const st = this.store.get();
    const slots = this.enabledSlots();
    if (slots.length === 0) return;
    if (!force) {
      if (!st.visibility.scoreboard) return;
      if (st.visibility.centerMode !== 'score') return; // não atropela o operador
    }
    if (this.bag.length === 0) this.bag = shuffle(slots.map((_, i) => i));
    let idx = this.bag.pop()!;
    if (idx >= slots.length) idx = slots.length - 1;
    const slot = slots[idx];

    this.broadcast(
      this.store.patch({
        activeSponsor: { url: slot.url, tone: slot.tone },
        visibility: { centerMode: 'sponsor' },
      }),
    );

    clearTimeout(this.sponsorHide);
    const hold = Math.max(2, this.store.get().sponsorRotation.holdSec) * 1000;
    this.sponsorHide = setTimeout(() => {
      if (this.store.get().visibility.centerMode === 'sponsor') {
        this.broadcast(
          this.store.patch({ visibility: { centerMode: 'score' }, activeSponsor: null }),
        );
      }
    }, hold);
  }

  /* ─────────────── rodízio nome <-> cidade ─────────────── */

  private syncName(): void {
    clearTimeout(this.nameTick);
    clearTimeout(this.nameHide);
    this.nameTick = undefined;
    this.nameHide = undefined;

    // volta pro nome quando o rodízio é desligado
    if (this.store.get().visibility.nameMode !== 'name') {
      this.broadcast(this.store.patch({ visibility: { nameMode: 'name' } }));
    }

    const r = this.store.get().nameSwap;
    if (!r.enabled) return;
    const interval = Math.max(5, r.intervalSec) * 1000;
    const hold = Math.max(2, r.holdSec) * 1000;
    const tick = () => {
      this.showCity();
      this.nameTick = setTimeout(tick, interval + hold);
    };
    this.nameTick = setTimeout(tick, interval);
  }

  flashName(): void {
    this.showCity();
  }

  private showCity(): void {
    const st = this.store.get();
    if (!st.visibility.scoreboard) return;
    const hold = Math.max(2, st.nameSwap.holdSec) * 1000;
    this.broadcast(this.store.patch({ visibility: { nameMode: 'city' } }));
    clearTimeout(this.nameHide);
    this.nameHide = setTimeout(() => {
      if (this.store.get().visibility.nameMode === 'city') {
        this.broadcast(this.store.patch({ visibility: { nameMode: 'name' } }));
      }
    }, hold);
  }
}
