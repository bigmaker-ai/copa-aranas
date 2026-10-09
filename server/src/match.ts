import { elapsedInPeriodMs } from '@aranas/shared';
import type { Cue, MatchEvent, OverlayState, Side } from '@aranas/shared';
import { getRoster } from './lineup.js';

/**
 * MOMENTOS DO JOGO — cada acontecimento vira um PACOTE de ações no overlay/relógio,
 * e o leitor de frases do narrador (texto → acontecimento sugerido).
 */

export interface MatchDeps {
  get: () => OverlayState;
  /** dispara um cue (mesmo caminho do painel: atualiza visibilidade + manda pro overlay) */
  cue: (cue: Cue) => void;
  score: (team: Side, delta: number) => void;
  clock: (op: Parameters<import('./state-store.js').StateStore['clock']>[0]) => void;
  /** mostra a escalação de um time inteira (revelada) */
  lineup: (team: Side) => { ok: boolean; error?: string };
  /** registra uma cobrança na disputa de pênaltis */
  penKick?: (team: Side | undefined, scored: boolean) => { ok: boolean; error?: string };
}

export interface RosterPlayer {
  name: string;
  number: number;
  photo?: string;
  side: Side;
  /** nome completo (o narrador às vezes fala o nome inteiro em vez do apelido) */
  alias?: string;
}

