import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { OverlayState, Side, TeamInfo } from '@aranas/shared';
import { getRoster, listRosters } from './lineup.js';

/**
 * CALENDÁRIO DO CAMPEONATO (iFut) → "Jogo de hoje" com um toque.
 *
 * Lê a API pública do iFut (a mesma que o site campeonato.ifut.com.br usa), guarda uma cópia
 * em server/ifut-cache.json (no estádio sem internet, usa a última que conseguiu) e configura
 * o jogo escolhido: times (nome, sigla, escudo, cores, cidade), elenco de cada lado, rodada,
 * estádio, placar e relógio zerados.
 *
 * Cores/siglas/cidades não existem no iFut: o sistema LEMBRA o que já foi configurado pra cada
 * time (server/team-presets.json). Time novo: cor tirada do próprio escudo.
 */

const API = 'https://api.ifut.com.br/v1';
const CHAMP = process.env.IFUT_CHAMPIONSHIP || 'copa-aranas-2026';
const CACHE = path.resolve(process.cwd(), 'ifut-cache.json');
const PRESETS = path.resolve(process.cwd(), 'team-presets.json');
const LOGOS = path.resolve(process.cwd(), '../overlay/public/logos');

export interface IfutGame {
  id: number;
  date: string | null;
  round: string;
  field: string;
  home: { id: number | null; name: string; slug: string | null; logo: string | null };
  away: { id: number | null; name: string; slug: string | null; logo: string | null };
  homeScore: number;
  awayScore: number;
  finished: boolean;
  liveLink: string | null;
  /** 1 = fase de rodadas (a tabela); 2+ = mata-mata */
  phase?: number | null;
}
interface Cache {
  at: number;
  champName: string;
  games: IfutGame[];
  /** grupos da fase de classificação (Grupo A/B/C…) com os ids dos times — vazio = tabela única */
  groups?: Array<{ name: string; teams: number[] }>;
}
type Preset = Pick<TeamInfo, 'name' | 'shortName' | 'city' | 'color' | 'secondaryColor' | 'logoUrl' | 'logoScale'>;

const norm = (s: string) =>
  String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');

