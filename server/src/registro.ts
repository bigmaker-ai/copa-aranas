import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { displayMs, type Cue, type OverlayState, type Side } from '@aranas/shared';
import { dados } from './dados.js';
import { loadGames } from './ifut.js';
import { escalacaoRecebida } from './times.js';

/**
 * REGISTRO DE CADA JOGO (o iFut só guarda o placar): titulares, reservas, gols com autor e minuto,
 * substituições, cartões, craque e placar final. Um arquivo por jogo em "12 - Registro dos jogos"
 * (.json pro sistema + .txt pra ler/imprimir). Atualiza sozinho a cada 15 s e a cada substituição/cartão;
 * a escalação de um jogo NÃO se perde quando o próximo é escolhido.
 */

interface Pessoa { number?: number; name: string }
interface Lado { time: string; slug?: string; tecnico?: string; formacao?: string; titulares: Pessoa[]; reservas: Pessoa[] }
interface Evento { min: string; tipo: 'sub' | 'amarelo' | 'vermelho'; lado: Side; sai?: Pessoa; entra?: Pessoa; jogador?: Pessoa; at: number }
/** em que tempo foi o gol (PRE/FT/PEN não têm tempo: fica sem) */
const TEMPO: Record<string, string> = { '1H': '1º tempo', HT: '1º tempo', '2H': '2º tempo', ET1: 'prorrogação', ET2: 'prorrogação' };

interface Registro {
  chave: string;
  ifutId?: number;
  data: string;
  rodada?: string;
  campo?: string;
  casa: Lado;
  visitante: Lado;
  placar: { casa: number; visitante: number };
  periodo: string;
  gols: Array<{ lado: Side; jogador?: string; numero?: number; min: string; tempo?: string }>;
  eventos: Evento[];
  craque?: { nome: string; numero?: number; lado: Side; votos: number };
  atualizado: number;
}