/** jogadores dos dois times: escalação salva (com foto) + elenco do placar */
export function rosterOf(state: OverlayState): RosterPlayer[] {
  const out: RosterPlayer[] = [];
  const seen = new Set<string>();
  const st = state as OverlayState & { lineupStore?: Partial<Record<Side, { starters?: any[]; reserves?: any[] }>> };
  for (const side of ['home', 'away'] as Side[]) {
    const board = st.lineupStore?.[side];
    for (const p of [...(board?.starters ?? []), ...(board?.reserves ?? [])]) {
      if (!p?.name) continue;
      const k = `${side}|${p.number}|${p.name}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ name: String(p.name), number: Number(p.number) || 0, photo: p.photo, side });
    }
    // elenco completo do time configurado (fotos), pra quem não está na escalação salva
    const slug = state.teams[side]?.slug;
    for (const p of (slug ? getRoster(slug)?.players : undefined) ?? []) {
      const nm = String(p.short || p.name).toUpperCase();
      if (out.some((x) => x.side === side && x.number === p.number)) continue;
      out.push({ name: nm, number: p.number, photo: p.photo, side, alias: p.name });
    }
    for (const p of state.lineups?.[side]?.players ?? []) {
      if (out.some((x) => x.side === side && (x.number === p.number || norm(x.name) === norm(p.name)))) continue;
      out.push({ name: p.name, number: p.number, side });
    }
  }
  return out;
}

/* ─────────────────────────── pacotes de ações ─────────────────────────── */

export function applyMatchEvent(ev: MatchEvent, d: MatchDeps): { ok: boolean; error?: string } {
  const st = d.get();
  const findP = (side: Side, name?: string, num?: number) =>
    rosterOf(st).find((p) => p.side === side && ((num && p.number === num) || (name && norm(p.name) === norm(name))));
  const tag = (p: RosterPlayer | undefined, name?: string, num?: number) =>
    p ? `${p.number ? p.number + ' - ' : ''}${p.name}` : [num, name].filter(Boolean).join(' - ') || undefined;

  switch (ev.kind) {
    case 'kickoff':
      d.clock({ action: 'period', period: '1H' });
      d.clock({ action: 'start' });
      d.cue({ name: 'scoreboard:show' });
      d.cue({ name: 'period', kind: 'kickoff' });
      return { ok: true };
    case 'halftime':
      d.clock({ action: 'pause' });
      d.clock({ action: 'period', period: 'HT' });
      d.cue({ name: 'period', kind: 'halftime' });
      d.cue({ name: 'scoreboard:hide' });
      return { ok: true };
    case 'second_half':
      d.clock({ action: 'period', period: '2H' });
      d.clock({ action: 'start' });
      d.cue({ name: 'scoreboard:show' });
      d.cue({ name: 'period', kind: 'second_half' });
      return { ok: true };
    case 'fulltime':
      d.clock({ action: 'pause' });
      d.clock({ action: 'period', period: 'FT' });
      d.cue({ name: 'period', kind: 'fulltime' });
      d.cue({ name: 'scoreboard:hide' });
      return { ok: true };
    case 'goal': {
      d.score(ev.team, +1);
      const p = findP(ev.team, ev.player, ev.number);
      d.cue({ name: 'goal', team: ev.team, player: tag(p, ev.player, ev.number) });
      return { ok: true };
    }
    case 'pen_kick':
      return d.penKick ? d.penKick(ev.team, ev.scored) : { ok: false, error: 'pênaltis indisponível' };
    case 'goal_cancel': {
      if ((st.score[ev.team] ?? 0) <= 0) return { ok: false, error: `${st.teams[ev.team].name} não tem gol pra anular` };
      d.score(ev.team, -1);
      return { ok: true };
    }
    case 'card': {
      const p = findP(ev.team, ev.player, ev.number);
      d.cue({
        name: 'card',
        team: ev.team,
        card: ev.card,
        player: p?.name ?? ev.player,
        number: p?.number || ev.number,
        photo: p?.photo,
      });
      return { ok: true };
    }
    case 'sub': {
      const pin = findP(ev.team, ev.playerIn, ev.numberIn);
      const pout = findP(ev.team, ev.playerOut, ev.numberOut);
      d.cue({
        name: 'sub',
        team: ev.team,
        playerIn: pin?.name ?? ev.playerIn ?? (ev.numberIn ? `Camisa ${ev.numberIn}` : '—'),
        playerOut: pout?.name ?? ev.playerOut ?? (ev.numberOut ? `Camisa ${ev.numberOut}` : '—'),
        numberIn: pin?.number || ev.numberIn,
        numberOut: pout?.number || ev.numberOut,
        photoIn: pin?.photo,
        photoOut: pout?.photo,
      });
      return { ok: true };
    }
    case 'lineup':
      return d.lineup(ev.team);
  }
  return { ok: false, error: 'evento desconhecido' };
}

/** texto do botão de confirmação */
export function eventLabel(ev: MatchEvent, st: OverlayState): string {
  const team = 'team' in ev && ev.team ? st.teams[ev.team]?.name : '';
  const who = (name?: string, num?: number) => [num ? `${num}` : '', name ?? ''].filter(Boolean).join(' ');
  switch (ev.kind) {
    case 'kickoff': return '▶ COMEÇA O JOGO (placar entra + relógio corre)';
    case 'halftime': return '⏸ INTERVALO (placar sai + tela do intervalo)';
    case 'second_half': return '▶ 2º TEMPO (placar entra + relógio do 2º tempo)';
    case 'fulltime': return '🏁 FIM DE JOGO (placar sai + tela final)';
    case 'goal_cancel': return `❌ GOL ANULADO — tira 1 do ${team}`;
    case 'pen_kick': return `${ev.scored ? '✅ PÊNALTI CONVERTIDO' : '❌ PÊNALTI PERDIDO'}${ev.team ? ` — ${team}` : ''}`;
    case 'goal': return `⚽ GOL do ${team}${who(ev.player, ev.number) ? ' — ' + who(ev.player, ev.number) : ''}`;
    case 'card': return `${ev.card === 'red' ? '🟥 VERMELHO' : '🟨 AMARELO'} — ${team}${who(ev.player, ev.number) ? ' — ' + who(ev.player, ev.number) : ''}`;
    case 'sub': return `🔁 SUBSTITUIÇÃO ${team}: sai ${who(ev.playerOut, ev.numberOut) || '?'} · entra ${who(ev.playerIn, ev.numberIn) || '?'}`;
    case 'lineup': return `📋 ESCALAÇÃO do ${team}`;
  }
  return '?';
}

/* ─────────────────────────── leitor do narrador ─────────────────────────── */

export function norm(s: string): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** semelhança 0–1 (Levenshtein) */
export function sim(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

/** palavras que não identificam ninguém (evita "da", "silva" sozinho achar jogador errado) */
const STOP = new Set(['de', 'da', 'do', 'dos', 'das', 'e', 'o', 'a', 'jr', 'junior', 'filho', 'neto']);

interface Hit {
  p: RosterPlayer;
  at: number; // posição (índice da palavra) no texto
  score: number;
}

/** acha jogadores citados (nome/apelido parecido, ou "camisa 10") */
function findPlayers(words: string[], roster: RosterPlayer[], teamHint: Side | null): Hit[] {
  const hits: Hit[] = [];
  for (const p of roster) {
    const toks = [...new Set(norm(`${p.name} ${p.alias ?? ''}`).split(' '))].filter((t) => t.length >= 3 && !STOP.has(t));
    let best: Hit | null = null;
    for (let i = 0; i < words.length; i++) {
      // nome completo de 2 palavras
      if (toks.length >= 2 && i + 1 < words.length) {
        const s2 = sim(`${words[i]} ${words[i + 1]}`, `${toks[0]} ${toks[1]}`);
        if (s2 >= 0.8 && (!best || s2 + 0.2 > best.score)) best = { p, at: i, score: s2 + 0.2 };
      }
      for (const t of toks) {
        if (t.length < 4) continue; // nomes muito curtos só valem por inteiro
        const s1 = sim(words[i], t);
        const need = t.length >= 6 ? 0.8 : 0.86;
        if (s1 >= need && (!best || s1 > best.score)) best = { p, at: i, score: s1 };
      }
    }
    if (best) hits.push(best);
  }
  // "camisa 10" / "numero 10" / "o 10"
  const NUM_WORDS: Record<string, number> = { um: 1, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20 };
  for (let i = 0; i + 1 < words.length; i++) {
    if (!/^(camisa|numero|n)$/.test(words[i])) continue;
    const n = Number(words[i + 1]) || NUM_WORDS[words[i + 1]];
    if (!n) continue;
    for (const p of roster) if (p.number === n && (!teamHint || p.side === teamHint)) hits.push({ p, at: i + 1, score: teamHint ? 0.95 : 0.7 });
  }
  // o mesmo jogador uma vez só (melhor nota)
  const by = new Map<string, Hit>();
  for (const h of hits) {
    const k = `${h.p.side}|${h.p.number}|${h.p.name}`;
    if (!by.get(k) || by.get(k)!.score < h.score) by.set(k, h);
  }
  return [...by.values()].sort((a, b) => a.at - b.at);
}

const NUMS: Record<string, number> = { um: 1, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20 };
/** número de camisa dito ("camisa 10", "número dez") — mesmo que não esteja no cadastro */
export function numberSaid(words: string[]): number | undefined {
  for (let i = 0; i + 1 < words.length; i++) {
    if (!/^(camisa|numero)$/.test(words[i])) continue;
    const n = Number(words[i + 1]) || NUMS[words[i + 1]];
    if (n && n < 100) return n;
  }
  return undefined;
}

/* palavras que começam com maiúscula mas não são nome de jogador */
const NOT_NAME = new Set([
  'gol', 'golaco', 'golaço', 'que', 'ele', 'ela', 'ali', 'aqui', 'camisa', 'numero', 'time', 'bola', 'rede', 'pra', 'para',
  'dentro', 'placar', 'meus', 'amigos', 'ouvintes', 'copa', 'juiz', 'arbitro', 'olha', 'vai', 'foi', 'esta', 'sim', 'nao',
  'muito', 'mais', 'agora', 'gente', 'senhoras', 'senhores', 'torcida', 'campo', 'area', 'goleiro', 'zagueiro', 'atacante',
  'lateral', 'meia', 'volante', 'centroavante', 'artilheiro', 'craque', 'menino', 'garoto', 'cara', 'mae', 'deus', 'nossa',
  'minha', 'senhora', 'emocao', 'lindo', 'linda', 'bonito', 'primeiro', 'segundo', 'tempo', 'minutos', 'aranas',
]);
/**
 * Nome que o narrador falou, quando não é ninguém do cadastro (apelido, jogador novo…).
 * O Whisper escreve nome próprio com maiúscula: pega a 1ª sequência (até 2 palavras) com
 * maiúscula que não seja começo de frase, nome de time nem palavra comum.
 */
export function rawPlayerName(raw: string, st: OverlayState): string | undefined {
  const teamWords = new Set(
    (['home', 'away'] as Side[]).flatMap((s) => norm(`${st.teams[s].name} ${st.teams[s].shortName ?? ''} ${st.teams[s].city ?? ''}`).split(' ')),
  );
  const toks = String(raw ?? '').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const clean = toks[i].replace(/^[^A-Za-zÀ-ÿ]+|[^A-Za-zÀ-ÿ]+$/g, '');
    const startOfSentence = i === 0 || /[.!?…]$/.test(toks[i - 1]);
    const n = norm(clean);
    const ok = /^[A-ZÀ-Ý][a-zà-ÿ]+$/.test(clean) && !startOfSentence && n.length >= 3 && !NOT_NAME.has(n) && !teamWords.has(n) && !/^go+l/.test(n);
    if (ok) {
      out.push(clean);
      if (out.length === 2 || /[,.!?;]$/.test(toks[i])) break;
    } else if (out.length) break;
  }
  return out.length ? out.join(' ') : undefined;
}

/** time citado (nome, sigla, cidade) → posição */
function findTeams(text: string, st: OverlayState): Array<{ side: Side; at: number }> {
  const out: Array<{ side: Side; at: number }> = [];
  for (const side of ['home', 'away'] as Side[]) {
    const t = st.teams[side];
    const names = [t.name, t.shortName, t.city?.split('-')[0]]
      .map((x) => norm(x ?? ''))
      .filter((x) => x.length >= 3);
    let hit = -1;
    for (const nm of names) {
      const i = text.indexOf(nm);
      if (i >= 0) { hit = i; break; }
    }
    // o Whisper erra o nome ("Raca Toco", "Hanca Toco"): procura trechos parecidos (mesmo nº de palavras)
    if (hit < 0) {
      const words = text.split(' ');
      for (const nm of names) {
        const n = nm.split(' ').length;
        if (nm.length < 5) continue; // sigla curta só vale exata
        for (let k = 0; k + n <= words.length && hit < 0; k++) {
          const win = words.slice(k, k + n).join(' ');
          if (Math.abs(win.length - nm.length) <= 3 && sim(win, nm) >= (nm.length >= 8 ? 0.78 : 0.84)) hit = words.slice(0, k).join(' ').length + (k ? 1 : 0);
        }
        if (hit >= 0) break;
      }
    }
    if (hit >= 0) out.push({ side, at: hit });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** frase de LANCE (não é gol): vira lance marcado pros replays/melhores momentos */
const RE_CHANCE = /\bquase\b|\bna trave\b|\btravessao\b|\bque chance\b|\bque lance\b|\bperde(u)? (o gol|a chance|uma chance)\b|\bdefend(e|eu)\b|\bque defesa\b|\bsalv(a|ou) (em cima|o goleiro|na linha)|\bpor pouco\b|\bpassou perto\b|\bra(s|z)pando\b|\buh+\b|\buu+h\b/;
/** "vai começar", "daqui a pouco"… — o início ainda NÃO aconteceu */
export function saysNotYet(raw: string): boolean {
  return RE.notYet.test(norm(raw));
}

/** a frase fala que o gol foi anulado? */
export function isAnnul(raw: string): boolean {
  return RE.annul.test(norm(raw));
}
/** time citado na frase (nome, sigla, cidade ou um jogador dele) */
export function sideMentioned(raw: string, st: OverlayState): Side | null {
  const text = norm(raw);
  const teams = findTeams(text, st);
  if (teams[0]) return teams[0].side;
  const p = findPlayers(text.split(' '), rosterOf(st), null)[0];
  return p?.p.side ?? null;
}

export function isChance(raw: string): boolean {
  const t = norm(raw);
  return RE_CHANCE.test(t) && !RE.goal.test(t.replace(/quase (o )?gol/g, ''));
}

const RE = {
  goal: /\bgo{2,}l+o*\b|\bgolo\b|\bgol gol\b|\babre o placar\b|\bestuf\w* (a )?rede\b|\bamplia o placar\b|\bempata o jogo\b|\b(gol|gou|goal|gol+|gau|go)\s+(do|da|de|dos|das)\b|^(e |e o )?(gou|goal|gouda|goldo|godunha|gooo+\w*|gol)\b|\be gol\b|\bgol (do|da|de|dele|deles)\b|\bgolaco\b|\bbalanca (a|as) rede|\bpra dentro do gol\b|\bmandou pra rede\b/,
  goalNo: /\bquase\b|\bpor pouco\b|\bnao (sai|saiu|entrou|entra|sai o)\b|\blembr\w*|\brelembr\w*|\brecord\w*|\bperde(u)?\b|\bperdi(do|da)\b|\bdesperdi\w*|\banulad|\bimpedid|nao (foi|vale|valeu|e) gol|seria (o )?gol|era (o )?gol|se (fosse|entra|entrasse)|\bna trave\b|\bpra fora\b|\bdefende(u)?\b|\bdefesa\b|\breplay\b|\bde novo o gol\b|\brevendo\b/,
  yellow: /cartao amarelo|\bamarelo (pra|para)\b|\bamarelou\b|\bleva o amarelo\b|\brecebe o amarelo\b/,
  red: /cartao vermelho|vermelho direto|\bexpuls|\bleva o vermelho\b|\brecebe o vermelho\b|segundo amarelo/,
  // o Whisper às vezes ouve "saio/entre" no lugar de "sai/entra"
  sub: /\bsubstitui|\balteracao\b|\bmexe(u)? no time\b|\b(sai|saiu|saio)\b.*\b(entra|entrou|entre)\b|\b(entra|entrou|entre)\b.*\bno lugar d|\b(entra|entrou)\b.*\b(sai|saiu|saindo)\b/,
  // "come(ça/çou)…" tolerante ao Whisper ("comeão", "comear"), mas não "comentar"/"comemorar"
  kickoff: /\b(come(?!nt|m)\w*|inici\w*|autoriz\w*|apita\w*)\b.{0,30}\b(jogo|partida|etapa|segundo tempo)\b|\b[bv]ola rolando\b|\brola a bola\b|\b(ta|esta) valendo\b/,
  // começo de tempo dito de vários jeitos (o QUAL depende da fase: pré-jogo → início, intervalo → 2º tempo)
  start: /\bdamos (o )?inicio\b|\brolou a bola\b|\b(e )?dada a saida\b|\binicio (de|do|da|ao|a) (jogo|partida|segundo|etapa)\b|\bsaida de bola\b|\bda (a )?saida\b|\bbola em jogo\b|\bcomecou\b|\b(ta|esta) rolando\b|\bvai rolando\b|\bapit\w* (o )?(arbitro|juiz)\b|\b(arbitro|juiz) apit\w*\b|\bautoriz\w*\b|\brecomec\w*\b|\bvolta (o|a) (jogo|bola|partida)\b/,
  // o início ainda NÃO aconteceu ("vai começar", "daqui a pouco começa")
  notYet: /\b(vai(?! rolando)|vamos|daqui|logo mais|ja ja|instantes|prestes|minutos para|antes d|aguard|espera|ainda nao|quando)\b/,
  second: /\b(comeca|comecou|recomeca|recomecou|inicia|iniciou)\w*\b.{0,25}\b(segundo tempo|etapa (final|complementar)|segunda etapa)\b|\bsegundo tempo (valendo|rolando)\b|\bbola rolando (para|pro) (o )?segundo tempo\b|\bsegundo tempo (ja )?(comeca|comecou|rolando)/,
  // "fin" = o Whisper às vezes escreve "Fin de jogo"
  half: /\b(fim|fin|final|termina|terminou|acaba|acabou|encerra|encerrado)\b.{0,20}\b(primeiro tempo|primeira etapa)\b|\b(vamos|fomos) (para|pro) (o )?intervalo\b|\bintervalo de jogo\b/,
  full: /\b(fim|fin|final|termina|terminou|acaba|acabou|encerra|encerrada|apita o final)\b.{0,20}\b(jogo|partida|papo)\b|\bapito final\b|\bfim de papo\b/,
  // pênaltis: converteu / perdeu
  penHit: /\bconvert\w*\b|\b(bateu|bate|cobrou|cobra) e (marcou|marca|fez|faz)\b|\bdeslocou o goleiro\b|\bno cantinho\b|\bsem chance pro goleiro\b|\bmandou pra rede\b|\b(e|foi) gol\b/,
  penMiss: /\bdefend\w*|\bpegou\b|\bsalvou\b|\bpra fora\b|\bpor cima\b|\bisol\w*|\bna trave\b|\btravessao\b|\bperd(eu|e)\b|\berr(ou|a)\b|\bdesperdi\w*|\bnao (fez|marcou|converteu)\b|\bespalm\w*/,
  // o árbitro anulou (só vale logo depois de um gol — quem decide é o narrador.ts)
  annul: /\banul(a|ado|ada|ar|ou|aram|acao)\b|\binvalid|\bnao (valeu|vale|foi gol|conta)\b|\bgol (anulado|invalidado|nao valeu)\b|\b(marcou|marca|deu|estava|tava) (o )?impedi|\bimpedido\b|\bvolta (o|a) (placar|lance)\b|\bfalta (no|do|em cima do) goleiro\b|\bmao na bola\b|\bteve (a )?mao\b|\bvar (anula|chama|revisa)/,
  // fim de tempo dito de forma genérica — QUAL fim depende do placar (1º tempo → intervalo, 2º → fim de jogo)
  end: /\bapit\w*\b.{0,30}\b(fim|final|encerr\w*|termin\w*|intervalo)\b|\b(fim|fin|final)\b.{0,12}\b(tempo|etapa|jogo|partida|papo)\b|\b(encerr|termin|acab)(a|ou|ado|ada|am|aram)\b.{0,12}\b(tempo|etapa|jogo|partida)\b|\bapito final\b|\bjuiz (encerra|termina|acaba|encerrou|terminou|acabou)\b|^(e )?(fim|encerrado|encerrou|terminou|termina|encerra)( o (jogo|tempo|primeiro tempo|segundo tempo))?$/,
  lineup: /\bescalac|\bescalad|\bvai a campo com\b|\btime titular\b|\bonze inicial\b|\bentra em campo com\b/,
};

/**
 * Lê uma frase do narrador e devolve os acontecimentos prováveis (pode ser vazio).
 * Usa o estado (fase do jogo) pra descartar o que não faz sentido agora.
 */
export function parseNarration(raw: string, st: OverlayState): MatchEvent[] {
  const text = norm(raw)
    .replace(/\ba pit(a|ou|ando)\b/g, 'apit$1')
    .replace(/\b(abetro|arbito|arbtro|arta|albitro)\b/g, 'arbitro');
  if (!text) return [];
  const words = text.split(' ');
  const period = st.clock.period;
  const teams = findTeams(text, st);
  const roster = rosterOf(st);
  const out: MatchEvent[] = [];

  // time do lance: citado pelo nome, senão o do jogador citado
  const players = findPlayers(words, roster, teams[0]?.side ?? null);
  const sideOf = (): Side | null => teams[0]?.side ?? players[0]?.p.side ?? null;

  // ── fases do jogo ──
  // "com a bola rolando…", "de bola rolando…", "tem bola rolando…" = comentário, não é o início
  const startText = text.replace(/\b(com|de|sem|tem|ter|teve|houve|enquanto) (a )?bola (rolando|rolava|rolou)\b/g, ' ');
  const short = words.length <= 3 && /\b(valendo|rolando|rolou|rola)\b/.test(startText);
  const starts = (RE.kickoff.test(startText) || RE.start.test(startText) || short) && !RE.notYet.test(text);
  if ((period === 'HT' || /segundo tempo/.test(text)) && RE.second.test(text) && !RE.notYet.test(text) && period !== '2H') out.push({ kind: 'second_half' });
  // no INTERVALO, "rola a bola / damos início / apita o árbitro" = começou o 2º tempo
  else if (period === 'HT' && starts) out.push({ kind: 'second_half' });
  else if (starts && period === 'PRE' && !/segundo tempo/.test(text)) out.push({ kind: 'kickoff' });
  if (RE.half.test(text) && period === '1H') out.push({ kind: 'halftime' });
  if (RE.full.test(text) && (period === '2H' || period === 'ET2' || period === 'PEN')) out.push({ kind: 'fulltime' });
  // "apitou o fim", "encerrou", "terminou o tempo"… — só depois de 15 min de bola rolando (segurança)
  if (!out.some((e) => e.kind === 'halftime' || e.kind === 'fulltime') && RE.end.test(text) && elapsedInPeriodMs(st.clock) >= 15 * 60_000) {
    if (period === '1H') out.push({ kind: 'halftime' });
    else if (period === '2H' || period === 'ET2' || period === 'PEN') out.push({ kind: 'fulltime' });
  }

  // ── disputa de pênaltis: cada cobrança (quem bate é o da vez, ou o time citado) ──
  if (st.penalties?.active) {
    const miss = RE.penMiss.test(text);
    const hit = !miss && (RE.penHit.test(text) || (RE.goal.test(text) && !RE.goalNo.test(text)));
    if (miss || hit) out.push({ kind: 'pen_kick', team: teams[0]?.side, scored: hit });
    return out;
  }

  // ── gol ──
  const golNoFim = /[,.!?]\s*go+l+[!.]*\s*$/i.test(String(raw ?? '').trim());
  if ((RE.goal.test(text) || golNoFim) && !RE.goalNo.test(text) && period !== 'HT' && period !== 'FT' && period !== 'PEN') {
    const side = sideOf();
    if (side) {
      const p = players.find((h) => h.p.side === side);
      // fora do cadastro: o nome que o narrador falou (e o número, se falou)
      const player = p?.p.name ?? rawPlayerName(raw, st);
      const number = p?.p.number || numberSaid(words);
      out.push({ kind: 'goal', team: side, player, number: number || undefined });
    }
  }

  // ── cartão ──
  const card = RE.red.test(text) ? 'red' : RE.yellow.test(text) ? 'yellow' : null;
  if (card) {
    const p = players[0];
    const side = p?.p.side ?? sideOf();
    if (side) out.push({ kind: 'card', team: side, card, player: p?.p.name, number: p?.p.number || undefined });
  }

  // ── substituição: "sai X, entra Y" / "entra Y no lugar de X" ──
  if (RE.sub.test(text)) {
    const iSai = words.findIndex((w) => /^(sai|saiu|saio|saindo|deixa)$/.test(w));
    const iEntra = words.findIndex((w) => /^(entra|entrou|entre|entrando)$/.test(w));
    const iLugar = words.findIndex((w, i) => w === 'lugar' && /^(no|na)$/.test(words[i - 1] ?? ''));
    const firstAfter = (i: number, before = Infinity, not?: Hit) =>
      players.find((h) => h.at > i && h.at < before && h !== not);
    // "entra Y no lugar de X"
    let pin = iEntra >= 0 ? firstAfter(iEntra, iLugar >= 0 && iLugar > iEntra ? iLugar : Infinity) : undefined;
    let pout = iLugar >= 0 ? firstAfter(iLugar, Infinity, pin) : undefined;
    // "sai X (e) entra Y"
    if (!pout && iSai >= 0) pout = firstAfter(iSai, iEntra > iSai ? iEntra : Infinity, pin);
    if (pin && pout && pin.p === pout.p) pout = undefined;
    // só dois nomes e sem pista de ordem: "X por Y" → sai X entra Y
    if (!pin && !pout && players.length === 2) { pout = players[0]; pin = players[1]; }
    const side = pin?.p.side ?? pout?.p.side ?? sideOf();
    if (side && (pin || pout)) {
      out.push({
        kind: 'sub', team: side,
        playerIn: pin?.p.name, numberIn: pin?.p.number || undefined,
        playerOut: pout?.p.name, numberOut: pout?.p.number || undefined,
      });
    }
  }

  // ── escalação (antes do jogo) ──
  if (RE.lineup.test(text) && (period === 'PRE' || period === 'HT')) {
    const side = teams[0]?.side;
    if (side) out.push({ kind: 'lineup', team: side });
  }
  return out;
}