async function getJson(url: string): Promise<any> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10_000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'copa-aranas-overlay/1.0', Accept: 'application/json' } });
    if (!r.ok) throw new Error(`iFut respondeu ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

/** time do iFut → elenco nosso (rosters.json), pelo nome */
export function slugFor(name: string): string | null {
  const n = norm(name);
  if (!n) return null;
  const rs = listRosters();
  return (
    rs.find((r) => norm(r.name) === n || norm(r.slug) === n)?.slug ??
    rs.find((r) => norm(r.name).startsWith(n) || n.startsWith(norm(r.name)))?.slug ??
    null
  );
}

let mem: Cache | null = null;
function readCache(): Cache | null {
  if (mem) return mem;
  try {
    mem = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
  } catch {
    mem = null;
  }
  return mem;
}

/** busca no iFut (cache de 5 min); sem internet → a última cópia, marcada como antiga */
export async function loadGames(force = false): Promise<Cache & { stale: boolean; error?: string }> {
  const c = readCache();
  if (!force && c && Date.now() - c.at < 5 * 60_000) return { ...c, stale: false };
  try {
    const champ = await getJson(`${API}/organizer/championships/${CHAMP}`);
    const season = champ.current_season_id;
    const [games, teams] = await Promise.all([
      getJson(`${API}/games?search[s]=date+asc&search[tournament_season_id_eq]=${season}`),
      getJson(`${API}/teams?search[s]=id+asc&search[registers_tournament_season_id_eq]=${season}`),
    ]);
    const byId = new Map<number, { name: string; logo: string | null }>(
      (teams as any[]).map((t) => [t.id, { name: String(t.name ?? '').trim(), logo: t.logo_url ?? null }]),
    );
    const side = (id: number | null, placeholder: string) => {
      const t = id ? byId.get(id) : undefined;
      const name = t?.name || placeholder || 'A definir';
      return { id, name, slug: t ? slugFor(name) : null, logo: t?.logo ?? null };
    };
    const out: Cache = {
      at: Date.now(),
      champName: String(champ.name ?? '').replace(/\s+/g, ' ').trim(),
      games: (games as any[]).map((g) => ({
        id: g.id,
        date: g.date ?? null,
        round: String(g.round ?? ''),
        field: String(g.field ?? '').trim(),
        home: side(g.home_team_id, g.home_placeholder),
        away: side(g.away_team_id, g.away_placeholder),
        homeScore: Number(g.home_score) || 0,
        awayScore: Number(g.away_score) || 0,
        finished: !!g.finished,
        liveLink: g.live_link || null,
        phase: g.phase_order ?? null,
      })),
    };
    // GRUPOS: o torneio da fase de rodadas → vagas (grupo + inscrição) → inscrição → time
    try {
      const g1 = (games as any[]).find((g) => (g.phase_order ?? 1) === 1 && g.tournament_id);
      if (g1) {
        const t = await getJson(`${API}/tournaments/${g1.tournament_id}`);
        const fase = (t.phases ?? []).find((p: any) => p.id === g1.phase_id) ?? (t.phases ?? [])[0];
        const regTeam = new Map<number, number>((t.registers ?? []).map((r: any) => [r.id, r.team_id]));
        const spots = (t.spots ?? []) as Array<{ group_id: number; register_id: number; phase_id: number }>;
        const grupos = ((fase?.groups ?? []) as Array<{ id: number; name: string }>).map((gr) => ({
          name: String(gr.name ?? '').trim(),
          teams: spots.filter((s) => s.group_id === gr.id && (!fase || s.phase_id === fase.id)).map((s) => regTeam.get(s.register_id)).filter((x): x is number => !!x),
        })).filter((gr) => gr.teams.length);
        if (grupos.length > 1) out.groups = grupos.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      }
    } catch { /* sem grupos: tabela única */ }
    mem = out;
    try {
      fs.writeFileSync(CACHE, JSON.stringify(out));
    } catch {
      /* sem disco? segue em memória */
    }
    return { ...out, stale: false };
  } catch (e) {
    const err = String((e as Error)?.message ?? e);
    if (c) return { ...c, stale: true, error: `sem acesso ao iFut agora (${err}) — usando a cópia de ${new Date(c.at).toLocaleString('pt-BR')}` };
    throw new Error(`sem acesso ao iFut (${err}) e nenhuma cópia salva ainda — conecte na internet uma vez`);
  }
}

/* ─────────────── aparência dos times (lembrada por time) ─────────────── */

function loadPresets(): Record<string, Preset> {
  try {
    return JSON.parse(fs.readFileSync(PRESETS, 'utf8'));
  } catch {
    return {};
  }
}
function savePresets(p: Record<string, Preset>) {
  try {
    fs.writeFileSync(PRESETS, JSON.stringify(p, null, 1));
  } catch {
    /* ignore */
  }
}
/** guarda o visual atual dos dois times (o que o operador ajustou) antes de trocar de jogo */
function rememberTeams(st: OverlayState) {
  const p = loadPresets();
  for (const side of ['home', 'away'] as Side[]) {
    const t = st.teams[side];
    const slug = t.slug ?? slugFor(t.name);
    if (!slug || /^Time (da Casa|Visitante)$/.test(t.name)) continue;
    p[slug] = { name: t.name, shortName: t.shortName, city: t.city, color: t.color, secondaryColor: t.secondaryColor, logoUrl: t.logoUrl, logoScale: t.logoScale };
  }
  savePresets(p);
}

/** escudo: o arquivo nosso (overlay/public/logos) ou baixa o do iFut uma vez */
export async function logoFor(slug: string | null, ifutLogo: string | null, ifutId: number | null): Promise<string | undefined> {
  try {
    const files = fs.readdirSync(LOGOS).filter((f) => /\.(png|webp|jpg)$/i.test(f));
    if (slug) {
      const s = norm(slug);
      const hit =
        files.find((f) => norm(f.replace(/\.\w+$/, '')) === s) ??
        files.find((f) => { const b = norm(f.replace(/\.\w+$/, '')); return b.length >= 4 && (s.startsWith(b) || b.startsWith(s)); }) ??
        // erros de digitação no nome do arquivo (ex: thr-dogs.png)
        files.find((f) => { const b = norm(f.replace(/\.\w+$/, '')); return b.length === s.length && [...b].filter((ch, i) => ch !== s[i]).length <= 1; });
      if (hit) return `/logos/${hit}`;
    }
    if (ifutLogo && ifutId) {
      const dir = path.join(LOGOS, 'uploads');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `ifut-${ifutId}.png`);
      if (!fs.existsSync(file)) {
        const r = await fetch(ifutLogo);
        if (r.ok) fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      }
      if (fs.existsSync(file)) return `/logos/uploads/ifut-${ifutId}.png`;
    }
  } catch {
    /* sem escudo */
  }
  return undefined;
}

/** cor principal do escudo (pixel saturado mais comum) */
async function colorFromLogo(logoUrl?: string): Promise<string | undefined> {
  if (!logoUrl) return undefined;
  try {
    const { Jimp } = await import('jimp');
    const img = await Jimp.read(path.join(LOGOS, logoUrl.replace(/^\/logos\//, '')));
    img.resize({ w: 48, h: 48 });
    const bins = new Map<string, { n: number; r: number; g: number; b: number }>();
    const d = img.bitmap.data;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b, a] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (a < 200 || mx - mn < 60 || mx < 50) continue; // transparente, cinza/branco/preto
      const k = `${r >> 5},${g >> 5},${b >> 5}`;
      const e = bins.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += g; e.b += b;
      bins.set(k, e);
    }
    const best = [...bins.values()].sort((a, b) => b.n - a.n)[0];
    if (!best) return undefined;
    const hex = (v: number) => Math.round(v / best.n).toString(16).padStart(2, '0');
    return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`;
  } catch {
    return undefined;
  }
}

