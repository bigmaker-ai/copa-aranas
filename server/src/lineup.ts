import fs from 'node:fs';
import path from 'node:path';
import type { LineupBoard, LineupSlot, StaffMember } from '@aranas/shared';

const ROSTERS_PATH = path.resolve(process.cwd(), '../overlay/public/rosters.json');

interface RosterPlayer {
  number: number;
  name: string;
  short: string;
  age: number | null;
  position: string;
  photo: string;
  /** apelido cadastrado no painel (vira o nome que aparece na tela) */
  apelido?: string;
  /** o "nome curto" original do iFut (sobrenome) */
  sobrenome?: string;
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
  'santa-cruz': { name: 'SANTA CRUZ', city: '', logo: '/logos/santa-cruz.png' },
  'unidos-do-morro': { name: 'UNIDOS DO MORRO', city: 'ÁGUA BOA-MG', logo: '/logos/unidos-do-morro.png' },
};

export function loadRosters(): void {
  try {
    let raw = fs.readFileSync(ROSTERS_PATH, 'utf8');
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    ROSTERS = JSON.parse(raw);
    // APELIDOS: o que o narrador fala ("Bolacha") no lugar do sobrenome do iFut — vale pra escalação, telas e app
    const ap = lerApelidos();
    for (const r of Object.values(ROSTERS)) for (const p of r.players) {
      p.sobrenome = p.short;
      const a = ap[`${r.slug}#${p.number}`];
      if (a) { p.apelido = a; p.short = a.toUpperCase(); }
    }
    console.log(`[lineup] ${Object.keys(ROSTERS).length} elencos carregados`);
  } catch (err) {
    console.warn('[lineup] rosters.json não encontrado — rode: node scripts/build-rosters.mjs');
    ROSTERS = {};
  }
}

const APELIDOS_PATH = path.resolve(process.cwd(), 'apelidos.json');
export function lerApelidos(): Record<string, string> {
  try { return JSON.parse(fs.readFileSync(APELIDOS_PATH, 'utf8')) as Record<string, string>; } catch { return {}; }
}
/** grava (ou apaga, com texto vazio) o apelido de um jogador e recarrega os elencos */
export function salvarApelido(slug: string, number: number, apelido: string): void {
  const a = lerApelidos();
  const k = `${slug}#${number}`;
  const v = apelido.trim().slice(0, 24);
  if (v) a[k] = v; else delete a[k];
  fs.writeFileSync(APELIDOS_PATH, JSON.stringify(a, null, 1));
  loadRosters();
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
      apelido: p.apelido,
      sobrenome: p.sobrenome,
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
  /** comissão técnica explícita (o 1º é o técnico). Se ausente, usa a do rosters.json. */
  staff?: Array<string | { name: string; role?: string }>;
  /** mostrar a comissão completa (padrão true) ou só o técnico */
  fullStaff?: boolean;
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

  // acha uma pessoa da comissão do rosters.json por nome/sobrenome
  const findCoach = (q: string) => {
    const s = q.trim().toLowerCase();
    if (!s) return undefined;
    return roster.coaches.find(
      (x) => x.name.toLowerCase().includes(s) || s.includes(x.short.toLowerCase()),
    );
  };

  /* comissão técnica: o 1º é o técnico.
     - se req.staff veio explícito, usa ele (resolve foto pelo rosters.json)
     - senão, usa toda a comissão do rosters.json, com o técnico (req.coach) na frente */
  let staff: StaffMember[] = [];
  if (req.staff && req.staff.length) {
    staff = req.staff.map((item, i) => {
      const name = typeof item === 'string' ? item : item.name;
      const role = typeof item === 'string' ? undefined : item.role;
      const c = findCoach(name);
      return {
        name: shortCoach(c?.name ?? name),
        role: role ?? (i === 0 ? 'TÉCNICO' : ''),
        photo: c?.photo,
      };
    });
  } else {
    const head = findCoach(req.coach ?? '') ?? roster.coaches[0];
    const rest = roster.coaches.filter((c) => c !== head);
    const ordered = head ? [head, ...rest] : rest;
    staff = ordered.map((c, i) => ({
      name: shortCoach(c.name),
      role: i === 0 ? 'TÉCNICO' : '',
      photo: c.photo,
    }));
    // técnico digitado que não casa com ninguém do elenco
    if (!head && (req.coach ?? '').trim()) {
      staff = [{ name: shortCoach(req.coach!), role: 'TÉCNICO' }];
    }
  }
  if (req.fullStaff === false) staff = staff.slice(0, 1);

  const coachName = staff[0]?.name ?? '';
  const coachPhoto = staff[0]?.photo ?? '';

  const meta = META[req.team] ?? { city: '', logo: `/logos/${req.team}.png` };

  const starters = req.starters.slice(0, 11).map(resolve);

  // reservas: usa a lista enviada; se vier vazia, cai no "banco automático"
  // (todo mundo do elenco que não é titular) pra nunca ficar sem reservas no ar
  const starterNums = new Set(starters.map((s) => s.number));
  let reserves = (req.reserves ?? []).map(resolve);
  if (reserves.length === 0) {
    reserves = roster.players
      .filter((p) => !starterNums.has(p.number))
      .map((p) => ({ number: p.number, name: p.short.toUpperCase(), photo: p.photo }));
  }
  reserves = reserves.slice(0, 12);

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
    staff,
    starters,
    reserves,
  };
}
