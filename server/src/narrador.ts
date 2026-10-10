import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { MatchEvent, NarradorStatus, OutboundMessage, OverlayState, Suggestion } from '@aranas/shared';
import { applyMatchEvent, eventLabel, isAnnul, isChance, parseNarration, rosterOf, saysNotYet, sideMentioned, type MatchDeps } from './match.js';
import { ensurePy, pythonCmd } from './pydeps.js';

/**
 * OUVINTE DO NARRADOR.
 *  narrador/narrador.py (Python) escuta o microfone do narrador, corta em frases e
 *  transcreve (Groq whisper-large-v3 no plano GRÁTIS se tiver GROQ_API_KEY; senão / se
 *  bater no limite, faster-whisper local). Cada frase chega aqui em /api/narrador/heard,
 *  vira acontecimento (match.ts) e aparece no painel como SUGESTÃO pra confirmar.
 *  Tipos marcados como "automático" vão sozinhos depois de AUTO_SECS (dá pra cancelar).
 */

const WORKER = path.resolve(process.cwd(), '..', 'narrador', 'narrador.py');
const CFG_FILE = path.resolve(process.cwd(), 'narrador-config.json');
const AUTO_SECS = 5;
const PERIOD_KINDS: string[] = ['kickoff', 'halftime', 'second_half', 'fulltime'];
/** momentos do jogo (início, intervalo, 2º tempo, fim) marcados como automático vão direto */
const autoSecs = (ev: MatchEvent) => (['kickoff', 'halftime', 'second_half', 'fulltime', 'pen_kick', 'lineup'].includes(ev.kind) ? 0 : AUTO_SECS);

/** quanto tempo uma sugestão parecida fica "repetida" (o narrador grita GOOOL várias vezes) */
const COOLDOWN_MS: Record<MatchEvent['kind'], number> = {
  goal: 90_000, goal_cancel: 60_000, pen_kick: 6_000, card: 40_000, sub: 60_000, lineup: 120_000,
  kickoff: 300_000, halftime: 300_000, second_half: 300_000, fulltime: 300_000,
};

interface Cfg {
  device: string;
  auto: NarradorStatus['auto'];
}
function loadCfg(): Cfg {
  try {
    return { device: '', auto: {}, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) };
  } catch {
    return { device: '', auto: {} };
  }
}
function saveCfg(c: Cfg) {
  try {
    fs.writeFileSync(CFG_FILE, JSON.stringify(c, null, 1));
  } catch {
    /* ignore */
  }
}

