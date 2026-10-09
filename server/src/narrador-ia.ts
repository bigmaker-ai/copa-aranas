import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Express } from 'express';
import type { MatchEvent, OverlayState } from '@aranas/shared';
import { norm, rosterOf, saysNotYet } from './match.js';

/**
 * CLAUDE TIRA AS DÚVIDAS DO NARRADOR (opcional, desligável).
 *
 * As regras grátis (match.ts) continuam fazendo tudo o que é óbvio, na hora. As frases que as
 * regras NÃO entenderam mas têm cara de acontecimento (peneira larga abaixo) vão em LOTES pro
 * Claude, usando a conta do Claude Code deste PC (`claude -p`, modelo Haiku, sem ferramentas e
 * com instruções curtas próprias — ~1 mil tokens por lote). O que ele achar vira SUGESTÃO no
 * painel (marcada 🤖, nunca vai sozinha pro ar) ou abre/fecha a parada do patrocínio.
 */

const CFG_FILE = path.resolve(process.cwd(), 'narrador-ia.json');

/* peneira LARGA: qualquer frase com cara de acontecimento (narradores falam de mil jeitos).
   Passar uma frase à toa custa quase nada; perder um lance é pior. */
const HINT = new RegExp(
  [
    // gol e quase-gol
    'go+l', 'golaco', 'rede', 'barbante', 'filo', 'caixa', 'pra dentro', 'balanc', 'estufa', 'morreu (no|la)', 'entrou', 'abre o placar', 'empata', 'vira', 'desempata', 'amplia', 'diminui', 'placar', 'gaveta', 'angulo', 'la dentro', 'no fundo', 'pro fundo', 'ufa', 'explode', 'comemora', 'festa', 'artilheir', 'marcou', 'marca o', 'balancou', 'tirou o zero', 'chuta e',
    // cartão / falta / arbitragem
    'cart', 'amarel', 'vermelh', 'expuls', 'advert', 'cartolina', 'pendurad', 'mais cedo pro chuveiro', 'chuveiro', 'rua\\b', 'bolso', 'falta', 'faltoso', 'penal', 'penalti', 'marca da cal', 'impedi', 'banheira', 'anula', 'nao vale', 'valeu', 'juiz', 'arbitr', 'bandeir', 'assistente', 'apit', 'var\\b', 'reclam',
    // substituição
    'substitu', 'alteracao', 'troca (de|no|o)', 'mexe', '\\bsai\\b', 'saindo', '\\bentra\\b', 'entrando', 'no lugar', 'placa', 'quarto arbitro', 'deixa o campo', 'sai de campo', 'dar lugar', 'banco', 'reserva', 'aquec', 'novidade',
    // parada / atendimento / volta do jogo
    'chao', 'caid', 'caiu', 'atend', 'estend', 'deitad', 'saude', 'socorr', 'resgate', 'ambulanc', 'enfermeir', 'gelo', 'spray', 'sangr', 'torceu', 'tornozelo', 'joelho', 'pancada', 'trombada', 'choque', 'bola pra fora', 'joga pra fora', 'gentileza', 'fair play', 'machuc', 'lesion', 'sentiu', '\\bsente\\b', '\\bdor\\b', 'contus', 'caibra', 'caimbra', 'maca', 'medic', 'massag', 'fisio', 'parad', 'paralis', 'hidrat', 'agua', 'confus', 'briga', 'empurra', 'tumulto', 'segura o jogo',
    'volta', 'recomec', 'reinici', 'retoma', 'rolando', 'rola a bola', 'valendo', 'segue', 'correr', 'correndo', 'de pe', 'levant', 'tudo certo', 'liberad', 'normal',
    // tempo de jogo
    'intervalo', 'primeiro tempo', 'segundo tempo', 'etapa', 'fim', 'final', 'termin', 'acab', 'encerr', 'comec', 'inici', 'acrescim', 'minutos? a mais', 'prorroga', 'penaltis', 'disputa',
  ].join('|'),
);

