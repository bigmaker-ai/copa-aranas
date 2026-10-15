import type { OverlayState } from '@aranas/shared';

export interface PickedSponsor { url: string; tone: 'light' | 'dark' }

/** últimas sorteadas (não repete as mais recentes enquanto houver outras) */
const recent: string[] = [];

/** sorteia uma logo de patrocinador (das ligadas no rodízio) — cada vez uma diferente */
export function pickSponsor(st: OverlayState): PickedSponsor | undefined {
  const slots = (st.sponsorRotation?.slots ?? []).filter((s) => s.enabled);
  if (!slots.length) return undefined;
  const keep = Math.min(recent.length, Math.floor(slots.length / 2));
  const fresh = slots.filter((s) => !recent.slice(-keep).includes(s.url));
  const pool = fresh.length ? fresh : slots;
  const s = pool[Math.floor(Math.random() * pool.length)];
  recent.push(s.url);
  if (recent.length > 20) recent.shift();
  return { url: s.url, tone: s.tone };
}

/** um sorteio por objeto (cue): o mesmo cue mostra sempre a mesma logo durante a animação */
const perCue = new WeakMap<object, PickedSponsor | null>();
export function sponsorFor(cue: object, st: OverlayState): PickedSponsor | undefined {
  if (!perCue.has(cue)) perCue.set(cue, pickSponsor(st) ?? null);
  return perCue.get(cue) ?? undefined;
}

/**
 * CONTRASTE: `tone` é o brilho da PRÓPRIA logo (manifest: "avg"). Logo clara (branca) → card ESCURO;
 * logo escura/colorida → card CLARO. (Igual ao painel: "card escuro"/"card claro".)
 */
export const cardIsLight = (tone?: 'light' | 'dark' | 'none') => tone === 'dark';
export const sponsorCard = (tone: 'light' | 'dark') => ({
  background: cardIsLight(tone) ? '#f4f7f4' : '#0c1512',
  border: `2px solid ${cardIsLight(tone) ? 'rgba(0,0,0,0.12)' : 'rgba(51,224,42,0.5)'}`,
});
