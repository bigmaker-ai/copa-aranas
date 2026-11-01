import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { BracketFase, BracketJogo, BracketTeam, Cue, OverlayState, Side, TableRow } from '@aranas/shared';
import { loadGames, logoFor, slugFor, type IfutGame } from './ifut.js';

/**
 * TABELA AO VIVO + GOL EM OUTRO JOGO
 *  - classificação da fase de rodadas calculada aqui (pontos, vitórias, saldo, gols pró — bate com o
 *    iFut) com os jogos encerrados + o placar AO VIVO do nosso jogo e dos outros jogos do dia
 *  - quando um time passa outro → a tabela entra no ar: na ordem antiga, e a linha do time desliza
 *    pra posição nova (som suave)
 *  - gol num outro jogo do dia (iFut atualizado ao vivo ou o operador apertando +1 no painel) →
 *    bolinha embaixo (som mais alto) + o placar daquele jogo
 *  - nunca entra durante replay: espera voltar ao vivo
 */

const CFG_FILE = path.resolve(process.cwd(), 'tabela.json');
const PRESETS = path.resolve(process.cwd(), 'team-presets.json');
/** vencedores: jogo do mata-mata empatado (pênaltis — o iFut não diz quem passou) → quem o operador marcou */
interface Cfg { auto: boolean; otherGoals: boolean; minGapSec: number; vencedores?: Record<string, Side> }
/** placar dos outros jogos (manual ou o último lido do iFut) */
interface Live { home: number; away: number; at: number; manual: boolean }

const isLeague = (g: IfutGame) => (g.phase != null ? g.phase === 1 : /rodada/i.test(g.round));
const sameDay = (iso: string | null, d = new Date()) => !!iso && new Date(iso).toDateString() === d.toDateString();

