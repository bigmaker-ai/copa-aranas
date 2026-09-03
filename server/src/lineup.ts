import fs from 'node:fs';
import path from 'node:path';
import type { LineupBoard, LineupSlot } from '@aranas/shared';

const ROSTERS_PATH = path.resolve(process.cwd(), '../overlay/public/rosters.json');

interface RosterPlayer {
  number: number;
  name: string;
  short: string;
  age: number | null;
  position: string;
  photo: string;
}
interface RosterCoach {
  name: string;
  short: string;
  photo: string;
}
interface Roster {
  slug: string;
  name: string;
  players: RosterPlayer[];
  coaches: RosterCoach[];
}

let ROSTERS: Record<string, Roster> = {};

/** metadados por time (cidade + escudo). Preenchidos só p/ os que conheço. */
const META: Record<string, { name?: string; city: string; logo: string }> = {
  aranas: { name: 'ARANÃS', city: 'CAPELINHA-MG', logo: '/logos/aranas.png' },
  'aston-villa': { name: 'ASTON VILLA', city: 'PEÇANHA-MG', logo: '/logos/aston-villa.png' },
};

export function loadRosters(): void {
  try {
    let raw = fs.readFileSync(ROSTERS_PATH, 'utf8');
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    ROSTERS = JSON.parse(raw);
    console.log(`[lineup] ${Object.keys(ROSTERS).length} elencos carregados`);
  } catch (err) {
    console.warn('[lineup] rosters.json não encontrado — rode: node scripts/build-rosters.mjs');
    ROSTERS = {};
  }
}

/** Lista enxuta pro dropdown do painel. */
export function listRosters() {
  return Object.values(ROSTERS).map((r) => ({
    slug: r.slug,
    name: META[r.slug]?.name ?? r.name,
    city: META[r.slug]?.city ?? '',
    logo: META[r.slug]?.logo ?? `/logos/${r.slug}.png`,
    players: r.players.map((p) => ({
      number: p.number,
      name: p.name,
      short: p.short,
      position: p.position,
      photo: p.photo,
    })),
    coaches: r.coaches.map((c) => ({ name: c.name, short: c.short, photo: c.photo })),
  }));
}

export function getRoster(slug: string): Roster | undefined {
  return ROSTERS[slug];
}

/** "Allef Hericles Costa Paulo" -> "ALLEF HÉRICLES" (dois primeiros nomes) */
function shortCoach(full: string): string {
  return full.trim().split(/\s+/).slice(0, 2).join(' ').toUpperCase();
}

export interface LineupRequest {
  team: string;
  /** casa/visitante — em qual slot guardar */
  side?: 'home' | 'away';
  formation?: string;
  coach?: string;
  /** números na ordem da formação (GK, defesa→ataque) OU objetos {number,name} */
  starters: Array<number | { number: number; name?: string }>;
  reserves?: Array<number | { number: number; name?: string }>;
}

/** Resolve a request do agente/painel num LineupBoard pronto pro overlay. */
export function buildLineupBoard(req: LineupRequest): LineupBoard {
  const roster = ROSTERS[req.team];
  if (!roster) throw new Error(`time desconhecido: "${req.team}"`);

  const resolve = (
    item: number | { number: number; name?: string },
  ): LineupSlot => {
    const number = typeof item === 'number' ? item : item.number;
    const override = typeof item === 'number' ? undefined : item.name;
    const p = roster.players.find((x) => x.number === number);
    return {
      number,
      name: (override || p?.short || String(number)).toUpperCase(),
      photo: p?.photo,
    };
  };

  // técnico: casa pelo nome/sobrenome, senão usa o texto cru
  let coachName = (req.coach ?? '').trim();
  let coachPhoto = '';
  if (coachName) {
    const c = roster.coaches.find(
      (x) =>
        x.name.toLowerCase().includes(coachName.toLowerCase()) ||
        coachName.toLowerCase().includes(x.short.toLowerCase()),
    );
    if (c) {
      coachName = shortCoach(c.name);
      coachPhoto = c.photo;
    } else {
      coachName = shortCoach(coachName);
    }
  } else if (roster.coaches[0]) {
    coachName = shortCoach(roster.coaches[0].name);
    coachPhoto = roster.coaches[0].photo;
  }

  const meta = META[req.team] ?? { city: '', logo: `/logos/${req.team}.png` };

  return {
    visible: true,
    step: 1,
    teamSlug: req.team,
    teamName: meta.name ?? roster.name,
    teamCity: meta.city,
    teamLogoUrl: meta.logo,
    formation: req.formation || '4-3-3',
    coachName,
    coachPhoto,
    starters: req.starters.slice(0, 11).map(resolve),
    reserves: (req.reserves ?? []).slice(0, 9).map(resolve),
  };
}