const SYSTEM = `Você ajuda a transmissão de um jogo de futebol amador. Recebe frases do narrador (transcritas por reconhecimento de voz, podem ter erros) e diz se cada uma anuncia um ACONTECIMENTO REAL que está acontecendo AGORA.

Responda SÓ com um JSON array (sem markdown), um objeto por frase numerada:
{"i":n,"kind":K,"team":"home"|"away"|null,"card":"yellow"|"red"|null,"number":n|null,"player":"nome que o narrador falou"|null,"numberIn":n|null,"numberOut":n|null}

K é um destes:
- "goal": gol que valeu agora (não replay, não "quase", não anulado)
- "goal_cancel": o árbitro ANULOU um gol que tinha sido marcado (impedimento, falta, mão…) — team = o time que perdeu o gol
- "card": cartão mostrado agora (card = yellow/red)
- "sub": substituição (numberIn entra, numberOut sai)
- "pause": jogo parou — jogador no chão, atendimento, médico, maca, cãibra, briga, hidratação, jogo paralisado
- "resume": jogo voltou — bola rolando de novo, recomeça, reinício
- "kickoff" (começou o jogo), "halftime" (fim do 1º tempo), "second_half" (começou o 2º), "fulltime" (fim de jogo)
- "none": comentário, lance comum, chance perdida, replay, dúvida

team: use os nomes/siglas/cidades informados; se a frase não deixar claro de qual time é, null. Na dúvida, "none".

Exemplos:
"o nove deles caiu ali e tá pedindo atendimento" → pause
"não valeu, bandeirinha marcou impedimento" → none
"é dele, Cauê, estufa a rede do Aston Villa" → goal (team = o time do Cauê)
"o juiz puxa o amarelo pro camisa 5 do Ranca Toco" → card yellow home number 5
"bola rolando de novo aqui" → resume`;

interface Cfg { enabled: boolean; model: string }
interface Item { text: string; at: number }

