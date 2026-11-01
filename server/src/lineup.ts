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
  /** identidade do cadastro (número + nome originais; o iFut repete número) — a chave dos ajustes */
  orig?: string;
  /** jogador acrescentado no app (não vem do iFut) */
  novo?: boolean;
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
    aplicaAjustes();
    // APELIDOS: o que o narrador fala ("Bolacha") no lugar do sobrenome do iFut — vale pra escalação, telas e app
    const ap = lerApelidos();
    for (const r of Object.values(ROSTERS)) nomesCurtos(r);
    for (const r of Object.values(ROSTERS)) for (const p of r.players) {
      const a = ap[`${r.slug}#${p.number}`];
      if (a) { p.apelido = a; p.short = a.toUpperCase(); }
    }
    console.log(`[lineup] ${Object.keys(ROSTERS).length} elencos carregados`);
  } catch (err) {
    console.warn('[lineup] rosters.json não encontrado — rode: node scripts/build-rosters.mjs');
    ROSTERS = {};
  }
}

/* AJUSTES DO ELENCO feitos no app (nome/número/posição errados no iFut, jogador que não está lá):
   ficam em elenco-ajustes.json e valem pra todos os jogos (o rosters.json do iFut não é mexido) */
const AJUSTES_PATH = path.resolve(process.cwd(), 'elenco-ajustes.json');
type Ajuste = { name?: string; number?: number; position?: string; removido?: boolean; photo?: string };
type AjustesTime = { edits?: Record<string, Ajuste>; novos?: Array<{ name: string; number: number; position: string; photo?: string }> };
const lerAjustes = (): Record<string, AjustesTime> => { try { return JSON.parse(fs.readFileSync(AJUSTES_PATH, 'utf8')); } catch { return {}; } };
/**
 * O NOME QUE APARECE NA ESCALAÇÃO = o PRIMEIRO nome ("ALLEFE LEWISTAINE" → ALLEFE). Dois com o mesmo
 * primeiro nome no time: acrescenta o nome seguinte até diferenciar (LUCAS SILVA / LUCAS COSTA).
 * O sobrenome continua guardado (busca e reconhecimento do narrador); apelido manda em cima de tudo.
 */
function nomesCurtos(r: Roster) {
  const CONECTIVO = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'di', 'del']);
  const partes = r.players.map((p) => p.name.trim().split(/\s+/).filter((w, i) => w && (i === 0 || !CONECTIVO.has(w.toLowerCase()))).map((w) => w.toUpperCase()));
  const qtd = r.players.map(() => 1);
  const nome = (i: number) => partes[i].slice(0, qtd[i]).join(' ');
  for (let volta = 0; volta < 6; volta++) {
    const vistos = new Map<string, number[]>();
    r.players.forEach((_, i) => { const n = nome(i); vistos.set(n, [...(vistos.get(n) ?? []), i]); });
    let mudou = false;
    for (const grupo of vistos.values()) if (grupo.length > 1) for (const i of grupo) if (qtd[i] < partes[i].length) { qtd[i]++; mudou = true; }
    if (!mudou) break;
  }
  r.players.forEach((p, i) => { p.sobrenome = shortName(p.name); p.short = nome(i) || p.short; });
}

/** último sobrenome (ignora conectivos) — igual ao build-rosters */
function shortName(full: string) {
  const toks = full.split(/\s+/).filter(Boolean);
  const skip = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'di', 'del']);
  const meaningful = toks.filter((t) => !skip.has(t.toLowerCase()));
  return (meaningful[meaningful.length - 1] ?? toks[toks.length - 1] ?? full).toUpperCase();
}
function aplicaAjustes() {
  const aj = lerAjustes();
  for (const [slug, a] of Object.entries(aj)) {
    const r = ROSTERS[slug];
    if (!r) continue;
    const antigos = new Set<string>();
    r.players = r.players
      .map((p) => {
        const orig = `${p.number}|${p.name}`;
        let e = a.edits?.[orig];
        // ajuste salvo no formato antigo (só o número): vale só pro 1º jogador com esse número
        if (!e && a.edits?.[String(p.number)] && !antigos.has(String(p.number))) { e = a.edits[String(p.number)]; antigos.add(String(p.number)); }
        const q: RosterPlayer = { ...p, orig };
        if (!e) return q;
        if (e.removido) return null;
        if (e.name) { q.name = e.name; q.short = shortName(e.name); }
        if (e.number != null) q.number = e.number;
        if (e.position) q.position = e.position;
        if (e.photo) q.photo = e.photo;
        return q;
      })
      .filter((p): p is RosterPlayer => !!p);
    for (const n of a.novos ?? []) r.players.push({ number: n.number, name: n.name, short: shortName(n.name), age: null, position: n.position || '', photo: n.photo ?? '', orig: `novo:${n.number}`, novo: true });
  }
}
/**
 * editar/acrescentar/tirar um jogador do elenco (vale pros próximos jogos).
 * `orig` = o número de cadastro (ou de quando foi acrescentado); sem `orig` = jogador novo.
 */