async function teamFor(side: IfutGame['home']): Promise<Partial<TeamInfo>> {
  const preset = side.slug ? loadPresets()[side.slug] : undefined;
  if (preset) return { ...preset, slug: side.slug ?? undefined };
  const logoUrl = await logoFor(side.slug, side.logo, side.id);
  const color = (await colorFromLogo(logoUrl)) ?? '#1f9b46';
  const name = side.name.toUpperCase();
  const letters = norm(name).toUpperCase();
  return {
    name,
    shortName: letters.slice(0, 3) || 'TIM',
    city: '',
    color,
    secondaryColor: '#ffffff',
    logoUrl,
    logoScale: 1,
    slug: side.slug ?? undefined,
  };
}

/** jogadores do elenco (pro narrador/substituição/cartão reconhecerem) */
function playersOf(slug: string | null) {
  const r = slug ? getRoster(slug) : undefined;
  return (r?.players ?? []).map((p) => ({ number: p.number, name: (p.short || p.name).toUpperCase(), position: p.position as any, starter: false }));
}

/* ─────────────────────────── rotas ─────────────────────────── */

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export function registerIfut(
  app: Express,
  deps: {
    get: () => OverlayState;
    patch: (p: any) => void;
    resetGame: () => void;
    onNewMatch?: (m: { id: number; date: string; homeName: string; awayName: string }) => Promise<string | null | void> | void;
  },
): void {
  // seed: o visual dos times que já estão no placar vira o "lembrado"
  if (!fs.existsSync(PRESETS)) rememberTeams(deps.get());

  /* QUEM SEGUE NA COPA (pra lista de times da escalação): quem não entrou no mata-mata, ou perdeu um
     jogo do mata-mata já encerrado, está ELIMINADO. Antes do mata-mata ter times: ninguém. */
  app.get('/api/ifut/situacao', async (_req, res) => {
    try {
      const c = await loadGames();
      const real = (t: IfutGame['home']) => !!t.name && !/a definir/i.test(t.name);
      const chave = (t: IfutGame['home']) => t.slug || t.name;
      const liga = c.games.filter((g) => (g.phase ?? 1) === 1 || /rodada/i.test(g.round));
      const mata = c.games.filter((g) => !liga.includes(g) && real(g.home) && real(g.away));
      if (!mata.length) return res.json({ ok: true, definido: false, classificados: [], eliminados: [] });
      const todos = new Map<string, { slug: string | null; name: string }>();
      for (const g of liga) for (const t of [g.home, g.away]) if (real(t)) todos.set(chave(t), { slug: t.slug, name: t.name });
      const vivos = new Map<string, { slug: string | null; name: string }>();
      for (const g of mata) for (const t of [g.home, g.away]) vivos.set(chave(t), { slug: t.slug, name: t.name });
      // perdeu no mata-mata (empate no tempo = pênaltis, que o iFut não traz aqui: segue na lista de classificados)
      const caiu = new Set<string>();
      for (const g of mata) if (g.finished && g.homeScore !== g.awayScore) caiu.add(chave(g.homeScore < g.awayScore ? g.home : g.away));
      const classificados = [...vivos].filter(([k]) => !caiu.has(k)).map(([, t]) => t);
      const eliminados = [...todos].filter(([k]) => !vivos.has(k) || caiu.has(k)).map(([, t]) => t);
      res.json({ ok: true, definido: true, classificados, eliminados });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
  app.get('/api/ifut/games', async (req, res) => {
    try {
      const c = await loadGames(req.query.force === '1');
      const now = new Date();
      const today = dayKey(now);
      const withDate = c.games.filter((g) => g.date);
      res.json({
        ok: true,
        champName: c.champName,
        stale: c.stale,
        warning: c.error,
        fetchedAt: c.at,
        today: withDate.filter((g) => dayKey(new Date(g.date!)) === today),
        upcoming: withDate.filter((g) => new Date(g.date!).getTime() > now.getTime() && dayKey(new Date(g.date!)) !== today).slice(0, 12),
        recent: withDate.filter((g) => g.finished).slice(-6).reverse(),
        current: deps.get().match ?? null,
      });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  /** configura o jogo escolhido. Body { id } */
  app.post('/api/ifut/setup', async (req, res) => {
    try {
      const c = await loadGames();
      const g = c.games.find((x) => x.id === Number(req.body?.id));
      if (!g) return res.json({ ok: false, error: 'jogo não encontrado no calendário' });
      if (!g.home.id || !g.away.id) return res.json({ ok: false, error: 'esse jogo ainda não tem os times definidos' });
      rememberTeams(deps.get());
      const [home, away] = await Promise.all([teamFor(g.home), teamFor(g.away)]);
      const st = deps.get();
      deps.patch({
        teams: { home: { ...st.teams.home, ...home }, away: { ...st.teams.away, ...away } },
        lineups: {
          home: { formation: '4-2-3-1', coach: '', players: playersOf(g.home.slug) },
          away: { formation: '4-2-3-1', coach: '', players: playersOf(g.away.slug) },
        },
        // escalação do jogo anterior sai (o narrador não confunde jogadores)
        lineupStore: { home: null, away: null },
        lineupBoard: { visible: false, step: 0 },
        match: { ifutId: g.id, date: g.date ?? '', round: g.round, field: g.field, homeName: g.home.name, awayName: g.away.name },
      });
      deps.resetGame();
      const folder = await deps.onNewMatch?.({ id: g.id, date: g.date ?? '', homeName: g.home.name, awayName: g.away.name });
      res.json({
        folder: folder || undefined,
        ok: true,
        home: { name: home.name, slug: g.home.slug },
        away: { name: away.name, slug: g.away.slug },
        notes: [
          !g.home.slug && `não achei o elenco de "${g.home.name}" — sem fotos/nomes dos jogadores`,
          !g.away.slug && `não achei o elenco de "${g.away.name}" — sem fotos/nomes dos jogadores`,
        ].filter(Boolean),
      });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
}