export function registerNarradorIA(
  app: Express,
  deps: {
    get: () => OverlayState;
    suggest: (ev: MatchEvent, text: string) => void;
    pause: (text: string) => void;
    resume: (text: string) => void;
  },
) {
  let cfg: Cfg = { enabled: false, model: 'haiku' };
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) };
  } catch {
    /* padrão: desligado */
  }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));

  const queue: Item[] = [];
  const context: Item[] = []; // últimas frases (pra entender "deles", "o mesmo jogador"…)
  const stats = { calls: 0, phrases: 0, found: 0, inTok: 0, outTok: 0, costUsd: 0, avgMs: 0, lastError: '', lastAt: 0 };
  const recentFound: Array<{ at: number; text: string; kind: string }> = [];
  let busy = false;

  /** cada frase do narrador; handled = as regras grátis já entenderam */
  function heard(text: string, handled: boolean) {
    context.push({ text, at: Date.now() });
    while (context.length > 6) context.shift();
    if (!cfg.enabled || handled) return;
    const t = norm(text);
    if (t.split(' ').length < 3 || !HINT.test(t)) return;
    queue.push({ text, at: Date.now() });
    while (queue.length > 12) queue.shift();
  }

  function stateLine(st: OverlayState) {
    const team = (s: 'home' | 'away') => {
      const t = st.teams[s];
      const players = rosterOf(st)
        .filter((p) => p.side === s && p.number)
        .slice(0, 22)
        .map((p) => `${p.number} ${p.name.split(' ')[0]}`)
        .join(', ');
      return `${s} = ${t.name} (sigla ${t.shortName || '-'}${t.city ? `, ${t.city}` : ''})${players ? ` — elenco: ${players}` : ''}`;
    };
    return `Jogo: ${team('home')}; ${team('away')}. Placar ${st.score.home} x ${st.score.away}, fase ${st.clock.period}.`;
  }

  function runClaude(prompt: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const args = ['-p', '--model', cfg.model, '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json', '--system-prompt', SYSTEM];
      const p = spawn('claude', args, { cwd: os.tmpdir(), windowsHide: true, env: { ...process.env } });
      let out = '', err = '';
      const kill = setTimeout(() => { p.kill(); reject(new Error('o Claude demorou demais (40 s)')); }, 40_000);
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('error', (e) => { clearTimeout(kill); reject(new Error(`não achei o Claude Code neste PC (${e.message})`)); });
      p.on('close', () => {
        clearTimeout(kill);
        try { resolve(JSON.parse(out)); } catch { reject(new Error((err || out || 'resposta vazia').trim().slice(0, 200))); }
      });
      p.stdin.end(prompt);
    });
  }

  function toEvent(r: any): MatchEvent | null {
    const team = r?.team === 'home' || r?.team === 'away' ? r.team : null;
    const num = (v: unknown) => (Number.isFinite(Number(v)) && v !== null ? Number(v) : undefined);
    switch (r?.kind) {
      case 'goal': return team ? { kind: 'goal', team, number: num(r.number), player: typeof r.player === 'string' && r.player.trim() ? r.player.trim().slice(0, 30) : undefined } : null;
      case 'goal_cancel': return team ? { kind: 'goal_cancel', team } : null;
      case 'card': return team && (r.card === 'yellow' || r.card === 'red') ? { kind: 'card', team, card: r.card, number: num(r.number) } : null;
      case 'sub': return team ? { kind: 'sub', team, numberIn: num(r.numberIn), numberOut: num(r.numberOut) } : null;
      case 'kickoff': case 'halftime': case 'second_half': case 'fulltime': return { kind: r.kind } as MatchEvent;
      default: return null;
    }
  }

  async function flush() {
    if (busy || !queue.length) return;
    // espera juntar um pouco (lote) — no máx. 6 s desde a frase mais antiga
    if (queue.length < 4 && Date.now() - queue[0].at < 6000) return;
    busy = true;
    const batch = queue.splice(0, 8);
    const st = deps.get();
    const prior = context.filter((c) => !batch.some((b) => b.text === c.text)).slice(-3);
    const prompt =
      `${stateLine(st)}\n` +
      (prior.length ? `Frases anteriores (só contexto): ${prior.map((p) => `"${p.text}"`).join(' / ')}\n` : '') +
      `Classifique:\n${batch.map((b, i) => `${i + 1}. "${b.text}"`).join('\n')}`;
    const t0 = Date.now();
    try {
      const d = await runClaude(prompt);
      const ms = Date.now() - t0;
      stats.calls++;
      stats.phrases += batch.length;
      stats.avgMs = Math.round(stats.avgMs + (ms - stats.avgMs) / stats.calls);
      stats.inTok += (d.usage?.input_tokens ?? 0) + (d.usage?.cache_read_input_tokens ?? 0) + (d.usage?.cache_creation_input_tokens ?? 0);
      stats.outTok += d.usage?.output_tokens ?? 0;
      stats.costUsd += Number(d.total_cost_usd) || 0;
      stats.lastAt = Date.now();
      if (d.is_error) throw new Error(String(d.result ?? 'erro do Claude').slice(0, 200));
      const txt = String(d.result ?? '').replace(/```(json)?/g, '').trim();
      const arr = JSON.parse(txt.slice(txt.indexOf('['), txt.lastIndexOf(']') + 1));
      stats.lastError = '';
      for (const r of Array.isArray(arr) ? arr : []) {
        const item = batch[Number(r?.i) - 1];
        if (!item || !r?.kind || r.kind === 'none') continue;
        stats.found++;
        recentFound.push({ at: Date.now(), text: item.text, kind: r.kind });
        while (recentFound.length > 8) recentFound.shift();
        console.log(`[narrador-ia] ${r.kind} ← “${item.text}”`);
        if (r.kind === 'pause') deps.pause(item.text);
        else if (r.kind === 'resume') deps.resume(item.text);
        else {
          const ev = toEvent(r);
          if (!ev) continue;
          // início/intervalo/2º tempo/fim: mesmas travas das regras (fase certa do placar, nada no futuro)
          const period = deps.get().clock.period;
          const phaseOk: Record<string, boolean> = {
            kickoff: period === 'PRE' || period === 'FT',
            second_half: period === 'HT',
            halftime: period === '1H',
            fulltime: period === '2H' || period === 'ET2' || period === 'PEN',
          };
          if (ev.kind in phaseOk && (!phaseOk[ev.kind] || saysNotYet(item.text))) {
            console.log(`[narrador-ia] ignorei ${ev.kind} (fase ${period} ou frase no futuro) ← “${item.text}”`);
            continue;
          }
          deps.suggest(ev, `🤖 ${item.text}`);
        }
      }
    } catch (e) {
      stats.lastError = String((e as Error)?.message ?? e);
      console.log('[narrador-ia] erro:', stats.lastError);
    } finally {
      busy = false;
    }
  }
  setInterval(() => { flush().catch(() => {}); }, 1500);

  app.get('/api/narrador/ia', (_req, res) => res.json({ ok: true, ...cfg, queue: queue.length, busy, stats, recent: recentFound }));
  app.post('/api/narrador/ia', (req, res) => {
    if (typeof req.body?.enabled === 'boolean') cfg.enabled = req.body.enabled;
    if (typeof req.body?.model === 'string' && /^[a-z0-9.-]+$/i.test(req.body.model)) cfg.model = req.body.model;
    if (!cfg.enabled) queue.length = 0;
    save();
    res.json({ ok: true });
  });
  /** teste sem microfone: { text } → passa pela peneira e vai pro Claude */
  app.post('/api/narrador/ia/test', (req, res) => {
    const text = String(req.body?.text ?? '').trim();
    const t = norm(text);
    const passes = HINT.test(t);
    if (text && passes) queue.push({ text, at: Date.now() - 6000 });
    res.json({ ok: true, passes });
  });

  return { heard };
}