export function registerNarrador(
  app: Express,
  deps: MatchDeps & {
    broadcast: (m: OutboundMessage) => void;
    port: number;
    /** depois de aplicar um acontecimento (heardAt = quando o narrador falou) */
    onEvent?: (ev: MatchEvent, heardAt?: number) => void;
    /** palavras a mais pro Whisper (ex.: nomes dos patrocinadores) */
    extraVocab?: () => string[];
    /** cada frase ouvida (lances marcados sozinhos, patrocínio, Claude); handled = as regras entenderam */
    onHeard?: (text: string, handled: boolean) => void;
  },
): { suggest: (ev: MatchEvent, text: string) => void; manual: (ev: MatchEvent) => void } {
  let cfg = loadCfg();
  /** "vai sozinho pro ar"? (cobrança de pênalti vem ligada de fábrica: é pra ser rápido) */
  const autoOn = (kind: MatchEvent['kind']) => cfg.auto[kind] ?? kind === 'pen_kick';
  // ouvinte que sobrou de um servidor anterior (fechado à força) continuaria mandando frases
  // em dobro — encerra antes de começar
  if (process.platform === 'win32') {
    spawn('powershell.exe', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"name like 'python%'\" | Where-Object { $_.CommandLine -match 'narrador\.py' -and $_.CommandLine -notmatch '--list|--shout-test' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"],
      { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
  }
  let proc: ChildProcessWithoutNullStreams | null = null;
  const status: NarradorStatus = {
    running: false, source: '', engine: '', error: '', groqReqLastMin: 0, groqAudioSecLastHour: 0, auto: cfg.auto,
  };
  let suggestions: Suggestion[] = [];
  const heard: Array<{ t: number; text: string; engine: string; did?: string[] }> = [];
  /** a frase que está sendo lida agora — o que ela disparar fica anotado nela (o painel mostra) */
  let reading: { did?: string[] } | null = null;
  const entryOf = new Map<string, { did?: string[] }>();
  const note = (what: string) => { if (reading) (reading.did ??= []).push(what); };
  const recent: Array<{ key: string; at: number; auto?: boolean }> = [];
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let seq = 0;

  const push = () => deps.broadcast({ type: 'narrador', status: { ...status, auto: cfg.auto }, suggestions, heard: heard.slice(-12) });

  const evKey = (e: MatchEvent) =>
    e.kind === 'goal' ? `goal|${e.team}`
    : e.kind === 'goal_cancel' ? `goal_cancel|${e.team}`
    : e.kind === 'pen_kick' ? `pen_kick|${deps.get().penalties?.kicks.length ?? 0}`
    : e.kind === 'card' ? `card|${e.team}|${e.number ?? e.player ?? ''}`
    : e.kind === 'sub' ? `sub|${e.team}|${e.numberIn ?? e.playerIn ?? ''}|${e.numberOut ?? e.playerOut ?? ''}`
    : e.kind === 'lineup' ? `lineup|${e.team}` : e.kind;

  function suggest(ev: MatchEvent, text: string, at?: number, opt: { ask?: boolean } = {}) {
    const key = evKey(ev);
    const now = Date.now();
    while (recent.length && now - recent[0].at > 300_000) recent.shift();
    // sugestão do Claude (🤖) e pergunta "de quem foi?" não vão sozinhas (o operador confirma) —
    // menos início/intervalo/2º tempo/fim: esses vão direto (o Claude já passou pelas travas de fase/futuro)
    const auto = autoOn(ev.kind) && !opt.ask && (!text.startsWith('🤖') || PERIOD_KINDS.includes(ev.kind));
    // trava de repetição: ask ("de quem foi?") nunca é barrada; uma automática só é barrada por outra
    // automática (uma PERGUNTA anterior não pode segurar o 2º tempo que vai sozinho)
    if (!opt.ask && recent.some((r) => r.key === key && now - r.at < COOLDOWN_MS[ev.kind] && (r.auto || !auto))) return;
    // mesma sugestão ainda aberta → só atualiza (ex: o nome do autor apareceu na frase seguinte)
    let open = suggestions.find((s) => evKey(s.event) === key || (s.event.kind === ev.kind && 'team' in s.event && 'team' in ev && s.event.team === ev.team && ev.kind === 'goal'));
    // uma sugestão que só PERGUNTA (do Claude / "de quem foi?") nunca segura uma que vai sozinha:
    // tira a pergunta e deixa a automática ir pro ar (era isso que travava o 2º tempo)
    if (open && !open.autoAt && autoOn(ev.kind) && !opt.ask && (!text.startsWith('🤖') || PERIOD_KINDS.includes(ev.kind))) {
      drop(open.id);
      open = undefined;
    }
    if (open) {
      if (ev.kind === 'goal' && open.event.kind === 'goal' && !open.event.player && ev.player) {
        open.event = ev;
        open.label = eventLabel(ev, deps.get());
        open.heard = text;
        push();
      }
      return;
    }
    recent.push({ key, at: now, auto });
    note(`${auto ? '' : '❓ '}${eventLabel(ev, deps.get())}`);
    const fromEntry = reading;
    const s: Suggestion = {
      id: `s${now.toString(36)}${++seq}`,
      event: ev,
      label: eventLabel(ev, deps.get()),
      heard: text,
      createdAt: at ?? now, // grito de gol: o lance é a hora do grito (replay certo)
      autoAt: auto ? now + autoSecs(ev) * 1000 : null,
    };
    suggestions = [...suggestions, s].slice(-6);
    if (fromEntry) entryOf.set(s.id, fromEntry);
    console.log('[narrador] sugestão:', s.label, '←', JSON.stringify(text));
    if (auto) timers.set(s.id, setTimeout(() => confirm(s.id), autoSecs(ev) * 1000));
    push();
  }

  function drop(id: string) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    suggestions = suggestions.filter((s) => s.id !== id);
  }
  function confirm(id: string, edited?: MatchEvent) {
    const s = suggestions.find((x) => x.id === id);
    if (!s) return { ok: false, error: 'sugestão não existe mais' };
    drop(id);
    const r = applyMatchEvent(edited ?? s.event, deps);
    // não deu (ex.: sem escalação salva): a frase ouvida mostra o porquê, não um "feito" enganoso
    const entry = entryOf.get(id);
    entryOf.delete(id);
    if (!r.ok && entry) (entry.did ??= []).push(`⚠ ${r.error ?? 'não deu certo'}`);
    if (r.ok) {
      const ev = edited ?? s.event;
      // início percebido com atraso: o cronômetro já começa no tempo certo (até 15 s)
      if ((ev.kind === 'kickoff' || ev.kind === 'second_half') && s.createdAt < Date.now() - 300) {
        deps.clock({ action: 'set', ms: Math.min(15_000, Date.now() - s.createdAt) });
      }
      noteGoal(ev);
      deps.onEvent?.(ev, s.createdAt);
    }
    push();
    return r;
  }
  // sugestão velha some sozinha (o lance passou)
  setInterval(() => {
    const before = suggestions.length;
    suggestions = suggestions.filter((s) => s.autoAt || Date.now() - s.createdAt < 90_000);
    if (suggestions.length !== before) push();
  }, 10_000);

  /* ── processo Python ── */
  // dois cliques seguidos no botão (a 1ª vez demora conferindo as bibliotecas) = um ouvinte só
  let starting: Promise<{ ok: boolean; error?: string }> | null = null;
  async function start(opt: { device?: string; file?: string }) {
    if (starting) return starting;
    starting = startNow(opt).finally(() => { starting = null; });
    return starting;
  }
  async function startNow(opt: { device?: string; file?: string }) {
    if (proc) stop();
    status.error = '';
    status.source = opt.file ? `arquivo: ${path.basename(opt.file)}` : opt.device || 'microfone padrão';
    push();
    const deps2 = await ensurePy(['numpy', 'sounddevice', 'faster_whisper']);
    if (!deps2.ok) {
      status.error = deps2.error ?? 'faltam bibliotecas';
      push();
      return { ok: false, error: status.error };
    }
    const args = ['-u', WORKER, '--server', `http://127.0.0.1:${deps.port}`];
    if (opt.file) args.push('--file', opt.file);
    else if (opt.device) args.push('--device', opt.device);
    const p = spawn(pythonCmd(), args, {
      cwd: path.dirname(WORKER),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', GROQ_API_KEY: groqKey() },
    });
    proc = p;
    status.running = true;
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    const log = (d: string) => {
      for (const l of d.split('\n')) if (l.trim()) console.log(l.trim().startsWith('[') ? l.trim() : `[narrador] ${l.trim()}`);
      const err = d.split('\n').find((l) => /Error|Traceback|ERRO/.test(l));
      if (err) status.error = err.trim().slice(0, 200);
    };
    p.stdout.on('data', log);
    p.stderr.on('data', log);
    p.on('exit', (code) => {
      // o ouvinte ANTIGO (fechado ao religar) não pode marcar o novo como desligado
      if (proc !== p) return;
      proc = null;
      status.running = false;
      if (code && !status.error) status.error = `o ouvinte parou (código ${code})`;
      push();
    });
    push();
    return { ok: true };
  }
  function stop() {
    const p = proc;
    proc = null;
    try {
      p?.kill();
    } catch {
      /* já saiu */
    }
    status.running = false;
    push();
  }

  /** chave do Groq: variável de ambiente do processo OU a de usuário do Windows */
  function groqKey(): string {
    if (process.env.GROQ_API_KEY) return process.env.GROQ_API_KEY;
    if (process.platform !== 'win32') return '';
    const r = spawnSync('powershell', ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('GROQ_API_KEY','User')"], { encoding: 'utf8' });
    return (r.stdout || '').trim();
  }

  /* ── rotas ── */
  app.get('/api/narrador', (_req, res) => {
    res.json({ ok: true, status: { ...status, auto: cfg.auto }, suggestions, heard: heard.slice(-12), device: cfg.device, groq: !!groqKey() });
  });
  app.get('/api/narrador/devices', async (_req, res) => {
    const d = await ensurePy(['sounddevice']);
    if (!d.ok) return res.json({ ok: false, error: d.error });
    const r = spawnSync(pythonCmd(), [WORKER, '--list'], { encoding: 'utf8', timeout: 30_000 });
    try {
      res.json({ ok: true, devices: JSON.parse(r.stdout) });
    } catch {
      res.json({ ok: false, error: (r.stderr || 'não listei os microfones').slice(-300) });
    }
  });
  app.post('/api/narrador/start', async (req, res) => {
    const device = String(req.body?.device ?? cfg.device ?? '');
    const file = req.body?.file ? String(req.body.file) : undefined;
    if (!file) {
      cfg = { ...cfg, device };
      saveCfg(cfg);
    }
    res.json(await start({ device, file }));
  });
  app.post('/api/narrador/stop', (_req, res) => {
    stop();
    res.json({ ok: true });
  });
  app.post('/api/narrador/auto', (req, res) => {
    cfg = { ...cfg, auto: { ...cfg.auto, ...(req.body ?? {}) } };
    saveCfg(cfg);
    push();
    res.json({ ok: true, auto: cfg.auto });
  });
  /** vocabulário pro Whisper (nomes dos jogadores/times melhoram muito o acerto) */
  app.get('/api/narrador/vocab', (_req, res) => {
    const st = deps.get();
    const names = rosterOf(st).map((p) => p.name);
    // jogadores primeiro (a dica do Whisper tem limite de tamanho); as marcas no fim
    res.json({ ok: true, teams: [st.teams.home.name, st.teams.away.name], players: [...names, ...(deps.extraVocab?.() ?? [])] });
  });
  /** o worker manda cada frase ouvida + contadores */
  /* ── GRITO DE GOL (medido no som pelo narrador.py) ──
     O "GOOOOL" esticado o Whisper não sabe escrever (vira "Gomes", "Go"…). Grito ≥ 1,4 s abre um
     gol pendente; o time vem da frase do grito ou das seguintes ("…do Ranca Toco") em até 15 s.
     Sem time: sugere GOL pros dois lados — você confirma o certo e descarta o outro. */
  let pending: { at: number; secs: number; texts: string[]; timer: ReturnType<typeof setTimeout> } | null = null;
  let lastShoutGoal = 0;
  const shoutNote = (p: NonNullable<typeof pending>) => `📣 grito de ${p.secs.toFixed(1)}s${p.texts.length ? ` — “${p.texts.join(' ').slice(0, 60)}”` : ''}`;
  function resolvePending(): boolean {
    if (!pending) return false;
    // reaproveita o leitor de gol: "gooool" + o que o narrador disse em volta → time/jogador
    // a frase do próprio grito, se curta, é o Whisper "chutando" (o GOOOL vira "Gomes" — às vezes o
    // nome de um jogador da dica!): serve pro momento, não pra dizer o autor
    const [first, ...rest] = pending.texts;
    const words = (first ?? '').split(/\s+/).filter(Boolean).length;
    const said = (words <= 2 ? rest : pending.texts).join(' ');
    if (!said) return false;
    const evs = parseNarration(`gooool ${said}`, deps.get()).filter((e) => e.kind === 'goal');
    if (!evs.length) return false;
    const p = pending;
    clearTimeout(p.timer);
    pending = null;
    lastShoutGoal = Date.now();
    suggest(evs[0], shoutNote(p), p.at);
    return true;
  }
  function onShout(secs: number, text: string, at: number) {
    if (text && isChance(text)) return; // "uuuuh", "quase" — grito de chance, não de gol
    if (deps.get().clock.period === 'HT' || deps.get().clock.period === 'FT') return;
    if (pending) {
      pending.secs = Math.max(pending.secs, secs);
      if (text) pending.texts.push(text);
      resolvePending();
      return;
    }
    if (Date.now() - lastShoutGoal < 60_000) return; // o mesmo gol (o narrador grita em ondas)
    if (suggestions.some((s) => s.event.kind === 'goal')) return; // as regras já sugeriram
    console.log(`[narrador] 📣 grito de ${secs.toFixed(1)}s ← “${text}”`);
    pending = {
      at,
      secs,
      texts: text ? [text] : [],
      timer: setTimeout(() => {
        const p = pending;
        if (!p) return;
        pending = null;
        lastShoutGoal = Date.now();
        // ninguém falou o time: pergunta (dois botões — confirme o certo, descarte o outro)
        for (const team of ['home', 'away'] as const) suggest({ kind: 'goal', team }, `${shoutNote(p)} — de quem foi?`, p.at, { ask: true });
      }, 15_000),
    };
    resolvePending();
  }

  /* ── GOL ANULADO: o narrador fala "anulado / não valeu / impedimento…" até 5 min depois de um gol ──
     - o gol ainda está só SUGERIDO (não foi pro placar)? → some a sugestão (e o grito pendente)
     - já foi pro placar? → sugere "❌ GOL ANULADO" (tira 1 do placar desse time), você confirma */
  let lastGoal: { team: 'home' | 'away'; at: number } | null = null;
  const noteGoal = (ev: MatchEvent) => {
    if (ev.kind === 'goal') lastGoal = { team: ev.team, at: Date.now() };
    if (ev.kind === 'goal_cancel') lastGoal = null;
  };
  function onAnnul(text: string): boolean {
    if (!isAnnul(text)) return false;
    let did = false;
    // 1) gol ainda só sugerido / grito pendente → descarta
    for (const s of suggestions.filter((x) => x.event.kind === 'goal')) { drop(s.id); did = true; }
    if (pending) { clearTimeout(pending.timer); pending = null; lastShoutGoal = Date.now(); did = true; }
    if (did) { console.log('[narrador] gol anulado antes de confirmar ←', JSON.stringify(text)); return true; }
    // 2) gol já no placar há pouco → sugere desfazer
    const st = deps.get();
    const team = lastGoal && Date.now() - lastGoal.at < 5 * 60_000 ? lastGoal.team : null;
    const side = team ?? (sideMentioned(text, st) as 'home' | 'away' | null);
    if (!side || (st.score[side] ?? 0) <= 0 || (!team && !/\bgol\b/.test(text.toLowerCase()))) return false;
    suggest({ kind: 'goal_cancel', team: side }, text, undefined, { ask: true });
    return true;
  }

  /* ── ESCUTA RÁPIDA: só o INÍCIO (começa o jogo / 2º tempo), ~1 s depois de falado ── */
  const waitingStart = () => ['PRE', 'HT', 'FT'].includes(deps.get().clock.period);
  app.get('/api/narrador/partial', (_req, res) => res.json({ ok: true, want: waitingStart() }));
  // o que foi ouvido nos últimos segundos (escuta rápida + frases completas)
  const recentText: Array<{ t: number; text: string }> = [];
  const remember = (text: string) => {
    recentText.push({ t: Date.now(), text });
    while (recentText.length && Date.now() - recentText[0].t > 10_000) recentText.shift();
  };
  app.post('/api/narrador/partial', (req, res) => {
    const text = String(req.body?.text ?? '').trim();
    // "daqui a pouco começa…" dito há pouco → a escuta rápida não decide (o caminho normal decide)
    const notYet = recentText.some((r) => Date.now() - r.t < 4000 && saysNotYet(r.text));
    if (text) remember(text);
    if (text && waitingStart() && !notYet) {
      const evs = parseNarration(text, deps.get()).filter((e) => e.kind === 'kickoff' || e.kind === 'second_half');
      // falado ~1 s antes de chegar aqui (+ o tempo da espiada)
      for (const ev of evs) {
        console.log(`[narrador] ⚡ escuta rápida: ${ev.kind} ← “${text}”`);
        suggest(ev, `⚡ ${text}`, Date.now() - (Number(req.body?.ms) || 0) - 1000);
      }
    }
    res.json({ ok: true });
  });

  app.post('/api/narrador/heard', (req, res) => {
    const b = req.body ?? {};
    if (typeof b.groqReqLastMin === 'number') status.groqReqLastMin = b.groqReqLastMin;
    if (typeof b.groqAudioSecLastHour === 'number') status.groqAudioSecLastHour = b.groqAudioSecLastHour;
    if (b.engine) status.engine = String(b.engine);
    if (b.error !== undefined) status.error = String(b.error || '');
    const text = String(b.text ?? '').trim();
    const shout = Number(b.shout) || 0;
    // a frase terminou agora; o grito começou ~ a duração dela antes
    if (shout > 0) onShout(shout, text, Date.now() - Math.round((Number(b.secs) || shout) * 1000) - (Number(b.ms) || 0));
    else if (text && pending) {
      pending.texts.push(text);
      resolvePending();
    }
    if (text) remember(text);
    const annul = !!text && onAnnul(text);
    if (text) {
      const prev = heard[heard.length - 1];
      const entry: { t: number; text: string; engine: string; did?: string[] } = { t: Date.now(), text, engine: String(b.engine ?? '') };
      heard.push(entry);
      reading = entry;
      if (annul) note('❌ gol anulado');
      while (heard.length > 40) heard.shift();
      let evs = parseNarration(text, deps.get());
      // frase sozinha não disse nada? junta com a anterior (o narrador quebra a frase:
      // "Substituição no Aranãs" | "sai o Freitas, entra o Cordeiro")
      if (!evs.length && prev && Date.now() - prev.t < 8000) {
        const both = `${prev.text} ${text}`;
        evs = parseNarration(both, deps.get());
        for (const ev of evs) suggest(ev, both);
      } else {
        const spokenAt = Date.now() - Math.round((Number(b.lag) || 0) * 1000);
        for (const ev of evs) suggest(ev, text, ev.kind === 'kickoff' || ev.kind === 'second_half' ? spokenAt : undefined);
      }
      // as regras já pegaram o gol (o narrador falou o time junto): o grito pendente não precisa
      if (pending && evs.some((e) => e.kind === 'goal')) {
        clearTimeout(pending.timer);
        pending = null;
        lastShoutGoal = Date.now();
      }
      deps.onHeard?.(text, evs.length > 0 || shout > 0 || annul);
      // nada? diz por quê, quando é óbvio (fase errada pra frase de início/escalação)
      if (!entry.did?.length) {
        const ph = deps.get().clock.period;
        const nome: Record<string, string> = { PRE: 'pré-jogo', '1H': '1º tempo', HT: 'intervalo', '2H': '2º tempo', FT: 'fim de jogo', PEN: 'pênaltis' };
        const quer = parseNarration(text, { ...deps.get(), clock: { ...deps.get().clock, period: 'PRE' } }).filter((e) => e.kind === 'kickoff' || e.kind === 'lineup');
        // ("bola rolando" no meio do jogo é normal: só avisa escalação fora do pré-jogo e início depois do fim)
        const q = quer.find((e) => e.kind === 'lineup' || (e.kind === 'kickoff' && ph === 'FT'));
        if (q && ph !== 'PRE') note(`⚠ parece ${q.kind === 'kickoff' ? 'início de jogo' : 'escalação'}, mas o placar está em ${nome[ph] ?? ph}`);
      }
      reading = null;
    }
    push();
    res.json({ ok: true });
  });
  app.post('/api/narrador/confirm/:id', (req, res) => {
    res.json(confirm(req.params.id, req.body?.event));
  });
  app.post('/api/narrador/dismiss/:id', (req, res) => {
    drop(req.params.id);
    push();
    res.json({ ok: true });
  });
  /** testar o leitor sem microfone: { text } → sugestões */
  app.post('/api/narrador/test', (req, res) => {
    const text = String(req.body?.text ?? '');
    const evs = parseNarration(text, deps.get());
    for (const ev of evs) suggest(ev, text);
    res.json({ ok: true, events: evs });
  });

  /* ── momentos do jogo pelo botão do operador ── */
  /* ── O MANUAL MANDA: o que o operador já fez pelo painel, a voz não repete ──
     (ex.: somou o gol no botão e o narrador grita "gol" depois → não soma de novo) */
  function manual(ev: MatchEvent) {
    const key = evKey(ev);
    recent.push({ key, at: Date.now(), auto: true }); // trava de repetição como se a voz já tivesse feito
    for (const s of suggestions.filter((x) => evKey(x.event) === key || (ev.kind === 'goal' && x.event.kind === 'goal' && x.event.team === ev.team))) drop(s.id);
    if (ev.kind === 'goal' && pending) { clearTimeout(pending.timer); pending = null; lastShoutGoal = Date.now(); }
    noteGoal(ev);
    push();
  }

  app.post('/api/match/event', (req, res) => {
    const ev = req.body as MatchEvent;
    if (!ev || typeof ev.kind !== 'string') return res.json({ ok: false, error: 'evento inválido' });
    const r = applyMatchEvent(ev, deps);
    if (r.ok) { manual(ev); deps.onEvent?.(ev); }
    res.json(r);
  });

  process.on('exit', () => proc?.kill());
  return { suggest, manual };
}

export type { OverlayState };