export function registerTabela(app: Express, deps: { get: () => OverlayState; cue: (c: Cue) => void }) {
  let cfg: Cfg = { auto: true, otherGoals: true, minGapSec: 90 };
  let groups: Array<{ name: string; teams: number[] }> = [];
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) }; } catch { /* padrão */ }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));

  let games: IfutGame[] = [];
  let champ = '';
  let error = '';
  const live = new Map<number, Live>(); // jogo do iFut → placar ao vivo
  const looks = new Map<number, { short?: string; logo?: string }>();

  /** sigla e escudo de cada time (o que o sistema já usa no placar; senão o do iFut) */
  async function look(t: IfutGame['home']): Promise<{ short?: string; logo?: string }> {
    if (!t.id) return {};
    if (looks.has(t.id)) return looks.get(t.id)!;
    let short: string | undefined;
    let logo: string | undefined;
    try {
      const p = JSON.parse(fs.readFileSync(PRESETS, 'utf8')) as Record<string, { shortName?: string; logoUrl?: string }>;
      const k = t.slug ?? slugFor(t.name);
      if (k && p[k]) { short = p[k].shortName; logo = p[k].logoUrl; }
    } catch { /* sem presets */ }
    if (!logo) logo = await logoFor(t.slug ?? slugFor(t.name), t.logo, t.id).catch(() => undefined);
    const v = { short, logo };
    looks.set(t.id, v);
    return v;
  }

  async function refresh(force = false) {
    try {
      const c = await loadGames(force);
      champ = c.champName;
      groups = c.groups ?? [];
      error = c.error ?? '';
      const prev = new Map(games.map((g) => [g.id, g]));
      games = c.games;
      for (const g of games) for (const t of [g.home, g.away]) void look(t);
      // gol num outro jogo pelo iFut: placar subiu desde a última leitura
      for (const g of games) {
        const p = prev.get(g.id);
        if (!p || g.id === ourId() || !sameDay(g.date)) continue;
        const cur = live.get(g.id);
        if (cur?.manual) continue; // o operador está cuidando desse jogo
        const before = { home: cur?.home ?? p.homeScore, away: cur?.away ?? p.awayScore };
        if (g.homeScore > before.home) otherGoal(g, 'home', g.homeScore, g.awayScore);
        else if (g.awayScore > before.away) otherGoal(g, 'away', g.homeScore, g.awayScore);
        if (g.homeScore !== before.home || g.awayScore !== before.away) live.set(g.id, { home: g.homeScore, away: g.awayScore, at: Date.now(), manual: false });
      }
      check('ifut');
    } catch (e) {
      error = String((e as Error)?.message ?? e);
    }
  }

  const ourId = () => deps.get().match?.ifutId ?? -1;
  const ourLive = () => {
    const st = deps.get();
    const p = st.clock.period;
    return p !== 'PRE' && p !== 'FT' ? { home: st.score.home, away: st.score.away } : null;
  };

  /** a classificação de CADA GRUPO (mesma conta da geral, só os times do grupo); sem grupos = uma tabela só */
  function porGrupo(): Array<{ name: string; rows: TableRow[] }> {
    const all = table();
    if (!groups.length) return [{ name: '', rows: all }];
    return groups.map((g) => ({ name: g.name, rows: all.filter((r) => g.teams.includes(r.id)) }));
  }
  /** o que dá pra pôr no ar: o MATA-MATA (quando começou, vem primeiro) + cada grupo + a GERAL */
  function opcoes(): Array<{ name: string; rows: TableRow[] }> {
    const gs = porGrupo();
    const base = gs.length > 1 ? [...gs, { name: 'GERAL', rows: table() }] : gs;
    return chave() ? [{ name: MATA, rows: [] }, ...base] : base;
  }

  /* ── MATA-MATA: quartas → semi → final (o que o iFut tiver; o resto sai dos vencedores) ── */
  const MATA = 'MATA-MATA';
  const real = (t: IfutGame['home']) => !!t.name && !/a definir/i.test(t.name);
  const faseDe = (g: IfutGame) => (/oitava/i.test(g.round) ? 0 : /quarta/i.test(g.round) ? 1 : /semi/i.test(g.round) ? 2 : /final/i.test(g.round) ? 3 : -1);
  const DIAS = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
  const quando = (iso: string | null) => {
    if (!iso) return undefined;
    const d = new Date(iso);
    return `${DIAS[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  /** quem passou: placar, ou (empate encerrado) quem o operador marcou */
  function vencedor(g: IfutGame, hs: number, as: number, fim: boolean): Side | null {
    if (!fim) return null;
    if (hs !== as) return hs > as ? 'home' : 'away';
    return cfg.vencedores?.[String(g.id)] ?? null;
  }
  function jogoDe(g: IfutGame): BracketJogo & { _win: BracketTeam | null } {
    const ol = g.id === ourId() ? ourLive() : null;
    const lv = live.get(g.id);
    const hs = ol && !g.finished ? ol.home : lv && !g.finished && sameDay(g.date) ? lv.home : g.homeScore;
    const as = ol && !g.finished ? ol.away : lv && !g.finished && sameDay(g.date) ? lv.away : g.awayScore;
    const aoVivo = !g.finished && (!!ol || (!!lv && sameDay(g.date)));
    const conta = g.finished || aoVivo;
    const w = vencedor(g, hs, as, g.finished);
    const time = (t: IfutGame['home'], sc: number, side: Side): BracketTeam => real(t)
      ? { name: t.name, short: looks.get(t.id ?? -1)?.short, logo: looks.get(t.id ?? -1)?.logo, score: conta ? sc : null, win: w === side }
      : { name: 'A DEFINIR' };
    const home = time(g.home, hs, 'home'), away = time(g.away, as, 'away');
    return { home, away, fim: g.finished, aoVivo, quando: g.finished || aoVivo ? undefined : quando(g.date), penaltis: g.finished && hs === as, _win: w === 'home' ? home : w === 'away' ? away : null };
  }
  /** fases do mata-mata pro card (null = ainda não começou) */
  function chave(): BracketFase[] | null {
    const ko = games.filter((g) => !isLeague(g) && faseDe(g) >= 0).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.id - b.id);
    const primeira = Math.min(...ko.filter((g) => real(g.home) && real(g.away)).map(faseDe));
    if (!Number.isFinite(primeira)) return null;
    const NOMES = ['OITAVAS', 'QUARTAS', 'SEMIFINAL', 'FINAL'];
    const fases: BracketFase[] = [];
    let anteriores: Array<BracketTeam | null> = [];
    for (let f = primeira; f <= 3; f++) {
      const doIfut = ko.filter((g) => faseDe(g) === f && real(g.home) && real(g.away));
      const precisa = 2 ** (3 - f);
      let jogos: Array<BracketJogo & { _win: BracketTeam | null }>;
      if (doIfut.length >= precisa || f === primeira) jogos = doIfut.map(jogoDe);
      else {
        // fase que o iFut ainda não publicou: os vencedores da fase anterior, 2 a 2 (1º x 2º, 3º x 4º…)
        const vaga = (t: BracketTeam | null): BracketTeam => (t ? { name: t.name, short: t.short, logo: t.logo } : { name: 'A DEFINIR' });
        const ifutDaFase = ko.filter((g) => faseDe(g) === f);
        jogos = Array.from({ length: precisa }, (_, i) => {
          const g = ifutDaFase[i];
          return { home: vaga(anteriores[2 * i] ?? null), away: vaga(anteriores[2 * i + 1] ?? null), fim: false, quando: g ? quando(g.date) : undefined, _win: null };
        });
      }
      anteriores = jogos.map((j) => j._win);
      fases.push({ nome: NOMES[f], jogos: jogos.map(({ _win, ...j }) => j) });
    }
    return fases;
  }
  /** o card do chaveamento no ar */
  function showChave() {
    const fases = chave();
    if (!fases) return false;
    lastShow = Date.now();
    deps.cue({ name: 'bracket', title: `${champ || 'COPA ARANÃS'} · MATA-MATA`.toUpperCase(), fases });
    console.log('[tabela] mata-mata no ar');
    return true;
  }
  const tituloDe = (grupo: string) => `${champ || 'CLASSIFICAÇÃO'}${grupo ? ` · ${grupo}` : ''}`.toUpperCase();

  /** a classificação agora (com os placares ao vivo) */
  function table(): TableRow[] {
    const rows = new Map<number, TableRow & { gp: number }>();
    const row = (t: IfutGame['home']) => {
      if (!t.id) return null;
      if (!rows.has(t.id)) { const lk = looks.get(t.id) ?? {}; rows.set(t.id, { id: t.id, name: t.name, short: lk.short, logo: lk.logo, pts: 0, j: 0, v: 0, sg: 0, gp: 0 }); }
      return rows.get(t.id)!;
    };
    const our = ourId();
    for (const g of games.filter(isLeague)) {
      const h = row(g.home), a = row(g.away);
      if (!h || !a) continue;
      let hs = g.homeScore, as = g.awayScore, counts = g.finished, isLive = false;
      const ol = g.id === our ? ourLive() : null;
      const lv = live.get(g.id);
      if (ol && !g.finished) { hs = ol.home; as = ol.away; counts = true; isLive = true; }
      else if (lv && !g.finished && sameDay(g.date)) { hs = lv.home; as = lv.away; counts = true; isLive = true; }
      if (!counts) continue;
      for (const [r, gf, ga] of [[h, hs, as], [a, as, hs]] as const) {
        r.j++; r.gp += gf; r.sg += gf - ga;
        if (gf > ga) { r.v++; r.pts += 3; } else if (gf === ga) r.pts += 1;
        if (isLive) r.live = true;
      }
    }
    return [...rows.values()]
      .sort((x, y) => y.pts - x.pts || y.v - x.v || y.sg - x.sg || y.gp - x.gp || x.name.localeCompare(y.name))
      .map(({ gp: _gp, ...r }) => r);
  }

  /* ── quando alguém passa alguém: anima ── */
  const last = new Map<string, TableRow[]>(); // por grupo
  let lastShow = 0;
  let pendingShow: { before: TableRow[]; after: TableRow[]; mover?: number; grupo: string } | null = null;
  function check(_why: string) {
    for (const g of porGrupo()) {
      const now = g.rows;
      const prev = last.get(g.name);
      last.set(g.name, now);
      if (!prev?.length) continue;
      const a = new Map(prev.map((r, i) => [r.id, i]));
      // quem subiu mais (só conta mudança de ORDEM dentro do grupo)
      let mover: number | undefined;
      let best = 0;
      for (const [i, r] of now.entries()) { const was = a.get(r.id); if (was != null && was - i > best) { best = was - i; mover = r.id; } }
      if (mover != null && cfg.auto && deps.get().clock.period !== 'PRE') {
        pendingShow = { before: pendingShow?.grupo === g.name ? pendingShow.before : prev, after: now, mover, grupo: g.name };
      }
    }
  }
  // entra só ao vivo (sem replay), com intervalo mínimo entre uma e outra
  setInterval(() => {
    if (!pendingShow) return;
    const st = deps.get();
    if (st.replay?.active || otherBusyUntil > Date.now()) return;
    if (Date.now() - lastShow < cfg.minGapSec * 1000) return;
    const p = pendingShow;
    pendingShow = null;
    show(p.before, p.after, p.mover, p.grupo);
  }, 1000);
  function show(before: TableRow[], after: TableRow[], mover?: number, grupo = '') {
    lastShow = Date.now();
    deps.cue({ name: 'table', title: tituloDe(grupo), before, after, mover });
    console.log(`[tabela] no ar${mover ? ` — ${after.find((r) => r.id === mover)?.name} subiu` : ''}`);
  }

  /* ── gol em outro jogo ── */
  let otherBusyUntil = 0;
  function otherGoal(g: IfutGame, side: Side, hs: number, as: number) {
    if (!cfg.otherGoals) return;
    const go = () => {
      const st = deps.get();
      if (st.replay?.active) return void setTimeout(go, 1500); // espera o replay acabar
      const hl = looks.get(g.home.id ?? -1) ?? {}, al = looks.get(g.away.id ?? -1) ?? {};
      otherBusyUntil = Date.now() + 9000;
      deps.cue({ name: 'otherGoal', home: g.home.name, away: g.away.name, homeShort: hl.short, awayShort: al.short, homeLogo: hl.logo, awayLogo: al.logo, homeScore: hs, awayScore: as, side });
      console.log(`[tabela] gol em outro jogo: ${g.home.name} ${hs} x ${as} ${g.away.name}`);
    };
    go();
  }

  // iFut a cada 1 min com o jogo rolando (a cada 5 min parado); o nosso placar a cada 2 s
  void refresh(true);
  setInterval(() => {
    const p = deps.get().clock.period;
    void refresh(p === '1H' || p === '2H' || p === 'HT' || p === 'ET1' || p === 'ET2');
  }, 60_000);
  let lastOur = '';
  setInterval(() => {
    const o = ourLive();
    const k = o ? `${o.home}-${o.away}` : '';
    if (k !== lastOur) { lastOur = k; check('nosso placar'); }
  }, 2000);

  /* ── rotas ── */
  const others = () =>
    games
      .filter((g) => sameDay(g.date) && g.id !== ourId())
      .map((g) => {
        const lv = live.get(g.id);
        return { id: g.id, home: g.home.name, away: g.away.name, date: g.date, homeScore: lv?.home ?? g.homeScore, awayScore: lv?.away ?? g.awayScore, finished: g.finished, manual: !!lv?.manual, league: isLeague(g) };
      });
  app.get('/api/tabela', (_req, res) => res.json({ ok: true, ...cfg, champ, error, table: table(), groups: opcoes(), chave: chave(), empates: empates(), others: others(), pending: !!pendingShow }));
  /** jogos do mata-mata encerrados empatados (pênaltis): o operador diz quem passou */
  function empates() {
    return games.filter((g) => !isLeague(g) && faseDe(g) >= 0 && g.finished && real(g.home) && real(g.away) && g.homeScore === g.awayScore)
      .map((g) => ({ id: g.id, home: g.home.name, away: g.away.name, placar: `${g.homeScore} x ${g.awayScore}`, passou: cfg.vencedores?.[String(g.id)] ?? null }));
  }
  app.post('/api/tabela/vencedor', (req, res) => {
    const id = String(req.body?.id ?? '');
    const side = req.body?.side === 'away' ? 'away' : req.body?.side === 'home' ? 'home' : null;
    cfg.vencedores = { ...(cfg.vencedores ?? {}) };
    if (side) cfg.vencedores[id] = side; else delete cfg.vencedores[id];
    save();
    res.json({ ok: true });
  });
  app.post('/api/tabela/cfg', (req, res) => {
    const b = req.body ?? {};
    if (typeof b.auto === 'boolean') cfg.auto = b.auto;
    if (typeof b.otherGoals === 'boolean') cfg.otherGoals = b.otherGoals;
    const m = Number(b.minGapSec);
    if (Number.isFinite(m) && m >= 0 && m <= 900) cfg.minGapSec = m;
    save();
    res.json({ ok: true });
  });
  /** +1 / −1 num outro jogo (o operador acompanhando pelo grupo/WhatsApp) */
  app.post('/api/tabela/score', (req, res) => {
    const g = games.find((x) => x.id === Number(req.body?.id));
    if (!g) return res.json({ ok: false, error: 'jogo não encontrado' });
    const side: Side = req.body?.side === 'away' ? 'away' : 'home';
    const d = Number(req.body?.delta) || 1;
    const cur = live.get(g.id) ?? { home: g.homeScore, away: g.awayScore, at: 0, manual: true };
    const next = { ...cur, [side]: Math.max(0, cur[side] + d), at: Date.now(), manual: true };
    live.set(g.id, next);
    if (d > 0) otherGoal(g, side, next.home, next.away);
    check('manual');
    res.json({ ok: true, homeScore: next.home, awayScore: next.away });
  });
  /** mostra a tabela agora (botão do painel) */
  /** mostra a tabela agora (de um grupo: { grupo: 'Grupo A' }; sem grupo = a primeira/única) */
  app.post('/api/tabela/show', (req, res) => {
    const gs = opcoes();
    const g = gs.find((x) => x.name === String(req.body?.grupo ?? '')) ?? gs[0];
    if (g.name === MATA) return res.json(showChave() ? { ok: true, grupo: MATA } : { ok: false, error: 'o mata-mata ainda não começou' });
    show(g.rows, g.rows, undefined, g.name);
    res.json({ ok: true, grupo: g.name });
  });
  app.post('/api/tabela/refresh', async (_req, res) => { await refresh(true); res.json({ ok: true, error }); });
}