const PASTA = () => dados('12 - Registro dos jogos');
const limpa = (s: string) => String(s ?? '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
const nrm = (s: string) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

export function registerRegistro(app: Express, deps: { get: () => OverlayState }) {
  let rec: Registro | null = null;

  const chaveDe = (st: OverlayState) => {
    const m = st.match;
    if (m?.ifutId) return `ifut-${m.ifutId}`;
    // dia LOCAL: o toISOString (UTC) virava o dia às 21h no Brasil → registro novo no meio do jogo da noite
    const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${nrm(st.teams.home.name)}-${nrm(st.teams.away.name)}`;
  };
  const nomeArq = (r: Registro) => `${r.data.slice(0, 10)} - ${limpa(r.casa.time)} x ${limpa(r.visitante.time)}`;

  function carrega(chave: string): Registro | null {
    try {
      for (const f of fs.readdirSync(PASTA())) {
        if (!f.endsWith('.json')) continue;
        const r = JSON.parse(fs.readFileSync(path.join(PASTA(), f), 'utf8')) as Registro;
        if (r.chave === chave) return r;
      }
    } catch { /* pasta nova */ }
    return null;
  }

  function salva(r: Registro) {
    try {
      fs.mkdirSync(PASTA(), { recursive: true });
      const base = path.join(PASTA(), nomeArq(r));
      fs.writeFileSync(base + '.json', JSON.stringify(r, null, 1));
      fs.writeFileSync(base + '.txt', texto(r));
    } catch (e) { console.log('[registro] não consegui salvar:', (e as Error).message); }
  }

  const pessoa = (p?: Pessoa) => (p ? `${p.number != null ? p.number + ' ' : ''}${p.name}` : '—');
  function texto(r: Registro): string {
    const L: string[] = [];
    L.push(`${r.casa.time} ${r.placar.casa} x ${r.placar.visitante} ${r.visitante.time}`);
    L.push(`${new Date(r.data).toLocaleString('pt-BR')}${r.rodada ? ' · ' + r.rodada : ''}${r.campo ? ' · ' + r.campo : ''}`);
    L.push('');
    for (const [lado, x] of [['casa', r.casa], ['visitante', r.visitante]] as const) {
      L.push(`== ${x.time} (${lado})${x.formacao ? ' · ' + x.formacao : ''}${x.tecnico ? ' · técnico: ' + x.tecnico : ''}`);
      L.push(`Titulares: ${x.titulares.length ? x.titulares.map(pessoa).join(', ') : '(escalação não preenchida)'}`);
      if (x.reservas.length) L.push(`Reservas: ${x.reservas.map(pessoa).join(', ')}`);
      L.push('');
    }
    L.push('== GOLS');
    if (!r.gols.length) L.push('(nenhum)');
    for (const g of r.gols) L.push(`${g.min}${g.tempo ? ' (' + g.tempo + ')' : ''} ${g.lado === 'home' ? r.casa.time : r.visitante.time}: ${g.jogador ? `${g.numero != null ? g.numero + ' ' : ''}${g.jogador}` : '(autor não informado)'}`);
    L.push('');
    L.push('== SUBSTITUIÇÕES E CARTÕES');
    if (!r.eventos.length) L.push('(nenhum)');
    for (const e of r.eventos) {
      const t = e.lado === 'home' ? r.casa.time : r.visitante.time;
      if (e.tipo === 'sub') L.push(`${e.min} ${t}: sai ${pessoa(e.sai)}, entra ${pessoa(e.entra)}`);
      else L.push(`${e.min} ${t}: ${e.tipo === 'vermelho' ? '🟥 vermelho' : '🟨 amarelo'} ${pessoa(e.jogador)}`);
    }
    if (r.craque) { L.push(''); L.push(`== CRAQUE DO JOGO: ${r.craque.numero != null ? r.craque.numero + ' ' : ''}${r.craque.nome} (${r.craque.lado === 'home' ? r.casa.time : r.visitante.time}) · ${r.craque.votos} votos`); }
    return L.join('\r\n') + '\r\n';
  }

  const minAgora = (st: OverlayState) => (st.clock.period === 'PRE' ? "0'" : `${Math.floor(displayMs(st.clock) / 60000) + 1}'`);

  /** junta o que está no estado agora (nunca apaga o que já foi registrado: escalação vazia não sobrescreve) */
  function atualiza() {
    const st = deps.get();
    const chave = chaveDe(st);
    if (!rec || rec.chave !== chave) {
      rec = carrega(chave) ?? {
        chave, ifutId: st.match?.ifutId, data: st.match?.date || new Date().toISOString(), rodada: st.match?.round, campo: st.match?.field,
        casa: { time: st.teams.home.name, titulares: [], reservas: [] }, visitante: { time: st.teams.away.name, titulares: [], reservas: [] },
        placar: { casa: 0, visitante: 0 }, periodo: 'PRE', gols: [], eventos: [], atualizado: 0,
      };
    }
    const r = rec;
    r.casa.time = st.teams.home.name || r.casa.time;
    r.visitante.time = st.teams.away.name || r.visitante.time;
    r.placar = { casa: st.score.home, visitante: st.score.away };
    // jogo ENCERRADO no iFut: vale o placar oficial (o placar do sistema pode não ter sido usado)
    if (oficial && oficial.id === r.ifutId) r.placar = { casa: oficial.home, visitante: oficial.away };
    r.periodo = st.clock.period;
    // escalação: acha a de cada time pelo nome/slug (casa/visitante podem estar trocados no armazenamento)
    const boards = [st.lineupStore?.home, st.lineupStore?.away, st.lineupBoard].filter(Boolean) as NonNullable<OverlayState['lineupBoard']>[];
    for (const [side, lado] of [['home', r.casa], ['away', r.visitante]] as const) {
      const t = st.teams[side];
      if (t.slug) lado.slug = t.slug;
      const b = boards.find((x) => (t.slug && x.teamSlug === t.slug) || nrm(x.teamName) === nrm(t.name));
      if (b && b.starters?.length) {
        lado.titulares = b.starters.map((p) => ({ number: p.number, name: p.name }));
        lado.reservas = (b.reserves ?? []).map((p) => ({ number: p.number, name: p.name }));
        lado.formacao = b.formation || lado.formacao;
        lado.tecnico = b.coachName || lado.tecnico;
      }
    }
    if (st.goalsLog?.length || !r.gols.length) r.gols = (st.goalsLog ?? []).map((g) => ({ lado: g.team, jogador: g.player, numero: g.number, min: g.minute, tempo: TEMPO[g.period ?? ''] }));
    const c = st.craque;
    const w = c?.winnerId ? c.cands.find((x) => x.id === c.winnerId) : undefined;
    if (w) r.craque = { nome: w.name, numero: w.number, lado: w.team, votos: w.votes };
    r.atualizado = Date.now();
    salva(r);
  }
  /** placar oficial do iFut (cache, sem pedir de novo toda hora) */
  let oficial: { id: number; home: number; away: number } | null = null;
  async function buscaOficial() {
    try {
      const id = deps.get().match?.ifutId;
      if (!id) return;
      const c = await loadGames();
      const g = c.games.find((x) => x.id === id);
      if (g?.finished && g.homeScore != null && g.awayScore != null) oficial = { id, home: g.homeScore, away: g.awayScore };
    } catch { /* sem internet */ }
  }
  setInterval(() => void buscaOficial(), 5 * 60_000);
  void buscaOficial().then(() => { try { atualiza(); } catch { /* */ } });
  setInterval(() => { try { atualiza(); } catch { /* estado incompleto */ } }, 15_000);

  /** substituição / cartão que foi pro ar */
  function onCue(cue: Cue) {
    if (cue.name !== 'sub' && cue.name !== 'card') return;
    try {
      atualiza();
      const st = deps.get();
      const r = rec!;
      if (cue.name === 'sub') r.eventos.push({ min: minAgora(st), tipo: 'sub', lado: cue.team, sai: { name: cue.playerOut, number: cue.numberOut }, entra: { name: cue.playerIn, number: cue.numberIn }, at: Date.now() });
      else r.eventos.push({ min: minAgora(st), tipo: cue.card === 'red' ? 'vermelho' : 'amarelo', lado: cue.team, jogador: { name: cue.player ?? '', number: cue.number }, at: Date.now() });
      salva(r);
    } catch { /* */ }
  }

  /* ÚLTIMA ESCALAÇÃO de um time (pro ⚡ preencher automático): a do jogo mais recente em que ela foi preenchida */
  app.get('/api/registro/ultima', (req, res) => {
    const slug = String(req.query.slug ?? '');
    // o treinador mandou pelo site dos times: essa é a que vale
    const doTreinador = slug ? escalacaoRecebida(slug) : null;
    if (doTreinador && doTreinador.titulares.length >= 7) return res.json({ ok: true, doTreinador: true, data: new Date(doTreinador.at).toISOString(), adversario: '', formacao: doTreinador.formacao, tecnico: doTreinador.tecnico, titulares: doTreinador.titulares, reservas: doTreinador.reservas });
    const nome = nrm(String(req.query.nome ?? ''));
    const atual = chaveDe(deps.get());
    let regs: Registro[] = [];
    try { regs = fs.readdirSync(PASTA()).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(PASTA(), f), 'utf8')) as Registro); } catch { /* nenhum */ }
    regs.sort((a, b) => String(b.data).localeCompare(String(a.data)));
    for (const r of regs) {
      for (const [lado, adv] of [[r.casa, r.visitante], [r.visitante, r.casa]] as const) {
        const eh = (slug && lado.slug === slug) || (nome && nrm(lado.time) === nome);
        if (!eh || lado.titulares.length < 7) continue;
        // o jogo de agora só vale se não houver outro (ele é o que está sendo preenchido)
        if (r.chave === atual && regs.some((x) => x.chave !== atual && [x.casa, x.visitante].some((l) => ((slug && l.slug === slug) || nrm(l.time) === nome) && l.titulares.length >= 7))) continue;
        return res.json({ ok: true, data: r.data, adversario: adv.time, formacao: lado.formacao, tecnico: lado.tecnico, titulares: lado.titulares, reservas: lado.reservas });
      }
    }
    res.json({ ok: false, error: 'esse time ainda não tem escalação registrada' });
  });
  app.get('/api/registro', (_req, res) => {
    let lista: Array<{ arquivo: string; jogo: string; atualizado: number }> = [];
    try {
      lista = fs.readdirSync(PASTA()).filter((f) => f.endsWith('.json')).map((f) => {
        const r = JSON.parse(fs.readFileSync(path.join(PASTA(), f), 'utf8')) as Registro;
        return { arquivo: f, jogo: `${r.casa.time} ${r.placar.casa} x ${r.placar.visitante} ${r.visitante.time}`, atualizado: r.atualizado };
      }).sort((a, b) => b.atualizado - a.atualizado);
    } catch { /* nenhum */ }
    res.json({ ok: true, pasta: PASTA(), jogos: lista });
  });

  return { onCue, atualiza };
}