export function salvarJogador(slug: string, j: { orig?: string | null; name?: string; number?: number; position?: string; apelido?: string; remover?: boolean; photo?: string }): { ok: boolean; error?: string } {
  const r = ROSTERS[slug];
  if (!r) return { ok: false, error: 'time sem elenco cadastrado' };
  const aj = lerAjustes();
  const t: AjustesTime = (aj[slug] ??= {});
  t.edits ??= {};
  t.novos ??= [];
  const name = (j.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const number = j.number != null && Number.isFinite(Number(j.number)) ? Math.round(Number(j.number)) : undefined;
  if (number != null && (number < 0 || number > 999)) return { ok: false, error: 'número inválido' };
  const atual = j.orig != null ? r.players.find((p) => (p.orig ?? `${p.number}|${p.name}`) === j.orig) : undefined;
  if (j.orig != null && !atual) return { ok: false, error: 'jogador não encontrado' };
  // número repetido no mesmo time
  // (só se MUDOU o número: o iFut repete número, e dá pra corrigir só o nome de quem está repetido)
  if (number != null && number !== atual?.number && r.players.some((p) => p.number === number && p !== atual)) return { ok: false, error: `já tem o nº ${number} nesse time` };
  if (!atual) {
    if (!name || number == null) return { ok: false, error: 'diga o nome e o número' };
    t.novos.push({ name: name.toUpperCase(), number, position: j.position ?? '' });
  } else if (atual.novo) {
    const i = t.novos.findIndex((n) => `novo:${n.number}` === atual.orig);
    if (j.remover) t.novos.splice(i, 1);
    else if (i >= 0) t.novos[i] = { name: name ? name.toUpperCase() : t.novos[i].name, number: number ?? t.novos[i].number, position: j.position ?? t.novos[i].position, photo: j.photo ?? t.novos[i].photo };
  } else {
    const k = atual.orig ?? `${atual.number}|${atual.name}`;
    const e: Ajuste = { ...(t.edits[k] ?? {}) };
    if (j.remover) e.removido = true;
    if (name) e.name = name.toUpperCase();
    if (number != null) e.number = number;
    if (j.position) e.position = j.position;
    if (j.photo) e.photo = j.photo;
    t.edits[k] = e;
  }
  fs.writeFileSync(AJUSTES_PATH, JSON.stringify(aj, null, 1));
  if (j.apelido != null && !j.remover) {
    const a = lerApelidos();
    const key = `${slug}#${number ?? atual?.number}`;
    const v = j.apelido.trim().slice(0, 24);
    if (v) a[key] = v; else delete a[key];
    fs.writeFileSync(APELIDOS_PATH, JSON.stringify(a, null, 1));
  }
  loadRosters();
  return { ok: true };
}

/** jogador que tinha sido tirado do elenco volta a valer */
export function restaurarJogador(slug: string, orig: string): void {
  const aj = lerAjustes();
  const e = aj[slug]?.edits?.[orig];
  if (!e?.removido) return;
  delete e.removido;
  fs.writeFileSync(AJUSTES_PATH, JSON.stringify(aj, null, 1));
  loadRosters();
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
      orig: p.orig ?? `${p.number}|${p.name}`,
      novo: !!p.novo,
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

/**
 * Escalação já montada (guardada no estado) com o nome antigo = sobrenome: troca pelo nome atual do elenco.
 * Só mexe quando número E sobrenome batem (o iFut repete número; nome digitado à mão fica como está).
 */
export function atualizaNomesBoard<T extends { teamSlug?: string; starters?: Array<{ number?: number; name?: string } | null>; reserves?: Array<{ number?: number; name?: string } | null> }>(b: T | null | undefined): { board: T | null | undefined; mudou: number } {
  const r = b?.teamSlug ? ROSTERS[b.teamSlug] : undefined;
  if (!b || !r) return { board: b, mudou: 0 };
  let mudou = 0;
  const troca = <S extends { number?: number; name?: string } | null>(s: S): S => {
    if (!s?.name) return s;
    const p = r.players.find((x) => x.number === s.number && x.sobrenome?.toUpperCase() === s.name!.toUpperCase());
    if (!p || p.short.toUpperCase() === s.name.toUpperCase()) return s;
    mudou++;
    return { ...s, name: p.short.toUpperCase() };
  };
  return { board: { ...b, starters: b.starters?.map(troca), reserves: b.reserves?.map(troca) }, mudou };
}

/** a lista do jogo (state.lineups, sem o time): acha o elenco que mais bate e troca os sobrenomes pelos nomes atuais */
export function atualizaNomesLista<T extends { number?: number; name?: string }>(players: T[] | undefined): { players: T[] | undefined; mudou: number } {
  if (!players?.length) return { players, mudou: 0 };
  const bate = (r: Roster, s: T) => r.players.find((x) => x.number === s.number && x.sobrenome?.toUpperCase() === s.name?.toUpperCase());
  let melhor: Roster | undefined;
  let pontos = 0;
  for (const r of Object.values(ROSTERS)) {
    const n = players.filter((s) => bate(r, s)).length;
    if (n > pontos) { pontos = n; melhor = r; }
  }
  if (!melhor) return { players, mudou: 0 };
  let mudou = 0;
  const novos = players.map((s) => {
    const p = bate(melhor!, s);
    if (!p || p.short.toUpperCase() === s.name?.toUpperCase()) return s;
    mudou++;
    return { ...s, name: p.short.toUpperCase() };
  });
  return { players: novos, mudou };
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
    // técnico digitado que não está na comissão vale do jeito que veio (não troca pelo primeiro da lista)
    const head = findCoach(req.coach ?? '') ?? ((req.coach ?? '').trim() ? undefined : roster.coaches[0]);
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
