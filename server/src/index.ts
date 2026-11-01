import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import {
  displayMs,
  PERIOD_SHORT,
  PERIOD_DISPLAY_OFFSET_MS,
  isInbound,
  type Cue,
  type InboundMessage,
  type OverlayState,
  type Replay,
  type ReplayTake,
  type SponsorSlot,
  type StudioState,
} from '@aranas/shared';
import { StateStore } from './state-store.js';
import { WsHub } from './ws-hub.js';
import { Rotations } from './rotations.js';
import { importFromSheets, type SheetsConfig } from './sheets.js';
import { atualizaNomesBoard, atualizaNomesLista, buildLineupBoard, listRosters, loadRosters, salvarApelido, salvarJogador } from './lineup.js';
import {
  airSteps,
  backToLive,
  camCheck,
  camConfig,
  camIsRecording,
  camRecord,
  currentProgramScene,
  obsBackLive,
  getRecordDir,
  ensureCamFilters,
  listObsInputs,
  listObsScenes,
  obsScreenshot,
  obsCams,
  obsEvents,
  obsStatus,
  reconnectObs,
  replayDebug,
  replayPause,
  replaySeek,
  replaySpeed,
  replayStatus,
  saveReplay,
  sponsorFrame,
  studioAir,
  studioDirs,
  studioNames,
  studioOnAir,
  studioSetup,
} from './obs.js';
import { loadSettings, updateSettings, type ReplaySettings } from './settings.js';
import type { PlayStep } from './obs.js';
import { registerCalibRoutes } from './calib.js';
import { registerNarrador } from './narrador.js';
import { registerPreflight, serveApps } from './preflight.js';
import { registerIfut } from './ifut.js';
import { registerLances } from './lances.js';
import { OUT_DIR as HIGHLIGHTS_DIR } from './highlights.js';
import { folderForMatch, vinhetaFile } from './preflight.js';
import { isChance } from './match.js';
import https from 'node:https';
import { registerAtem } from './atem.js';
import { registerEquipe } from './equipe.js';
import { registerCelcam } from './celcam.js';
import { PATRO_SCENE, registerPatrocinio } from './patrocinio.js';
import { registerNarradorIA } from './narrador-ia.js';
import { registerArtilheiro } from './artilheiro.js';
import { registerPenalties } from './penalties.js';
import { registerCraque } from './craque.js';
import { registerMarca } from './marca.js';
import { registerDividida } from './dividida.js';
import { DRONE_SOURCE, obsRaw, onObsConectado } from './obs.js';
import { registerBanco } from './banco.js';
import { INICIO, INTERVALO, registerTelas } from './telas.js';
import { registerGravacao } from './gravacao.js';
import { registerCameras, vcamConfig, vcamFix } from './cameras.js';
import { replayAudioSetup as replayAudio } from './replay-audio.js';
import { registerReplayCelular } from './replay-celular.js';
import { registerTabela } from './tabela.js';
import { registerRede } from './rede.js';
import { registerDisco } from './disco.js';
import { registerMusica } from './musica.js';
import { registerEditorCine } from './editorcine.js';
import { registerTakeAr, TAKE_SOURCE } from './takear.js';
import { registerLocucao } from './locucao.js';
import { registerVirais } from './virais.js';
import { registerPrevia } from './previa.js';
import { registerYtChat } from './ytchat.js';
import { registerTarjas } from './tarjas.js';
import { registerEfeitos } from './efeitos.js';
import { fonteYoutube, linkYoutube, registerYoutubeTela, YT_FONTE } from './youtube-tela.js';
import { registerBatePapo, guardarFonte } from './batepapo.js';
import { registerMascote } from './mascote.js';
import { registerRegistro } from './registro.js';
import { registerDrone } from './drone.js';
import { registerObsColecao } from './obscolecao.js';
import { dados, registerDados } from './dados.js';
import { registerSpotify } from './spotify.js';
import { registerVinhetaIntervalo } from './vinheta-intervalo.js';
import { registerAtualizar } from './atualizar.js';
import { MDNS_NAME, startMdns } from './mdns.js';
import { makeRostos, photoFallback } from './fotos.js';
import { registerYoutube } from './youtube.js';
import { registerMelhores } from './melhores.js';

const PORT = Number(process.env.PORT ?? 4000);

const sheetsConfig: SheetsConfig = {
  spreadsheetId: process.env.GOOGLE_SHEETS_ID,
  credentialsPath: process.env.GOOGLE_CREDENTIALS_PATH,
  tabConfig: process.env.SHEET_TAB_CONFIG ?? 'Config',
  tabHome: process.env.SHEET_TAB_HOME ?? 'Casa',
  tabAway: process.env.SHEET_TAB_AWAY ?? 'Visitante',
};

const store = new StateStore();
const hub = new WsHub();
let cueSeq = 0;
const rotations = new Rotations(store, (state) => broadcastState(state));
loadRosters();
// escalação já montada antes de reiniciar: vem com os nomes atuais do elenco (primeiro nome / apelido)
{
  const st = store.get() as any;
  const quadro = atualizaNomesBoard(st.lineupBoard);
  const casa = atualizaNomesBoard(st.lineupStore?.home);
  const fora = atualizaNomesBoard(st.lineupStore?.away);
  const jogoCasa = atualizaNomesLista(st.lineups?.home?.players);
  const jogoFora = atualizaNomesLista(st.lineups?.away?.players);
  const total = quadro.mudou + casa.mudou + fora.mudou + jogoCasa.mudou + jogoFora.mudou;
  if (total) {
    store.patch({
      lineupBoard: quadro.board,
      lineupStore: { home: casa.board, away: fora.board },
      lineups: { home: { players: jogoCasa.players }, away: { players: jogoFora.players } },
    } as any);
    console.log(`[lineup] escalação guardada: ${total} nomes atualizados`);
  }
}

/* ─────────────────────────── HTTP ─────────────────────────── */

const app = express();
app.use(cors());
app.use(express.json({ limit: '12mb' }));

app.get('/healthz', (_req, res) => res.json({ ok: true }));

app.get('/api/state', (_req, res) => res.json(store.get()));

/** IPs da máquina na rede local — o painel usa p/ gerar o QR code de pareamento. */
const PANEL_PORT = Number(process.env.PANEL_PORT ?? 5174);
/* nome fixo na rede (copa-aranas.local → IP atual): o ícone do app no celular abre em qualquer Wi-Fi */
const mdns = startMdns();
app.get('/api/mdns', (_req, res) => { const s = mdns.status(); res.json({ ok: true, name: MDNS_NAME, running: s.ok, error: s.error, answered: s.answered }); });
app.get('/api/netinfo', (_req, res) => {
  const ifaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(ifaces)) {
    for (const ni of list ?? []) {
      if (ni.family !== 'IPv4' || ni.internal) continue;
      ips.push(ni.address);
    }
  }
  // prioriza faixas domésticas (192.168 / 10 / 172.16-31)
  const priv = (ip: string) => /^192\.168\./.test(ip) || /^10\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
  ips.sort((a, b) => Number(priv(b)) - Number(priv(a)));
  res.json({ ok: true, ips, apiPort: PORT, panelPort: PANEL_PORT, fixedName: MDNS_NAME, fixedUrl: `https://${MDNS_NAME}:${HTTPS_PORT}/movel` });
});

// espelha as logos de patrocinador (o painel :5174 usa isto pra pré-visualizar)
app.use(
  '/sponsors',
  express.static(path.resolve(process.cwd(), '../overlay/public/sponsors')),
);
// artes dos cards de patrocínio (fundo + logo, scripts/artes-rodape-ia.py)
app.use(
  '/sponsors-arte',
  express.static(path.resolve(process.cwd(), '../overlay/public/sponsors-arte')),
);

// espelha fotos de jogadores/comissão + elenco (o painel :5174 usa pra pré-visualizar)
const OVERLAY_PUBLIC = path.resolve(process.cwd(), '../overlay/public');
// foto com o rosto no centro (/rostos/…) + acha .png/.jpg trocados no cadastro
app.use(photoFallback(OVERLAY_PUBLIC));
makeRostos();
app.use('/players', express.static(path.join(OVERLAY_PUBLIC, 'players')));
app.use('/coaches', express.static(path.join(OVERLAY_PUBLIC, 'coaches')));
app.use('/logos', express.static(path.join(OVERLAY_PUBLIC, 'logos')));
app.use('/competition', express.static(path.join(OVERLAY_PUBLIC, 'competition')));
app.use('/marca', express.static(path.join(OVERLAY_PUBLIC, 'marca')));
app.get('/rosters.json', (_req, res) => res.sendFile(path.join(OVERLAY_PUBLIC, 'rosters.json')));

/* ─────────────────────── ESCALAÇÃO (lineup board) ─────────────────────── */

app.get('/api/rosters', (_req, res) => res.json({ ok: true, teams: listRosters() }));
/** corrigir nome/número/posição, acrescentar ou tirar um jogador do elenco — salvo pros próximos jogos
 *  { slug, orig?, name?, number?, position?, apelido?, remover? } (sem orig = jogador novo) */
app.post('/api/elenco/jogador', (req, res) => {
  const b = req.body ?? {};
  const slug = String(b.slug ?? '');
  if (!slug) return res.json({ ok: false, error: 'qual time?' });
  const r = salvarJogador(slug, {
    orig: b.orig == null || b.orig === '' ? null : String(b.orig),
    name: b.name != null ? String(b.name) : undefined,
    number: b.number == null || b.number === '' ? undefined : Number(b.number),
    position: b.position != null ? String(b.position) : undefined,
    apelido: b.apelido != null ? String(b.apelido) : undefined,
    remover: !!b.remover,
  });
  res.json(r.ok ? { ok: true, teams: listRosters() } : r);
});
/** FOTO NOVA de um jogador do elenco (tirada/escolhida no celular): { slug, orig, dataUrl }
 *  salva em overlay/public/players/<time>/ (+ a versão "rosto" que o app e o overlay usam) e vale pros próximos jogos */
app.post('/api/elenco/foto', async (req, res) => {
  const b = req.body ?? {};
  const slug = String(b.slug ?? '').replace(/[^a-z0-9-]/gi, '');
  const orig = String(b.orig ?? '');
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(b.dataUrl ?? ''));
  if (!slug || !orig || !m) return res.json({ ok: false, error: 'foto inválida' });
  const nome = `app-${Date.now().toString(36)}.jpg`;
  const pub = path.resolve(process.cwd(), '../overlay/public');
  const dir = path.join(pub, 'players', slug), dirR = path.join(pub, 'rostos', 'players', slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(dirR, { recursive: true });
  const tmp = path.join(os.tmpdir(), `copa-foto-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
  fs.writeFileSync(tmp, Buffer.from(m[2], 'base64'));
  const ff = (args: string[]) => new Promise<boolean>((ok) => { const p = spawn('ffmpeg', ['-v', 'error', '-y', '-i', tmp, ...args], { windowsHide: true }); p.on('exit', (c) => ok(c === 0)); p.on('error', () => ok(false)); });
  // a original (até 1200 px) e o "rosto" (320 px, quadrado do centro-alto da foto)
  const ok1 = await ff(['-vf', "scale='min(1200,iw)':-2", '-q:v', '3', path.join(dir, nome)]);
  const ok2 = await ff(['-vf', "crop='min(iw,ih)':'min(iw,ih)':'(iw-min(iw,ih))/2':0,scale=320:320", '-q:v', '3', path.join(dirR, nome)]);
  fs.rmSync(tmp, { force: true });
  if (!ok1 || !ok2) return res.json({ ok: false, error: 'não consegui salvar a foto' });
  const r = salvarJogador(slug, { orig, photo: `/players/${slug}/${nome}` });
  res.json(r.ok ? { ok: true, teams: listRosters() } : r);
});
/** apelido de um jogador { slug, number, apelido } (vazio = tira) */
app.post('/api/apelido', (req, res) => {
  const slug = String(req.body?.slug ?? '');
  const number = Number(req.body?.number);
  if (!slug || !Number.isFinite(number)) return res.json({ ok: false, error: 'jogador inválido' });
  salvarApelido(slug, number, String(req.body?.apelido ?? ''));
  res.json({ ok: true });
});

/** Endpoint pro agente de WhatsApp / painel: define a escalação em tela cheia. */
app.post('/api/lineup', (req, res) => {
  try {
    const side = req.body?.side === 'away' ? 'away' : 'home';
    const board = { ...buildLineupBoard(req.body ?? {}), side, visible: false, step: 1 };
    // guarda no slot do lado E deixa ativa
    broadcastState(
      store.patch({ lineupBoard: board, lineupStore: { [side]: board } } as any),
    );
    res.json({ ok: true, board });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: String(err?.message ?? err) });
  }
});

/** Troca qual escalação (casa/visitante) está ativa no overlay. */
app.post('/api/lineup/side', (req, res) => {
  const side = req.body?.side === 'away' ? 'away' : 'home';
  const stored = (store.get() as any).lineupStore?.[side];
  if (!stored) return res.status(404).json({ ok: false, error: `sem escalação de "${side}"` });
  broadcastState(store.patch({ lineupBoard: { ...stored, step: 0, visible: false } } as any));
  res.json({ ok: true, side });
});

/** Mostra / esconde o gráfico de escalação (animado no overlay). */
app.post('/api/lineup/visible', (req, res) => {
  const visible = !!req.body?.visible;
  const cur = store.get().lineupBoard;
  broadcastState(
    store.patch({ lineupBoard: { visible, step: visible && cur.step < 1 ? 1 : cur.step } as any }),
  );
  res.json({ ok: true, visible });
});

/** Operador "roda a animação": avança/volta o passo do slide. */
app.post('/api/lineup/step', (req, res) => {
  const b = store.get().lineupBoard;
  const total = 1 + Math.max(b.starters.length, 0);
  const body = req.body ?? {};
  let step = b.step;
  if (body.op === 'next') step = b.step + 1;
  else if (body.op === 'prev') step = b.step - 1;
  else if (body.op === 'reset') step = 0;
  else if (body.op === 'end') step = total;
  else if (typeof body.set === 'number') step = body.set;
  step = Math.max(0, Math.min(total, step));
  broadcastState(store.patch({ lineupBoard: { step, visible: step > 0 } as any }));
  res.json({ ok: true, step, total });
});

/* ─────────────────────── ARBITRAGEM ─────────────────────── */

app.post('/api/referee', (req, res) => {
  const b = req.body ?? {};
  const ref = {
    main: String(b.main ?? ''),
    assistant1: String(b.assistant1 ?? ''),
    assistant2: String(b.assistant2 ?? ''),
    fourth: String(b.fourth ?? ''),
  };
  broadcastState(store.patch({ referee: ref } as any));
  res.json({ ok: true, referee: ref });
});

app.post('/api/referee/visible', (req, res) => {
  broadcastState(store.patch({ referee: { visible: !!req.body?.visible } } as any));
  res.json({ ok: true });
});

/* ─────────────────────── REPLAY (integração OBS) ─────────────────────── */

app.get('/api/obs/status', (_req, res) => res.json({ ok: true, ...obsStatus() }));

const EMPTY_REPLAY: Replay = {
  active: false,
  label: 'REPLAY',
  takes: [],
  queue: [],
  speed: 100,
  nowPlaying: null,
};
function replayState(): Replay {
  return { ...EMPTY_REPLAY, ...(store.get().replay ?? {}) };
}
let takeSeq = 0;
/** de que tipo é o replay no ar agora — usado só pra saber se toca o wipe na volta ao vivo */
let currentReplayKind: 'buffer' | 'cam' | 'mixed' | null = null;
const THUMB_DIR = path.resolve(process.cwd(), 'takes-thumb');

/**
 * Em que cena/fonte do OBS ESTE take deve tocar:
 *  1. cena PRÓPRIA da câmera (modo "detalhe") vence;
 *  2. senão, se for clipe de câmera (🎥), a cena global dos clipes de câmera;
 *  3. senão, a cena padrão do replay (retorna {} = usa o default do airSteps).
 */
function takePlay(tk: ReplayTake, rep: ReplaySettings): { scene?: string; source?: string } {
  if (tk.playScene) return { scene: tk.playScene, source: tk.playSource };
  if (tk.kind === 'cam' && rep.camScene)
    return { scene: rep.camScene, source: rep.camSource || rep.playSource };
  return {};
}

/** tira um frame da fonte/cena do OBS e amarra na miniatura do take */
async function makeThumb(id: string, source: string): Promise<void> {
  const src = source === '@program' ? await currentProgramScene() : source;
  if (!src) return;
  const buf = await obsScreenshot(src);
  if (!buf) return;
  try {
    fs.mkdirSync(THUMB_DIR, { recursive: true });
    fs.writeFileSync(path.join(THUMB_DIR, `${id}.jpg`), buf);
  } catch {
    return;
  }
  const takes = replayState().takes.map((t) =>
    t.id === id ? { ...t, thumb: `/takes-thumb/${id}.jpg` } : t,
  );
  broadcastState(store.patch({ replay: { takes } } as any));
}

/** guarda um take novo no estado (mais recente primeiro, no máximo 20). */
function addTake(t: Omit<ReplayTake, 'id' | 'createdAt'>, thumbSource?: string): ReplayTake {
  const take: ReplayTake = {
    ...t,
    id: `t${Date.now().toString(36)}${++takeSeq}`,
    createdAt: Date.now(),
  };
  const takes = [take, ...replayState().takes].slice(0, 20);
  broadcastState(store.patch({ replay: { takes } } as any));
  if (thumbSource) void makeThumb(take.id, thumbSource);
  return take;
}

app.get('/takes-thumb/:id', (req, res) => {
  const safe = String(req.params.id).replace(/\.jpg$/i, '').replace(/[^a-z0-9]/gi, '');
  const p = path.join(THUMB_DIR, `${safe}.jpg`);
  if (fs.existsSync(p)) res.sendFile(p);
  else res.status(404).end();
});

/** takes disponíveis + fila (o painel/celular lê isto pra montar a lista) */
app.get('/api/replay/takes', (_req, res) => {
  const r = replayState();
  res.json({ ok: true, takes: r.takes, queue: r.queue, speed: r.speed, nowPlaying: r.nowPlaying });
});

/** grava os últimos N segundos (Replay Buffer do OBS) → vira um take */
/** GRAVAR em andamento — o ▶ REPLAY apertado logo depois espera ele terminar (senão tocaria o anterior) */
let savingReplay: Promise<unknown> | null = null;
/**
 * REPLAY QUE TERMINA AGORA — da câmera LIMPA (sem placar), recortada da gravação do jogo inteiro.
 * Sem a câmera limpa gravando, usa o Replay Buffer do OBS (com placar) como antes.
 */
async function saveCleanReplay(seconds = 30): Promise<{ ok: boolean; path?: string; error?: string; endAt?: number; clean?: boolean }> {
  const to = Date.now();
  if (cameras.recording('limpa')) {
    const hh = new Date(to).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p = await cameras.cutRaw('limpa', to - seconds * 1000, to, `replay ${hh}`);
    if (p) return { ok: true, path: p, endAt: to, clean: true };
  }
  return saveReplay();
}
/** o botão ● GRAVAR REPLAY (painel, celular dos comentaristas…): take + melhores momentos + ângulos */
async function recordReplay(by = ''): Promise<{ ok: boolean; path?: string; error?: string; take?: ReplayTake; clean?: boolean }> {
  const p = saveCleanReplay();
  savingReplay = p.finally(() => { savingReplay = null; });
  const r = await p;
  // os celulares e o multiview gravam no PC: o ângulo deles sai mesmo sem o Replay Buffer do OBS
  const hh = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  cameras.cutPhones(Date.now() - 20_000, Date.now(), `Lance ${hh}`).catch(() => {});
  cameras.cutTake('multiview', Date.now() - 20_000, Date.now(), `Multiview — Lance ${hh}`).catch(() => {});
  if (r.ok && r.path) {
    const take = addTake({ path: r.path, label: `${r.clean ? '🎥 ' : ''}Lance ${hh}${by ? ` · ${by}` : ''}`, kind: 'buffer' }, r.clean ? undefined : '@program');
    lances.fromReplay(r.path, r.endAt); // entra nos melhores momentos
    return { ok: true, path: r.path, take, clean: !!r.clean };
  }
  if (r.ok && !r.path) return { ok: false, error: 'o OBS gravou mas não devolveu o arquivo — tente de novo' };
  return r;
}
app.post('/api/replay/save', async (_req, res) => {
  const r = await recordReplay();
  res.json(r.ok ? { ok: true, path: r.path, clean: r.clean } : r);
});

/**
 * Coloca take(s) no ar. Body:
 *   { ids?: string[], target?: string, speed?: number }
 * Com `ids` → toca esse(s) clipe(s) (playout individual da lista).
 * Sem `ids` → toca o último REPLAY DO PROGRAMA (o botão "Replay" / estilo).
 */
app.post('/api/replay/air', async (req, res) => {
  const body = (req.body ?? {}) as { ids?: unknown; speed?: unknown; target?: unknown };
  // ▶ REPLAY (sem escolher clipe): só os últimos N s do último GRAVAR — não o arquivo inteiro de 60 s
  if (!(Array.isArray(body.ids) && body.ids.length)) {
    if (savingReplay) await savingReplay.catch(() => {});
    await new Promise((r) => setTimeout(r, 300)); // o take entra na lista logo depois do arquivo
    const buf = replayState().takes.find((tk) => tk.kind === 'buffer' && tk.path);
    if (!buf) return res.json({ ok: false, error: 'nenhum replay gravado ainda — aperte ● GRAVAR REPLAY' });
    return res.json(await lances.airTail(buf.path));
  }
  const speedOverride = Number(body.speed) > 0 ? Number(body.speed) : undefined;
  const targetId = typeof body.target === 'string' ? body.target : undefined;
  const r = replayState();
  const rep = loadSettings().replay;
  const t = rep.targets.find((x) => x.id === targetId) ?? rep.targets[0];
  const speed = speedOverride ?? t?.speed ?? 100;

  const byId = new Map(r.takes.map((tk) => [tk.id, tk]));
  const ids: string[] = Array.isArray(body.ids) && body.ids.length
    ? body.ids.map(String)
    : (() => {
        // sem ids → só o último replay do PROGRAMA (não a lista toda de clipes)
        const buf = r.takes.find((tk) => tk.kind === 'buffer');
        return buf ? [buf.id] : [];
      })();
  const playable = ids.filter((id) => byId.get(id)?.path);
  const steps: PlayStep[] = playable.map((id) => {
    const tk = byId.get(id)!;
    return {
      kind: 'video' as const,
      path: tk.path,
      speed,
      takeId: id,
      // clipe de câmera → cena própria da câmera ou a cena global dos clipes de câmera
      ...takePlay(tk, rep),
    };
  });

  if (steps.length > 0) {
    const kinds = new Set(playable.map((id) => byId.get(id)!.kind));
    currentReplayKind = kinds.size === 1 ? [...kinds][0] : 'mixed';
  }
  const result =
    steps.length > 0
      ? await airSteps(steps, rep.playScene, rep.playSource, t?.vinheta ?? false)
      : {
          ok: false,
          error: Array.isArray(body.ids)
            ? 'esse clipe não tem arquivo'
            : 'nenhum replay do programa ainda — aperte GRAVAR REPLAY',
        };
  if (result.ok) {
    broadcastState(
      store.patch({
        replay: { active: true, speed, nowPlaying: playable[0] ?? null },
      } as any),
    );
    hub.broadcast({ type: 'cue', cue: { name: 'replay:enter' }, id: `c${++cueSeq}`, ts: Date.now() });
  }
  res.json({ ...result, count: steps.length });
});

/** lista os "estilos" de replay configurados (o painel do operador faz um botão por estilo) */
app.get('/api/replay/targets', (_req, res) => {
  res.json({ ok: true, targets: loadSettings().replay.targets });
});

/**
 * Roda uma sequência pré-montada (câmera → câmera → cena → encerra), 1 botão.
 * Body: { id }. Resolve cada passo:
 *   programa → o último "GRAVAR REPLAY" · cam → o take mais recente da câmera · scene → segura N s
 */
app.post('/api/replay/sequence', async (req, res) => {
  const id = String((req.body as { id?: unknown })?.id ?? '');
  const rep = loadSettings().replay;
  const seq = rep.sequences.find((s) => s.id === id);
  if (!seq) return res.json({ ok: false, error: 'sequência não encontrada' });

  const takes = replayState().takes;
  const latest = (pred: (t: ReplayTake) => boolean) => takes.find(pred)?.path;

  const steps: PlayStep[] = [];
  const skipped: string[] = [];
  for (const st of seq.steps) {
    if (st.kind === 'scene' && st.scene) {
      steps.push({ kind: 'scene', scene: st.scene, seconds: st.seconds ?? 4 });
    } else if (st.kind === 'programa') {
      const p = latest((t) => t.kind === 'buffer');
      if (p)
        steps.push({
          kind: 'video',
          path: p,
          speed: st.speed ?? 100,
          takeId: null,
          maxMs: st.seconds ? st.seconds * 1000 : undefined,
        });
      else skipped.push('replay do programa (nada gravado)');
    } else if (st.kind === 'cam' && st.camId) {
      const tk = takes.find((t) => t.kind === 'cam' && t.camId === st.camId);
      if (tk)
        steps.push({
          kind: 'video',
          path: tk.path,
          speed: st.speed ?? 100,
          takeId: tk.id,
          maxMs: st.seconds ? st.seconds * 1000 : undefined,
          ...takePlay(tk, rep),
        });
      else skipped.push(`câmera ${st.camId} (nada gravado)`);
    }
  }
  if (steps.length === 0) {
    return res.json({
      ok: false,
      error: `sem vídeo pra tocar${skipped.length ? ': ' + skipped.join(', ') : ''}`,
    });
  }
  currentReplayKind = seq.steps.some((s) => s.kind === 'programa')
    ? 'mixed'
    : seq.steps.some((s) => s.kind === 'cam')
      ? 'cam'
      : null;

  const playScene = seq.playScene || rep.playScene;
  const playSource = seq.playSource || rep.playSource;
  const r = await airSteps(steps, playScene, playSource, false);
  if (r.ok) {
    broadcastState(store.patch({ replay: { active: true, nowPlaying: null } } as any));
    hub.broadcast({ type: 'cue', cue: { name: 'replay:enter' }, id: `c${++cueSeq}`, ts: Date.now() });
  }
  if (skipped.length) console.log('[replay] passos pulados:', skipped.join(' · '));
  res.json({ ...r, steps: steps.length, skipped });
});

/** define a fila (ordem dos takes que "tocar a fila" vai emendar) */
app.post('/api/replay/queue', (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]).map(String) : [];
  broadcastState(store.patch({ replay: { queue: ids } } as any));
  res.json({ ok: true, queue: ids });
});

/** apaga um take da lista (não apaga o arquivo do disco) */
app.post('/api/replay/take/:id/delete', (req, res) => {
  const id = req.params.id;
  const r = replayState();
  broadcastState(
    store.patch({
      replay: {
        takes: r.takes.filter((t) => t.id !== id),
        queue: r.queue.filter((q) => q !== id),
      },
    } as any),
  );
  res.json({ ok: true });
});

/* ───── operar o replay que está no ar (pausar / câmera lenta / avançar-voltar) ───── */

/** posição/estado do vídeo de replay no ar (o operador faz polling disto) */
app.get('/api/replay/status', async (_req, res) => res.json(await replayStatus()));
app.get('/api/replay/debug', async (_req, res) => res.json(await replayDebug()));

app.post('/api/replay/control', async (req, res) => {
  const b = (req.body ?? {}) as {
    action?: string;
    speed?: unknown;
    toMs?: unknown;
    offsetMs?: unknown;
  };
  if (b.action === 'pause') return res.json(await replayPause(true));
  if (b.action === 'play') return res.json(await replayPause(false));
  if (b.action === 'speed') return res.json(await replaySpeed(Number(b.speed) || 100));
  if (b.action === 'seek') {
    return res.json(
      await replaySeek(
        typeof b.toMs === 'number' ? b.toMs : undefined,
        typeof b.offsetMs === 'number' ? b.offsetMs : undefined,
      ),
    );
  }
  res.json({ ok: false, error: 'ação desconhecida' });
});

/** volta pra cena ao vivo + apaga o selo (sem wipe se era só clipe de câmera) */
/** volta ao vivo + apaga o selo (o botão AO VIVO e o replay automático usam) */
async function goLive() {
  const wasActive = replayState().active;
  const r = await backToLive();
  broadcastState(store.patch({ replay: { active: false, nowPlaying: null } } as any));
  // só manda o cue de saída se realmente tinha um replay no ar (evita wipe fantasma
  // se o operador aperta "AO VIVO" depois que já voltou sozinho)
  // (a volta já pode ter mandado as barras pelo aviso 'live' do OBS: uma vez só)
  if (wasActive && currentReplayKind !== 'cam' && Date.now() - lastExitAt > 1500) {
    lastExitAt = Date.now();
    hub.broadcast({ type: 'cue', cue: { name: 'replay:exit' }, id: `c${++cueSeq}`, ts: Date.now() });
  }
  currentReplayKind = null;
  return r;
}
/** última vez que as barras de saída do replay foram mandadas (evita disparar duas vezes) */
let lastExitAt = 0;
app.post('/api/replay/live', async (_req, res) => {
  // replay na TELA DIVIDIDA: sai com a animação (o jogo volta a ocupar a tela)
  if (dividida.on() && dividida.fonte() === 'replay') return res.json(await dividida.sair());
  res.json(await goLive());
});

/* ───── câmeras independentes (cinegrafista etc — plugin obs-source-record) ───── */

app.get('/api/cam/list', (_req, res) => res.json({ ok: true, cams: obsCams() }));

/** a página /cam do celular faz polling aqui */
app.get('/api/cam/:id/status', (req, res) => {
  const cam = camConfig(req.params.id);
  if (!cam) return res.status(404).json({ ok: false, error: 'câmera desconhecida' });
  res.json({
    ok: true,
    id: cam.id,
    label: cam.label,
    recording: camIsRecording(cam.id),
    obs: obsStatus().connected,
  });
});

/** diagnóstico do filtro de gravação (Modo / pasta) */
app.get('/api/cam/:id/check', async (req, res) => {
  res.json(await camCheck(req.params.id));
});

app.post('/api/cam/:id/start', async (req, res) => {
  res.json(await camRecord(req.params.id, true));
});

app.post('/api/cam/:id/stop', async (req, res) => {
  const r = await camRecord(req.params.id, false);
  const cam = camConfig(req.params.id);
  if (r.ok && cam && r.path) {
    addTake(
      {
        path: r.path,
        label: cam.label,
        kind: 'cam',
        camId: cam.id,
        ...(cam.replayScene ? { playScene: cam.replayScene, playSource: cam.replaySource } : {}),
      },
      cam.source,
    );
  }
  res.json({ ...r, saved: !!r.path });
});

/* ───── config em tempo real (o painel monitor.pyw usa isto) ───── */

/** config atual: conexão do OBS + câmeras + cenas/estilos de replay */
app.get('/api/settings', (_req, res) => {
  const s = loadSettings();
  res.json({ ok: true, obs: s.obs, camFilter: s.camFilter, cams: s.cams, replay: s.replay });
});

/** salva URL/senha do OBS e reconecta na hora */
app.post('/api/settings/obs', async (req, res) => {
  const b = (req.body ?? {}) as { url?: string; password?: string };
  updateSettings({
    obs: {
      url: typeof b.url === 'string' && b.url.trim() ? b.url.trim() : loadSettings().obs.url,
      password: typeof b.password === 'string' ? b.password : loadSettings().obs.password,
    },
  });
  const r = await reconnectObs();
  res.json({ ok: true, connected: r.connected, error: r.error });
});

/** salva a lista de câmeras (aplica na hora, sem reiniciar) */
app.post('/api/settings/cams', (req, res) => {
  const b = (req.body ?? {}) as { cams?: unknown; camFilter?: string };
  const s = updateSettings({ cams: b.cams, camFilter: b.camFilter });
  res.json({ ok: true, cams: s.cams, camFilter: s.camFilter });
});

/** salva as cenas / estilos de replay (aplica na hora) */
app.post('/api/settings/replay', (req, res) => {
  const s = updateSettings({ replay: req.body ?? {} });
  res.json({ ok: true, replay: s.replay });
});

/** nomes das fontes do OBS — pro painel oferecer num menu em vez de digitar */
app.get('/api/obs/inputs', async (_req, res) => {
  res.json({ ok: true, inputs: await listObsInputs() });
});

/** nomes das cenas do OBS — pro painel escolher a cena de replay / ao vivo */
app.get('/api/obs/scenes', async (_req, res) => {
  res.json({ ok: true, scenes: await listObsScenes() });
});

/** cria o filtro "Gravar" (Source Record) em cada câmera cadastrada */
app.post('/api/settings/cams/setup', async (_req, res) => {
  res.json({ ok: true, results: await ensureCamFilters() });
});

/** tela de patrocínio (estilo Cazé): o jogo encolhe pra janela da arte e volta sozinho.
 *  Com artes configuradas usa a cena animada "[CA] Patrocínio"; sem artes, o jeito antigo. */
const patrocinio = registerPatrocinio(app, { liveScene: () => loadSettings().replay.liveScene, period: () => store.get().clock.period, get: () => store.get(), takesDe: (marca) => cineEd.takesDe(marca) });
app.post('/api/sponsor/frame', async (req, res) => {
  const on = (req.body as { on?: boolean })?.on !== false;
  if (patrocinio.ready()) return res.json(await patrocinio.set(on).catch((e) => ({ ok: false, error: String(e?.message ?? e) })));
  res.json(await sponsorFrame(on));
});

/* ─── upload de logo de time (base64) → grava em overlay/public/logos/uploads ─── */

const UPLOAD_DIR = path.resolve(process.cwd(), '../overlay/public/logos/uploads');
const SPONSORS_DIR = path.resolve(process.cwd(), '../overlay/public/sponsors');

/** Lê as logos de patrocinador da pasta do overlay + o manifest de tom (claro/escuro). */
function scanSponsors(): SponsorSlot[] {
  try {
    const meta: Record<string, { name?: string; tone?: 'light' | 'dark' }> = {};
    const manifestPath = path.join(SPONSORS_DIR, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      let raw = fs.readFileSync(manifestPath, 'utf8');
      if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
      for (const e of JSON.parse(raw) as Array<{ file: string; name?: string; tone?: 'light' | 'dark' }>) {
        meta[e.file] = { name: e.name, tone: e.tone };
      }
    }
    const prev = new Map(store.get().sponsorRotation.slots.map((s) => [s.url, s.enabled]));
    return fs
      .readdirSync(SPONSORS_DIR)
      .filter((f) => /\.(png|jpe?g|webp|avif)$/i.test(f) && f.toLowerCase() !== 'aperam.png')
      .sort((a, b) => a.localeCompare(b))
      .map((f) => {
        const url = `/sponsors/${f}`;
        return {
          url,
          name: meta[f]?.name ?? f.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '),
          tone: meta[f]?.tone ?? 'light',
          enabled: prev.get(url) ?? true,
        };
      });
  } catch {
    return [];
  }
}
const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};

app.post('/api/upload/logo', (req, res) => {
  try {
    const { target, dataUrl } = req.body ?? {};
    const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl ?? ''));
    if (!m || (target !== 'home' && target !== 'away' && target !== 'sponsor')) {
      return res.status(400).json({ ok: false, error: 'payload inválido (target/dataUrl)' });
    }
    const ext = EXT_BY_MIME[m[1]] ?? 'png';
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 10 * 1024 * 1024) {
      return res.status(413).json({ ok: false, error: 'imagem acima de 10MB' });
    }
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const file = `${target}-${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
    const url = `/logos/uploads/${file}`;

    const state =
      target === 'sponsor'
        ? store.patch({ centerSponsorUrl: url })
        : store.patch({ teams: { [target]: { logoUrl: url } } as any });
    broadcastState(state);
    res.json({ ok: true, url });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: String(err?.message ?? err) });
  }
});

app.post('/api/sheets/import', async (req, res) => {
  try {
    const parts = req.body?.parts;
    const { patch, summary, mock } = await importFromSheets(sheetsConfig, parts);
    const state = store.patch(patch);
    broadcastState(state);
    hub.broadcast({ type: 'sheets:result', ok: true, summary });
    res.json({ ok: true, mock, summary });
  } catch (err: any) {
    hub.broadcast({ type: 'sheets:result', ok: false, error: String(err?.message ?? err) });
    res.status(500).json({ ok: false, error: String(err?.message ?? err) });
  }
});

app.get('/api/sponsors', (_req, res) => {
  res.json({ ok: true, slots: scanSponsors() });
});

/** Recarrega a lista de patrocinadores a partir da pasta overlay/public/sponsors. */
app.post('/api/sponsors/reload', (_req, res) => {
  const slots = scanSponsors();
  broadcastState(store.patch({ sponsorRotation: { slots } as any }));
  rotations.sync();
  res.json({ ok: true, count: slots.length });
});

/** página do cinegrafista (2 botões, abre no navegador do celular): /cam?id=cine */
app.get('/cam', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/cam.html')));

/** doca de navegador do OBS: botão "gravar câmera" encaixado na janela do OBS */
app.get('/cam-dock', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/cam-dock.html')));

/* ───── REPLAY STUDIO: programa à parte pra navegar nos replays (pausa/zoom ao vivo no OBS) ─────
 *  /replay-studio  → a janela do operador (REPLAY-STUDIO.bat abre ela em modo app)
 *  /replay-out     → fonte navegador do OBS (cena REPLAY MANUAL) que espelha o Studio
 * O vídeo vem do disco do PC do servidor por /studio-media/:id (id = caminho em base64url).
 */

const VIDEO_EXT = /\.(mp4|mkv|mov|m4v|flv|ts|webm)$/i;
const studioId = (p: string) => Buffer.from(p, 'utf8').toString('base64url');
let studioDirCache: { at: number; dirs: string[] } = { at: 0, dirs: [] };

/** pastas liberadas: gravação do OBS + câmera + as pastas de qualquer take */
async function studioAllowedDirs(): Promise<string[]> {
  if (Date.now() - studioDirCache.at > 10_000) {
    studioDirCache = { at: Date.now(), dirs: await studioDirs() };
  }
  const dirs = new Set(studioDirCache.dirs);
  for (const t of replayState().takes) if (t.path) dirs.add(path.dirname(path.resolve(t.path)));
  dirs.add(HIGHLIGHTS_DIR); // melhores momentos (pasta antiga)
  try { dirs.add(lances.hlDir()); } catch { /* ainda ligando */ } // melhores momentos do jogo atual (pasta geral)
  // vídeos dos cinegrafistas e do drone (takes pro ar)
  try { const cin = dados('08 - Cinegrafistas'); for (const d of fs.readdirSync(cin, { withFileTypes: true })) if (d.isDirectory() && !d.name.startsWith('.')) dirs.add(path.join(cin, d.name)); } catch { /* sem pasta */ }
  // gravação completa de cada celular (pedaços de 5 min)
  for (const r of await recordingDirs()) dirs.add(r.dir);
  return [...dirs];
}

app.get('/replay-studio', (_req, res) =>
  res.sendFile(path.resolve(process.cwd(), 'public/replay-studio.html')),
);
app.get('/replay-mobile', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/replay-mobile.html')));
app.get('/replay-out', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/replay-out.html')));
/** versão da saída do replay (a página no OBS recarrega sozinha quando muda, fora do ar) */
app.get('/api/replay-out/version', (_req, res) => {
  let v = '';
  for (const f of ['replay-out.html', 'liveclip.js', 'offside.js', 'fieldgeo.js']) {
    try { v += Math.round(fs.statSync(path.resolve(process.cwd(), 'public', f)).mtimeMs).toString(36); } catch { /* */ }
  }
  res.json({ v });
});
app.get('/liveclip.js', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/liveclip.js')));
app.get('/offside.js', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/offside.js')));
app.get('/fieldgeo.js', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/fieldgeo.js')));

/** todos os vídeos das pastas de replay (takes da lista ganham rótulo/miniatura) */
app.get('/api/studio/clips', async (_req, res) => {
  const takes = replayState().takes;
  const byPath = new Map(takes.map((t) => [path.resolve(t.path).toLowerCase(), t]));
  const celDirs = new Map((await recordingDirs()).map((r) => [path.resolve(r.dir).toLowerCase(), r.label]));
  const seen = new Set<string>();
  const clips: Array<{
    id: string;
    name: string;
    label: string;
    kind: 'buffer' | 'cam' | 'file';
    createdAt: number;
    size: number;
    thumb?: string;
    growing: boolean;
    /** gravação do jogo inteiro (partes do backup, celulares, multiview) → aba JOGO INTEIRO */
    full: boolean;
    /** jogo inteiro contínuo: segundos gravados + nome curto do ângulo (pra trocar de câmera no mesmo instante) */
    seconds?: number;
    angle?: string;
  }> = [];
  for (const dir of await studioAllowedDirs()) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir).filter((f) => VIDEO_EXT.test(f));
    } catch {
      continue;
    }
    for (const f of names) {
      const full = path.join(dir, f);
      const key = full.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      let st: fs.Stats;
      try {
        st = fs.statSync(full);
      } catch {
        continue;
      }
      const tk = byPath.get(key);
      const partLabel = gravacao.labelOf(full);
      clips.push({
        full: !tk && (!!partLabel || celDirs.has(path.resolve(dir).toLowerCase())),
        id: studioId(full),
        name: f,
        label: tk?.label ?? partLabel ?? celDirs.get(path.resolve(dir).toLowerCase())?.(full, st.mtimeMs) ?? f.replace(VIDEO_EXT, ''),
        kind: tk ? tk.kind : celDirs.has(path.resolve(dir).toLowerCase()) ? 'cam' : /replay/i.test(f) ? 'buffer' : 'file',
        createdAt: tk?.createdAt ?? st.mtimeMs,
        size: st.size,
        thumb: tk?.thumb,
        // arquivo ainda sendo escrito (gravação longa / câmera com REC ligado)
        growing: !!tk?.recording || Date.now() - st.mtimeMs < 3000,
      });
    }
  }
  // câmera limpa / multiview: cada gravação = UM vídeo (pedaços juntados no servidor)
  for (const g of await cameras.studioGroups().catch(() => [])) {
    clips.push({ full: true, id: g.id, name: g.label, label: g.label, kind: 'cam', createdAt: g.createdAt, size: 0, growing: g.growing, seconds: g.seconds, angle: g.angle });
  }
  for (const g of await celcam.phoneGroups().catch(() => [])) {
    const n = g.growing ? Math.max(1, Math.floor(g.frags / 10) * 10) : g.frags;
    const [, cam, start] = g.key.split('~');
    clips.push({ full: true, id: `c~${cam}~${start}~${n}`, name: g.label, label: g.label, kind: 'cam', createdAt: g.startedAt, size: 0, growing: g.growing, seconds: g.seconds, angle: `📱 ${g.name}` });
  }
  clips.sort((a, b) => b.createdAt - a.createdAt);
  res.json({ ok: true, clips: clips.slice(0, 300) });
});

/** id do clipe → caminho no disco (só das pastas liberadas), ou null */
async function resolveStudioClip(id: string): Promise<string | null> {
  let p = '';
  try {
    p = path.resolve(Buffer.from(String(id), 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const dirs = (await studioAllowedDirs()).map((d) => d.toLowerCase());
  if (!VIDEO_EXT.test(p) || !dirs.includes(path.dirname(p).toLowerCase()) || !fs.existsSync(p)) return null;
  return p;
}

/** entrega o vídeo (com Range → dá pra pular pra qualquer ponto) — só das pastas liberadas */
app.get('/studio-media/:id', async (req, res) => {
  if (await cameras.serveStudio(String(req.params.id), req, res)) return;
  if (await celcam.serveStudio(String(req.params.id), req, res)) return;
  const p = await resolveStudioClip(String(req.params.id));
  if (!p) return res.status(404).end();
  res.sendFile(p, { dotfiles: 'allow', acceptRanges: true, cacheControl: false });
});

/* calibração do campo (impedimento 3D) — ver calib.ts */
registerCalibRoutes(app, resolveStudioClip);

app.get('/api/studio/info', async (req, res) => {
  const n = studioNames();
  res.json({
    ok: true,
    connected: obsStatus().connected,
    onAir: (await studioOnAir()) || (dividida.on() && dividida.fonte() === 'replay'),
    split: dividida.on() && dividida.fonte() === 'replay',
    scene: n.scene,
    source: n.source,
    outUrl: `http://127.0.0.1:${PORT}/replay-out`,
    studioUrl: `http://${req.headers.host ?? `127.0.0.1:${PORT}`}/replay-studio`,
  });
});

/** monta a cena REPLAY MANUAL + fonte navegador no OBS (uma vez só) */
app.post('/api/studio/setup', async (_req, res) => {
  res.json(await studioSetup(`http://127.0.0.1:${PORT}/replay-out`));
});

/** corta pro Studio. Body { selo?: boolean } — selo "REPLAY" + wipe do overlay (padrão: sim) */
/** corta pro Replay Studio (REPLAY MANUAL), com selo + wipe por padrão */
async function studioAirSelo(selo = true) {
  const r = await studioAir();
  if (r.ok && selo) {
    currentReplayKind = 'buffer';
    broadcastState(store.patch({ replay: { active: true, nowPlaying: null } } as any));
    hub.broadcast({ type: 'cue', cue: { name: 'replay:enter' }, id: `c${++cueSeq}`, ts: Date.now() });
  } else if (r.ok) {
    currentReplayKind = 'cam'; // sem selo → volta sem wipe também
  }
  return r;
}
app.post('/api/studio/air', async (req, res) => {
  res.json(await studioAirSelo(req.body?.selo !== false));
});

/** último estado do Studio — a saída que (re)conecta já entra no quadro certo */
let lastStudio: StudioState | null = null;

const server = http.createServer(app);

/* ─────────────────────────── WebSocket ─────────────────────────── */

const wss = new WebSocketServer({ server, path: '/ws' });

function broadcastState(state: OverlayState): void {
  hub.broadcast({ type: 'state:snapshot', state });
}

function broadcastClients(): void {
  const c = hub.counts();
  hub.broadcast({ type: 'clients', overlay: c.overlay, control: c.control });
}

/* replay em sequência: o OBS avisa quando um take acaba (ver obs.ts) */
obsEvents.on('seam', (takeId?: string) => {
  // troca de take dentro do mesmo replay — só o wipe cobrindo o corte
  if (takeId) broadcastState(store.patch({ replay: { nowPlaying: takeId } } as any));
  hub.broadcast({ type: 'cue', cue: { name: 'replay:seam' }, id: `c${++cueSeq}`, ts: Date.now() });
});
obsEvents.on('live', () => {
  // o replay terminou sozinho -> desliga o selo de canto
  broadcastState(store.patch({ replay: { active: false, nowPlaying: null } } as any));
  // sem wipe na volta quando era só clipe de câmera (cinegrafista) — só no replay do programa
  if (currentReplayKind !== 'cam' && Date.now() - lastExitAt > 1500) {
    lastExitAt = Date.now();
    hub.broadcast({ type: 'cue', cue: { name: 'replay:exit' }, id: `c${++cueSeq}`, ts: Date.now() });
  }
  currentReplayKind = null;
});

/** Cues que também alteram a visibilidade persistente no estado. */
function visibilityPatchFor(cue: Cue): OverlayState | null {
  switch (cue.name) {
    // placar e relógio formam uma unidade — mostrar/esconder juntos
    case 'scoreboard:show': return store.patch({ visibility: { scoreboard: true, clock: true } });
    case 'scoreboard:hide': return store.patch({ visibility: { scoreboard: false, clock: false } });
    case 'clock:show': return store.patch({ visibility: { clock: true } });
    case 'clock:hide': return store.patch({ visibility: { clock: false } });
    case 'center:score': return store.patch({ visibility: { centerMode: 'score' }, activeSponsor: null });
    case 'center:sponsor': return store.patch({ visibility: { centerMode: 'sponsor' }, activeSponsor: null });
    case 'lineup:show': return store.patch({ visibility: { lineup: cue.team } });
    case 'lineup:hide': return store.patch({ visibility: { lineup: null } });
    case 'lowerThird:show':
      return store.patch({
        visibility: { lowerThird: true },
        lowerThird: { title: cue.title, subtitle: cue.subtitle },
      });
    case 'lowerThird:hide': return store.patch({ visibility: { lowerThird: false } });
    case 'replay:enter': return store.patch({ replay: { active: true } } as any);
    case 'replay:exit': return store.patch({ replay: { active: false } } as any);
    default: return null;
  }
}

/** dispara um cue (painel, momentos do jogo, ouvinte do narrador) */
/** registro do jogo (criado mais abaixo; as deixas antes disso não contam) */
let registro: ReturnType<typeof registerRegistro> | null = null;
/* TELA OCUPADA: o autor do gol (e o mascote sorteado) só entram com a tela livre — sem replay, sem outra
   cena, sem card por cima do jogo (patrocinador, tabela, substituição, período…), sem mascote no ar */
const CUE_SEG: Record<string, number> = { period: 15, sub: 7.5, card: 6, scorer: 8.5, bench: 10.5, 'hl:enter': 3, table: 10.5, bracket: 12.5, otherGoal: 9.5, goal: 6, 'sponsor:flash': 8 };
let ocupadaAte = 0;
let acrescimosVistos = 0;
async function telaOcupada(): Promise<string | null> {
  const s = store.get() as OverlayState & { mascote?: { at: number; dur: number } | null };
  if (s.replay?.active) return 'replay no ar';
  const live = loadSettings().replay.liveScene;
  const prog = await currentProgramScene().catch(() => '');
  if (!prog) return 'OBS sem resposta';
  if (live && prog !== live) return `outra tela no ar (${prog})`;
  // faixa de patrocinador dos acréscimos (entra quando os acréscimos aumentam)
  const acr = s.clock?.stoppageMin ?? 0;
  if (acr > acrescimosVistos) ocupadaAte = Math.max(ocupadaAte, Date.now() + 6000);
  acrescimosVistos = acr;
  if (Date.now() < ocupadaAte) return 'animação na tela';
  if (s.activeSponsor) return 'logo de patrocinador no placar';
  if (s.visibility?.lineup) return 'escalação na tela';
  if (s.visibility?.lowerThird) return 'tarja de nome na tela';
  if ((s as any).tarja?.on) return 'tarja na tela';
  if (s.penalties?.active) return 'disputa de pênaltis';
  if (s.craque?.on) return 'craque do jogo na tela';
  if (s.mascote && Date.now() - s.mascote.at < s.mascote.dur * 1000 + 500) return 'mascote na tela';
  if (s.bate?.on) return 'bate-papo no ar';
  if (s.split?.on) return 'tela dividida no ar';
  return null;
}

function fireCue(cue: Cue): void {
  registro?.onCue(cue);
  const seg = CUE_SEG[cue.name];
  if (seg) ocupadaAte = Math.max(ocupadaAte, Date.now() + seg * 1000);
  if (cue.name === 'sponsor:flash') return rotations.showRandomSponsor(true);
  if (cue.name === 'nameSwap:flash') return rotations.flashName();
  const changed = visibilityPatchFor(cue);
  if (changed) broadcastState(changed);
  if (cue.name === 'scoreboard:show' || cue.name === 'scoreboard:hide') rotations.sync();
  hub.broadcast({ type: 'cue', cue, id: `c${++cueSeq}`, ts: Date.now() });
}

/* MESA DE CORTE (ATEM) + CELULARES DA EQUIPE (página /movel: corte, luz de no ar, intercom) */
const HTTPS_PORT = Number(process.env.HTTPS_PORT ?? 4443);
const atem = registerAtem(app, (status) => hub.broadcast({ type: 'atem', status }));
/** replay, vinheta ou melhores momentos no ar: as câmeras da equipe esperam (não cortam por cima) */
async function airLock(): Promise<string | null> {
  if (store.get().replay?.active) return '⛔ REPLAY NO AR — sua câmera não entra agora. Espere voltar ao vivo e aperte de novo.';
  const prog = await currentProgramScene().catch(() => '');
  if (/replay|vinheta|melhores momentos/i.test(prog)) return '⛔ REPLAY NO AR — sua câmera não entra agora. Espere voltar ao vivo e aperte de novo.';
  return null;
}
const equipe = registerEquipe(app, {
  airLock,
  hub,
  port: PORT,
  httpsPort: HTTPS_PORT,
  atemProgram: (n) => atem.program(n),
  liveScene: () => loadSettings().replay.liveScene,
});
app.get('/movel', (_req, res) => { res.setHeader('cache-control', 'no-store'); res.sendFile(path.resolve(process.cwd(), 'public/movel.html')); });
/* app da equipe como ÍCONE na tela inicial do celular (Android/iPhone): abre direto em /movel, sem QR code */
app.get('/movel.webmanifest', (_req, res) => {
  res.setHeader('content-type', 'application/manifest+json');
  res.json({
    name: 'Copa Aranãs · Equipe', short_name: 'Copa Aranãs', description: 'Replay, placar, telas, música, escalação e intercom da transmissão.',
    start_url: '/movel', scope: '/', display: 'standalone', orientation: 'portrait',
    background_color: '#0c1512', theme_color: '#0c1512',
    icons: [
      { src: '/app-icon/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/app-icon/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  });
});
app.use('/app-icon', express.static(path.resolve(process.cwd(), '../control-panel/public')));
/* visual do app da equipe: ícones Lucide (ISC) e as fontes do placar (Anton) + Inter — tudo local, sem internet */
app.use('/ui/icons', express.static(path.resolve(process.cwd(), '../node_modules/lucide-static/icons'), { maxAge: '30d' }));
app.get('/ui/fonts/anton.woff2', (_req, res) => res.sendFile(path.resolve(process.cwd(), '../node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2'), { maxAge: '30d' }));
app.get('/ui/fonts/inter.woff2', (_req, res) => res.sendFile(path.resolve(process.cwd(), '../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'), { maxAge: '30d' }));
/**
 * ENTRADA DO QR: o celular cai aqui (http, sem aviso de segurança) e a página testa sozinha se ele
 * acha o PC pelo endereço fixo (copa-aranas.local). Achou → vai pra lá (o ícone criado de lá funciona
 * em qualquer Wi-Fi); não achou → usa o número do PC. A pessoa não escolhe nada.
 */
app.get('/entrar', (req, res) => {
  const para = req.query.para === 'cel' ? 'cel' : 'movel';
  const extra = para === 'movel' ? '?instalar=1' : '';
  res.setHeader('cache-control', 'no-store');
  res.type('html').send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Copa Aranãs</title><style>body{margin:0;height:100vh;display:grid;place-items:center;background:#0c1512;color:#e8f5ec;font:600 17px system-ui,sans-serif;text-align:center}
.s{width:46px;height:46px;border:5px solid #23352b;border-top-color:#33e02a;border-radius:50%;animation:r 1s linear infinite;margin:0 auto 16px}@keyframes r{to{transform:rotate(360deg)}}small{color:#8fae9b}</style></head>
<body><div><div class="s"></div>Conectando no PC da transmissão…<br><small>só um instante</small></div><script>
(function(){
  var FIXO='${MDNS_NAME}', HP=${HTTPS_PORT}, P=${PORT}, path='/${para}${extra}', done=false;
  function go(host){ if(done) return; done=true; location.replace('https://'+host+':'+HP+path); }
  var img=new Image();
  img.onload=function(){ go(FIXO); };
  img.onerror=function(){ go(location.hostname); };
  img.src='http://'+FIXO+':'+P+'/app-icon/icon-192.png?t='+Date.now();
  setTimeout(function(){ go(location.hostname); }, 6000); // a 1ª busca pelo nome leva uns 1–3 s
})();
</script></body></html>`);
});
app.get('/intercom.js', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/intercom.js')));
/* câmera de celular sem app: /cel (celular) → cena "[CA] Cel — Nome" no OBS (/cel-view) */
const celcam = registerCelcam(app, {
  airLock,
  obsRecords: (cam) => !!cameras.status(`cel-${cam}`.toLowerCase().replace(/[^a-z0-9-]/g, ''))?.recording,
  hub,
  port: PORT,
  liveScene: () => loadSettings().replay.liveScene,
  addTake: (file, label, camId) => {
    addTake({ path: file, label, kind: 'cam', camId });
  },
});

/* CÂMERAS GRAVANDO O JOGO INTEIRO: a câmera LIMPA (sem placar — os replays saem dela) e o MULTIVIEW */
const cameras = registerCameras(app, {
  get: () => store.get(),
  liveScene: () => loadSettings().replay.liveScene,
  addTake: (file, label, camId) => {
    addTake({ path: file, label, kind: camId === 'limpa' ? 'buffer' : 'cam', camId });
  },
  hdmiMultiview: () => atem.hdmiMultiview(),
  phones: () => celcam.list(),
});
app.post('/api/multiview/hdmi', async (_req, res) => res.json(await atem.hdmiMultiview()));
/** pastas de gravação completa listadas soltas no Studio — nenhuma: câmeras e celulares viram UM vídeo cada (vídeo virtual) */
async function recordingDirs(): Promise<Array<{ dir: string; label: (file: string, mtimeMs: number) => string }>> {
  return [];
}

/* LANCES: marcados sozinhos → replay salvo sozinho, gol no ar automático, melhores momentos */
const lances = registerLances(app, {
  get: () => store.get(),
  saveBuffer: () => saveCleanReplay(40),
  addTake: (file, label) => {
    addTake({ path: file, label, kind: 'buffer' }, '@program');
  },
  clipId: (file) => studioId(file),
  studioShow: (st) => {
    lastStudio = st;
    hub.broadcast({ type: 'studio', s: st }, (c) => !!c.studio);
  },
  studioAir: () => studioAirSelo(true),
  live: () => goLive(),
  vinhetaFile,
  phoneClips: async (from, to, label) => {
    const [a, b] = await Promise.all([cameras.cutPhones(from, to, label), cameras.cutTake('multiview', from, to, `Multiview — ${label}`).catch(() => null)]);
    return a + (b ? 1 : 0);
  },
});
/* REPLAY PELO CELULAR (aba Replay do app da equipe): salva da câmera limpa e vai pro ar depois de X s */
registerReplayCelular(app, {
  record: (by) => recordReplay(by),
  air: (file) => lances.airTail(file),
  // REPLAY EM TELA DIVIDIDA: os últimos N s do replay (como no ar em tela cheia) do lado do jogo, depois volta
  airDividida: async (file) => {
    const tail = lances.tailSec();
    const tmp = path.join(os.tmpdir(), `copa-replay-dividida-${Date.now()}.mp4`);
    const ok = await new Promise<boolean>((res) => {
      const p = spawn('ffmpeg', ['-v', 'error', '-y', '-sseof', `-${tail}`, '-i', file, '-c', 'copy', '-movflags', '+faststart', tmp], { windowsHide: true });
      p.on('exit', (c) => res(c === 0)); p.on('error', () => res(false));
    });
    const r = await takeAr.tocar(ok ? tmp : file, tail, 'dividida', false, 'replayclip');
    setTimeout(() => { try { fs.rmSync(tmp, { force: true }); } catch { /* tocando ainda */ } }, (tail + 30) * 1000);
    return r;
  },
  // o replay é o CHEFE: entra por cima de qualquer tela (câmera do celular, tela dividida, patrocínio…)
  // e depois volta pro jogo. Só não entra em cima de outro replay.
  canAir: async () => (store.get().replay?.active ? 'já tinha um replay no ar' : null),
  tailSec: () => lances.tailSec(),
});

/* o PAINEL também pelo servidor principal (/painel/) — no https do celular abre sem bloqueio
   (a ⚙ da aba Escalação do app da equipe abre o editor de escalação daqui) */
app.use('/painel', express.static(path.resolve(process.cwd(), '../app-build/painel'), { index: 'index.html' }));

/* TELAS pelo celular (aba Placar): qual está no ar + voltar pra cena principal + câmera do apresentador */
const APRES_FILE = path.resolve(process.cwd(), 'apresentador.json');
let apresInput = 0;
try { apresInput = Number(JSON.parse(fs.readFileSync(APRES_FILE, 'utf8')).input) || 0; } catch { /* sem config */ }
app.get('/api/cena', async (_req, res) => {
  const program = await currentProgramScene().catch(() => '');
  const live = loadSettings().replay.liveScene;
  const atemNow = atem.status().program;
  const onMain = !!program && program === live;
  const on = program === INICIO ? 'inicio' : program === INTERVALO ? 'intervalo' : program === PATRO_SCENE ? 'patrocinio'
    : onMain && apresInput && atemNow === apresInput ? 'apresentador' : onMain ? 'principal' : program ? 'outra' : '';
  res.json({ ok: true, program, on, live, apresInput, atemProgram: atemNow, inputs: atem.status().inputs });
});
app.post('/api/cena/apresentador/cfg', (req, res) => {
  const n = Number(req.body?.input);
  if (!(n >= 1 && n <= 20)) return res.json({ ok: false, error: 'escolha a entrada da ATEM' });
  apresInput = n;
  try { fs.writeFileSync(APRES_FILE, JSON.stringify({ input: n })); } catch { /* */ }
  res.json({ ok: true, input: n });
});
/** CÂMERA DO APRESENTADOR: corta a ATEM pra ele e volta o OBS pra cena principal (de onde estiver: intervalo, replay, patrocínio…) */
app.post('/api/cena/apresentador', async (_req, res) => {
  if (!apresInput) return res.json({ ok: false, error: 'escolha antes qual entrada da ATEM é a câmera do apresentador (⚙ nas telas)' });
  const a = await atem.program(apresInput);
  if (!a.ok) return res.json(a);
  const program = await currentProgramScene().catch(() => '');
  const live = loadSettings().replay.liveScene;
  if (program === live) return res.json({ ok: true });
  if (store.get().replay?.active || /replay|vinheta|melhores momentos/i.test(program)) { await goLive(); return res.json({ ok: true }); }
  if (program === PATRO_SCENE) return res.json(await patrocinio.set(false).catch((e) => ({ ok: false, error: String(e?.message ?? e) })));
  res.json(await voltarDoIntervalo());
});
app.post('/api/cena/principal', async (_req, res) => {
  const program = await currentProgramScene().catch(() => '');
  if (dividida.on()) return res.json(await dividida.sair());
  // patrocínio no ar: sai com a animação dele (a arte cresce até o buraco cobrir a tela)
  if (program === PATRO_SCENE) return res.json(await patrocinio.set(false).catch((e) => ({ ok: false, error: String(e?.message ?? e) })));
  res.json(await voltarDoIntervalo());
});

/* MONITOR DE REDE: quanto cada função usa agora (transmissão, câmeras de celular, intercom) */
registerRede(app);

/* MÚSICA: hino e música da Copa vão pra live; músicas do jogo só nas caixas do PC */
/* PASTA GERAL DA COPA: todos os arquivos (vinhetas, músicas, artes…) numa pasta só — escolhida no painel */
registerDados(app);
/* COLEÇÃO DE CENAS DO OBS: escolhida no painel, salva; ao ligar abre o OBS nela */
registerObsColecao(app);
/* DRONE: recebe o RTMP do app do drone → cena no OBS + gravação (aba Drone do app da equipe) */
const drone = registerDrone(app, { airLock });
/* TELA DIVIDIDA: jogo + drone (ou câmera de celular), fundo animado, entra com movimento */
/* BATE-PAPO / ENTREVISTA: comentaristas (ATEM) + celular + Google Meet, 2 ou 3 juntos; Meet enquadrado no rosto */
registerBatePapo(app, {
  overlayBase: 'http://127.0.0.1:5173',
  liveScene: () => loadSettings().replay.liveScene,
  get: () => store.get(),
  patch: (p) => broadcastState(store.patch(p as any)),
  airLock,
  phones: () => celcam.list(),
});
/* MASCOTE: vídeos da pasta 13 - Mascote sem o verde, na mão (app) ou sorteados a cada X–Y min */
registerMascote(app, {
  get: () => store.get(),
  patch: (p) => broadcastState(store.patch(p as any)),
  liveScene: () => loadSettings().replay.liveScene,
  ocupada: () => telaOcupada(),
});
const dividida = registerDividida(app, {
  overlayBase: 'http://127.0.0.1:5173',
  liveScene: () => loadSettings().replay.liveScene,
  get: () => store.get(),
  patch: (p) => broadcastState(store.patch(p as any)),
  airLock,
  fonte: async (f) => {
    // COMENTÁRIOS DO YOUTUBE do lado do jogo: a NOSSA página (overlay ?view=chat — cada comentário entra
    // animado). Antes era a página do chat do YouTube dentro do OBS, que travava no meio do jogo.
    if (f === 'chat') {
      if (!youtube.videoIdAtual()) return { error: 'salve o link da transmissão do YouTube deste jogo (painel → YouTube)' };
      const CHAT = '[CA] Comentários do YouTube';
      const settings = { url: 'http://127.0.0.1:5173/?view=chat', width: 890, height: 501, fps: 30, reroute_audio: false, shutdown: false, css: 'body{background:transparent;margin:0;overflow:hidden}' };
      try {
        const obs = await obsRaw();
        const ins = ((await obs.call('GetInputList')) as any).inputs.map((i: any) => i.inputName) as string[];
        // na cena de APOIO: a tela dividida tira e põe as imagens — sem isso o OBS apagava a fonte
        if (!ins.includes(CHAT)) await guardarFonte(CHAT, { inputKind: 'browser_source', inputSettings: settings });
        else { await obs.call('SetInputSettings', { inputName: CHAT, inputSettings: settings as any, overlay: true }); await guardarFonte(CHAT); }
      } catch (e) { return { error: `não consegui abrir os comentários no OBS: ${(e as Error).message}` }; }
      return { source: CHAT, label: 'COMENTÁRIOS' };
    }
    // VÍDEO DO YOUTUBE (o link colado no app) do lado do jogo
    if (f === 'youtube') {
      const v = linkYoutube(ytela.link());
      if (!v) return { error: 'cole o link do vídeo do YouTube primeiro (aba Telas)' };
      try { await fonteYoutube(v, 'guardar', guardarFonte); } catch (e) { return { error: `não consegui abrir o vídeo no OBS: ${(e as Error).message}` }; }
      return { source: YT_FONTE, label: 'YOUTUBE' };
    }
    // MELHORES MOMENTOS de um lado (o vídeo pronto: o do jogo, senão o do 1º tempo) e o jogo do outro
    if (f === 'melhores') {
      const hl = lances.hlFile('jogo') ?? lances.hlFile('1T') ?? lances.hlLatest()?.file;
      if (!hl || !fs.existsSync(hl)) return { error: 'os melhores momentos ainda não foram gerados (aba Replay → Melhores momentos)' };
      const HL = '[CA] Melhores momentos · dividida';
      const settings = { local_file: hl, is_local_file: true, looping: false, restart_on_activate: true, close_when_inactive: true, hw_decode: true };
      try {
        const obs = await obsRaw();
        const ins = ((await obs.call('GetInputList')) as any).inputs.map((i: any) => i.inputName) as string[];
        if (!ins.includes(HL)) await guardarFonte(HL, { inputKind: 'ffmpeg_source', inputSettings: settings });
        else { await obs.call('SetInputSettings', { inputName: HL, inputSettings: settings as any, overlay: true }); await guardarFonte(HL); }
      } catch (e) { return { error: `não consegui abrir os melhores momentos no OBS: ${(e as Error).message}` }; }
      return { source: HL, label: 'MELHORES MOMENTOS' };
    }
    // take do cinegrafista (vídeo gravado) entrando como imagem de câmera
    if (f === 'take') return { source: TAKE_SOURCE, label: 'TAKE' };
    // o replay (os últimos segundos) do lado do jogo
    if (f === 'replayclip') return { source: TAKE_SOURCE, label: 'REPLAY' };
    if (f === 'replay') {
      // a saída do Replay Studio (o que está sendo navegado: posição, pausa, velocidade, zoom)
      const src = studioNames().source;
      const ins = await obsRaw().then((o) => o.call('GetInputList')).then((r: any) => (r.inputs as Array<{ inputName: string }>).map((i) => i.inputName)).catch(() => [] as string[]);
      if (!ins.includes(src)) return { error: 'a saída do replay ainda não existe no OBS — rode o MONTAR TUDO no painel' };
      return { source: src, label: 'REPLAY' };
    }
    if (f === 'drone') {
      const h = await drone.health();
      if (h.level === 'sem') return { error: `não dá pra pôr o drone: ${h.why}` };
      return { source: DRONE_SOURCE, label: 'IMAGEM DO DRONE' };
    }
    const id = f.startsWith('cel:') ? f.slice(4) : '';
    const c = celcam.list().find((x) => x.id === id);
    if (!c) return { error: 'câmera de celular não encontrada' };
    if (!c.online) return { error: `a câmera de ${c.name} não está conectada` };
    return { source: c.source, label: c.name.toUpperCase() };
  },
});
void dividida;
/* TAKE DO CINEGRAFISTA NO AR como imagem de câmera (tela cheia ou dividida), não como replay */
const takeAr = registerTakeAr({ airLock, dividida });
/* EDITOR DO CINEGRAFISTA: vídeos gravados no celular (com pausa) → galeria + edição na batida da trilha */
const cineEd = registerEditorCine(app, {
  air: (file, dur) => lances.airTake(file, dur),
  canAir: async () => (store.get().replay?.active ? 'já tem um replay no ar' : null),
  cut: (camId, from, to, label) => cameras.cutRaw(camId, from, to, label),
  tocar: (file, dur, modo, loop) => takeAr.tocar(file, dur, modo, loop),
  sair: () => takeAr.sair(),
  marcas: () => patrocinio.marcas(),
  gravandoCam: (camId) => cameras.recording(camId),
});
/* SPOTIFY nas músicas do jogo (app do Spotify no PC; conecta uma vez pelo painel) */
const spotify = registerSpotify(app, PORT);
const musica = registerMusica(app, {
  spotify,
  scenes: async () => {
    const all = await listObsScenes().catch(() => [] as string[]);
    const live = loadSettings().replay.liveScene;
    return all.filter((n) => n === live || n === INICIO || n === INTERVALO || /replay|melhores momentos/i.test(n));
  },
});

/* EFEITOS SONOROS (aba Efeitos do app): tocam no ar pela fonte "[CA] Efeito sonoro" nas cenas da transmissão
   (não nas cenas de gravação das câmeras nem na de apoio) */
registerEfeitos(app, {
  scenes: async () => (await listObsScenes().catch(() => [] as string[])).filter((n) => !/gravação|Fontes guardadas|Câmera limpa|· animação/i.test(n)),
});

/* ESPAÇO EM DISCO da pasta de gravação: avisa < 25 GB; < 3 GB para as gravações extras (a live segue) */
const disco = registerDisco(app, {
  recordDir: () => getRecordDir(),
  onCritical: async () => {
    await cameras.stopAll();
    await fetch(`http://127.0.0.1:${PORT}/api/gravacao/stop`, { method: 'POST' }).catch(() => {});
  },
});

/* TABELA AO VIVO (alguém passou alguém → animação) + GOL EM OUTRO JOGO do dia */
registerTabela(app, {
  get: () => store.get(),
  cue: (cue) => hub.broadcast({ type: 'cue', cue, id: `c${++cueSeq}`, ts: Date.now() }),
});

/** gatilhos dos momentos do jogo → lances (heardAt = quando o narrador falou, se veio dele) */
function onMatchEvent(ev: import('@aranas/shared').MatchEvent, heardAt?: number) {
  const st = store.get();
  if (ev.kind === 'goal') {
    const who = ev.player ? ` — ${ev.number ? ev.number + ' ' : ''}${ev.player}` : '';
    // o gol aconteceu um pouco ANTES de alguém confirmar: narrador ~3 s, botão ~8 s
    lances.goal(`⚽ Gol do ${st.teams[ev.team].name}${who}`, heardAt ? heardAt - 3000 : Date.now() - 8000);
    // registro pra tela de intervalo / fim (nome + minuto)
    const minute = st.clock.period === 'PRE' ? '' : `${Math.floor(displayMs(st.clock, heardAt ?? Date.now()) / 60000) + 1}'`;
    broadcastState(store.patch({ goalsLog: [...(st.goalsLog ?? []), { team: ev.team, player: ev.player, number: ev.number, minute, period: st.clock.period }] } as any));
    artilheiro.goal(ev.team, ev.player, ev.number, heardAt ?? Date.now());
  } else if (ev.kind === 'goal_cancel') {
    lances.annul(st.teams[ev.team].name);
    const log = [...(st.goalsLog ?? [])];
    const k = log.map((g) => g.team).lastIndexOf(ev.team);
    if (k >= 0) { log.splice(k, 1); broadcastState(store.patch({ goalsLog: log } as any)); }
    artilheiro.cancel(ev.team);
  } else if (ev.kind === 'card') {
    lances.mark('card', `${ev.card === 'red' ? '🟥' : '🟨'} ${ev.player ?? ''} (${st.teams[ev.team].name})`, (heardAt ?? Date.now()) - 4000);
  } else if (ev.kind === 'halftime') lances.buildFor('1T');
  else if (ev.kind === 'fulltime') lances.buildFor('jogo');
}

/* gravação do jogo inteiro (backup) em partes — aparecem no Replay Studio */
const gravacao = registerGravacao(app, { get: () => store.get() });
/* VIRAIS: lance que pode viralizar → recorte do programa (agora ou os últimos 20 s…3 min), deitado e em pé */
registerVirais(app, { gravacao, get: () => store.get() });
/* PRÉVIA: foto pequena do que está no ar, pra aba Prévia do app (uma foto pra todos) */
registerPrevia(app);
/* VÍDEO DO YOUTUBE no ar (tela cheia com som, ou do lado do jogo na tela dividida) */
const ytela = registerYoutubeTela(app, { liveScene: () => loadSettings().replay.liveScene, airLock });
app.post('/api/ytela/link', (req, res) => res.json(ytela.set(String(req.body?.link ?? '')) ? { ok: true } : { ok: false, error: 'link do YouTube inválido' }));
/* LOCUÇÃO DO PATROCINADOR: grava o trecho do programa (tela do patrocinador + voz) com o nome da empresa */
registerLocucao(app, {
  gravacao,
  patrocinador: () => patrocinio.atual(),
  jogoRolando: () => { const c = store.get().clock; return c.running && ['1H', '2H', 'ET1', 'ET2'].includes(c.period); },
});

/* telas de pausa: intervalo e "começaremos em instantes" (propagandas + mic mutado sozinho) */
/* MELHORES MOMENTOS no ar: cena própria, vinheta na entrada e na saída, selo de canto */
const melhores = registerMelhores(app, {
  file: (w) => lances.hlFile(w),
  latest: () => lances.hlLatest(),
  cue: (name) => hub.broadcast({ type: 'cue', cue: { name }, id: `c${++cueSeq}`, ts: Date.now() }),
  badge: (on, label) => {
    if (on) return broadcastState(store.patch({ replay: { active: true, label } } as any));
    // desliga com o mesmo texto (o selo anima a saída) e só depois volta pra "REPLAY"
    broadcastState(store.patch({ replay: { active: false, nowPlaying: null } } as any));
    setTimeout(() => {
      if (!store.get().replay?.active) broadcastState(store.patch({ replay: { label: 'REPLAY' } } as any));
    }, 1200);
  },
  liveScene: () => loadSettings().replay.liveScene,
});
/* VINHETA SHOW DO INTERVALO na ida e na volta da tela de intervalo (card de patrocinador sorteado) */
const vinhetaInt = registerVinhetaIntervalo(app, { liveScene: () => loadSettings().replay.liveScene });
/** volta pra cena principal: saindo do INTERVALO, passa pela vinheta */
async function voltarDoIntervalo(): Promise<{ ok: boolean; error?: string }> {
  const program = await currentProgramScene().catch(() => '');
  const live = loadSettings().replay.liveScene;
  if (program === INTERVALO && live) {
    try { await vinhetaInt.para(live); return { ok: true }; } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  }
  return obsBackLive();
}
const telas = registerTelas(app, { overlayBase: 'http://127.0.0.1:5173', liveScene: () => loadSettings().replay.liveScene, vinheta: (to) => vinhetaInt.para(to), voltar: voltarDoIntervalo });

/* reservas no rodapé: 1 min depois do início (vigia o relógio — vale botão ou voz) */
registerBanco(app, {
  get: () => store.get(),
  cue: fireCue,
  program: () => currentProgramScene(),
  replayActive: () => !!(store.get() as any).replay?.active,
});

/* disputa de pênaltis: placar próprio embaixo da tela */
const penalties = registerPenalties(app, {
  get: () => store.get(),
  patch: (p) => broadcastState(store.patch(p as any)),
  clock: (op) => broadcastState(store.clock(op)),
});

/* MARCA D'ÁGUA: logo no canto superior direito durante o jogo */
registerMarca(app, { get: () => store.get(), patch: (p) => broadcastState(store.patch(p as any)) });
/* CRAQUE DO JOGO: votação no canto da tela + revelação (aba Craque do app da equipe) */
const craque = registerCraque(app, { get: () => store.get(), patch: (p) => broadcastState(store.patch(p as any)) });

/* autor do gol: animação com o nome (e a foto, se for do cadastro) uns minutos depois do gol */
const artilheiro = registerArtilheiro(app, {
  get: () => store.get(),
  cue: fireCue,
  replayActive: () => !!(store.get() as any).replay?.active,
  ocupada: telaOcupada,
  // corrigiu o nome no "Autor do gol" → corrige também no registro dos gols
  rename: (team, minute, player, number) => {
    const log = [...(store.get().goalsLog ?? [])];
    // o minuto do artilheiro vem com o tempo ("6' 2ºT"): casa minuto + tempo, senão (registro antigo) só o minuto
    const [min, tempo = ''] = minute.split(' ');
    const tempoDe = (p?: string) => (p ? PERIOD_SHORT[p as keyof typeof PERIOD_SHORT] ?? '' : '');
    let k = log.map((g) => `${g.team}|${g.minute}|${tempoDe(g.period)}`).lastIndexOf(`${team}|${min}|${tempo}`);
    if (k < 0) k = log.map((g) => `${g.team}|${g.minute}`).lastIndexOf(`${team}|${min}`);
    if (k >= 0) { log[k] = { ...log[k], player: player || undefined, number }; broadcastState(store.patch({ goalsLog: log } as any)); }
  },
});

/* ⚙ CRONÔMETRO pelo app: acertar o tempo que aparece no placar (ex. 23:10), ±1 min/±10 s, pausar/continuar */
app.get('/api/relogio', (_req, res) => { const c = store.get().clock; res.json({ ok: true, ms: displayMs(c), running: c.running, period: c.period }); });
app.post('/api/relogio', (req, res) => {
  const b = req.body ?? {};
  const c = store.get().clock;
  const aplica = (op: Parameters<typeof store.clock>[0]) => { const ns = store.clock(op); broadcastState(ns); return ns.clock; };
  if (b.acao === 'start') return res.json({ ok: true, clock: aplica({ action: 'start' }) });
  if (b.acao === 'pause') return res.json({ ok: true, clock: aplica({ action: 'pause' }) });
  if (b.acao === 'set' || b.acao === 'somar') {
    if (c.period === 'PRE' || c.period === 'HT' || c.period === 'FT') return res.json({ ok: false, error: 'o jogo não está em andamento (comece o tempo primeiro)' });
    const alvo = b.acao === 'set' ? Number(b.ms) : displayMs(c) + Number(b.ms);
    if (!Number.isFinite(alvo) || alvo < 0) return res.json({ ok: false, error: 'tempo inválido' });
    // o que aparece = início da fase (0 no 1º tempo, 45' no 2º…) + o que passou na fase
    const fase = Math.max(0, alvo - (PERIOD_DISPLAY_OFFSET_MS[c.period] ?? 0));
    return res.json({ ok: true, clock: aplica({ action: 'set', ms: fase }) });
  }
  res.json({ ok: false, error: 'ação inválida' });
});

/* momentos do jogo (início/intervalo/fim/gol/cartão/substituição) + ouvinte do narrador */
const narrador = registerNarrador(app, {
  extraVocab: () => patrocinio.brands(),
  port: PORT,
  get: () => store.get(),
  cue: fireCue,
  score: (team, delta) => broadcastState(store.score(team, { delta })),
  clock: (op) => broadcastState(store.clock(op)),
  penKick: (team, scored) => penalties.kick(team, scored),
  lineup: (side) => {
    const stored = (store.get() as any).lineupStore?.[side];
    if (!stored) return { ok: false, error: `sem escalação salva do ${store.get().teams[side].name} (aba Escalação)` };
    const total = 1 + (stored.starters?.length ?? 0);
    broadcastState(store.patch({ lineupBoard: { ...stored, step: total, visible: true } } as any));
    return { ok: true };
  },
  broadcast: (m) => hub.broadcast(m),
  onEvent: onMatchEvent,
  // frases de lance ("na trave", "que chance"…) viram lance marcado (sem sugestão)
  onHeard: (text, handled) => {
    const chance = isChance(text);
    if (chance) lances.mark('chance', `🎙 “${text.slice(0, 60)}”`, Date.now() - 3000);
    const pause = patrocinio.heard(text);
    // o que as regras grátis não entenderam (e tem cara de acontecimento) vai pro Claude, se ligado
    narradorIA.heard(text, handled || pause || chance);
  },
});
/* Claude tira as dúvidas do narrador (opcional, usa a conta do Claude Code deste PC) */
const narradorIA = registerNarradorIA(app, {
  get: () => store.get(),
  suggest: (ev, text) => narrador.suggest(ev, text),
  pause: (text) => patrocinio.pauseFrom(text),
  resume: (text) => patrocinio.resumeFrom(text),
});

/* calendário do campeonato (iFut): "jogo de hoje" com um toque */
const resetGame = () => {
  store.score('home', { value: 0 });
  store.score('away', { value: 0 });
  store.patch({ goalsLog: [] } as any);
  penalties.reset();
  craque.reset();
  broadcastState(store.clock({ action: 'period', period: 'PRE' }));
};
/** "voltar ao pré-jogo": placar 0×0, sem gols registrados, sem pênaltis, relógio parado */
app.post('/api/match/reset', (_req, res) => {
  resetGame();
  broadcastState(store.get());
  res.json({ ok: true });
});
/* TRANSMISSÃO NO YOUTUBE: link + chave de cada jogo salvos antes; escolheu o jogo → OBS manda o sinal e abre o Studio */
const youtube = registerYoutube(app, { currentMatchId: () => store.get().match?.ifutId ?? null });
/* COMENTÁRIOS DO YOUTUBE: lidos pelo servidor e desenhados pelo overlay (canto da tela ou tela dividida) */
registerYtChat(app, { videoId: () => youtube.videoIdAtual(), get: () => store.get(), patch: (p) => broadcastState(store.patch(p as any)) });
/* TARJAS salvas (nome de quem aparece, @instagram, texto) — aba Overlays do app */
registerTarjas(app, { get: () => store.get(), patch: (p) => broadcastState(store.patch(p as any)) });
/* atualizar o programa pelo painel (baixa do GitHub e religa) */
registerAtualizar(app);
/* REGISTRO DE CADA JOGO (escalação, gols, substituições, cartões, craque) — o iFut só guarda o placar */
registro = registerRegistro(app, { get: () => store.get() });

/* AUTOCURA DAS PÁGINAS DO OBS: se o OBS abriu enquanto o servidor estava fora (reinício), as fontes de
   navegador dele (replay, câmeras, telas, placar) ficam PRETAS pra sempre — uma página que não abriu não
   tenta de novo. A cada conexão com o OBS: 15 s depois, recarrega as que NÃO estão no ar (seguro) e o
   placar no ar só se ele não conectou (morto). */
onObsConectado(() => {
  setTimeout(async () => {
    try {
      const obs = await obsRaw();
      const prog = await currentProgramScene();
      const noAr = prog ? (((await obs.call('GetSceneItemList', { sceneName: prog })) as any).sceneItems as Array<{ sourceName: string }>).map((i) => i.sourceName) : [];
      const placarVivo = hub.list().some((c: any) => c.role === 'overlay');
      const inp = ((await obs.call('GetInputList', { inputKind: 'browser_source' })) as any).inputs as Array<{ inputName: string }>;
      const feitas: string[] = [];
      for (const i of inp) {
        const st = (await obs.call('GetInputSettings', { inputName: i.inputName })) as { inputSettings: { url?: string } };
        const url = String(st.inputSettings?.url ?? '');
        if (!/(127\.0\.0\.1|localhost):(4000|4443|5173)\b/.test(url)) continue;
        if (noAr.includes(i.inputName) && (!/:5173\b/.test(url) || placarVivo)) continue; // no ar e vivo: não pisca
        await obs.call('PressInputPropertiesButton', { inputName: i.inputName, propertyName: 'refreshnocache' }).catch(() => {});
        feitas.push(i.inputName);
      }
      if (feitas.length) console.log('[obs] páginas recarregadas (autocura):', feitas.join(', '));
    } catch { /* OBS fechou de novo */ }
  }, 15_000);
});

registerIfut(app, { get: () => store.get(), patch: (p) => broadcastState(store.patch(p)), resetGame,
  onNewMatch: (m) => {
    lances.reset();
    youtube.onMatch(m.id);
    return folderForMatch(m); // "uma pasta por jogo"
  },
});

/* preparar o jogo (lista verde/vermelha + consertos) */
registerPreflight(app, {
  port: PORT,
  get: () => store.get(),
  counts: () => hub.counts(),
  resetGame,
  extraSetup: async (apply) => [...(await patrocinio.setup(apply)), ...(await telas.setup(apply)), ...(await melhores.setup(apply)), ...(await replayAudio(apply, loadSettings().replay.liveScene)), ...(await musica.setup(apply)),
    // novidades: drone, tela dividida, vinheta do intervalo (também se criam sozinhas no 1º uso)
    ...(await drone.setup(apply)), ...(await dividida.setup(apply)), ...(await vinhetaInt.setup(apply, INTERVALO))],
  // câmera limpa = o OBS grava a cena "[CA] Câmera limpa · gravação" (plugin Source Record) — sem Câmera Virtual
  cleanCam: () => {
    const s = cameras.status('limpa');
    return s?.recording
      ? { ok: true, detail: 'o OBS grava a cena "[CA] Câmera limpa · gravação" (só a câmera, sem placar) — os replays saem dela' }
      : { ok: true, detail: s?.lastError || 'começa sozinha com o OBS aberto na coleção da Copa (precisa do plugin Source Record)' };
  },
  cleanCamFix: () => vcamFix(loadSettings().replay.liveScene),
  disk: () => disco.info(),
});

function onWsConnection(socket: import('ws').WebSocket) {
  const client = hub.add(socket);
  // batimento: o navegador responde o ping sozinho (mesmo com o celular em outro app); quem não
  // responde 2 vezes seguidas caiu sem avisar → fecha, e o celular reconecta sozinho
  let alive = true;
  socket.on('pong', () => { alive = true; });
  const beat = setInterval(() => {
    if (!alive) { clearInterval(beat); try { socket.terminate(); } catch { /* */ } return; }
    alive = false;
    try { socket.ping(); } catch { /* */ }
  }, 20_000);
  socket.on('close', () => clearInterval(beat));

  socket.on('message', async (raw) => {
    let msg: unknown;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      hub.send(client, { type: 'error', message: 'JSON inválido' });
      return;
    }
    if (!isInbound(msg)) {
      hub.send(client, { type: 'error', message: 'mensagem sem "type"' });
      return;
    }
    const m = msg as InboundMessage;

    switch (m.type) {
      case 'hello': {
        client.role = m.role;
        client.label = m.label;
        hub.send(client, { type: 'state:snapshot', state: store.get() });
        broadcastClients();
        break;
      }
      case 'state:request': {
        hub.send(client, { type: 'state:snapshot', state: store.get() });
        break;
      }
      case 'state:patch': {
        broadcastState(store.patch(m.patch));
        if (m.patch.sponsorRotation || m.patch.nameSwap || m.patch.visibility?.scoreboard !== undefined) {
          rotations.sync();
        }
        break;
      }
      case 'score': {
        broadcastState(store.score(m.team, { delta: m.delta, value: m.value }));
        // +1 no botão = gol já marcado à mão (o "gol" do narrador pra esse time não soma de novo)
        if ((m.delta ?? 0) > 0) narrador.manual({ kind: 'goal', team: m.team });
        else if ((m.delta ?? 0) < 0) narrador.manual({ kind: 'goal_cancel', team: m.team });
        break;
      }
      case 'clock': {
        broadcastState(store.clock(m.op));
        break;
      }
      case 'cue': {
        fireCue(m.cue);
        break;
      }
      case 'studio:sub': {
        client.studio = true;
        if (lastStudio) hub.send(client, { type: 'studio', s: lastStudio });
        break;
      }
      case 'ic:join':
      case 'ic:leave':
      case 'ic:signal':
      case 'ic:talk': {
        equipe.onIc(client, m);
        break;
      }
      case 'cel:pub':
      case 'cel:sub':
      case 'cel:signal': {
        celcam.onCel(client, m);
        break;
      }
      case 'studio': {
        lastStudio = m.s;
        // repassa pra saída do OBS (e outros Studios abertos), menos pra quem mandou
        hub.broadcast({ type: 'studio', s: m.s }, (c) => !!c.studio && c !== client);
        break;
      }
      case 'sheets:import': {
        try {
          const { patch, summary } = await importFromSheets(sheetsConfig, m.parts);
          broadcastState(store.patch(patch));
          hub.broadcast({ type: 'sheets:result', ok: true, summary });
        } catch (err: any) {
          hub.broadcast({ type: 'sheets:result', ok: false, error: String(err?.message ?? err) });
        }
        break;
      }
    }
  });

  socket.on('close', () => {
    equipe.onClose(client);
    hub.remove(client);
    broadcastClients();
  });
  socket.on('error', () => {});
}
wss.on('connection', onWsConnection);

// semeia a lista de patrocinadores a partir da pasta do overlay
if (store.get().sponsorRotation.slots.length === 0) {
  const slots = scanSponsors();
  if (slots.length > 0) store.patch({ sponsorRotation: { slots } as any });
  console.log(`[server] ${slots.length} logos de patrocinador carregadas de overlay/public/sponsors`);
}
rotations.sync();

// modo produção (ícone "Copa Aranãs"): este processo também entrega overlay e painel
if (process.env.SERVE_APP === '1') serveApps();

/* ── NÃO CAI NO MEIO DO JOGO: um erro inesperado em qualquer parte (OBS mandando algo estranho,
   arquivo travado, etc.) fica registrado em server/logs/erros.log e o servidor continua de pé ── */
const ERR_LOG = path.resolve(process.cwd(), 'logs', 'erros.log');
let errCount = 0;
function logCrash(kind: string, e: unknown) {
  errCount++;
  const msg = `${new Date().toLocaleString('pt-BR')} [${kind}] ${(e as Error)?.stack ?? String(e)}
`;
  console.log(`[server] ⚠ erro inesperado (o sistema continua): ${String((e as Error)?.message ?? e)}`);
  try {
    fs.mkdirSync(path.dirname(ERR_LOG), { recursive: true });
    // log não cresce sem fim: passou de 2 MB, recomeça
    if (fs.existsSync(ERR_LOG) && fs.statSync(ERR_LOG).size > 2 * 1024 * 1024) fs.renameSync(ERR_LOG, ERR_LOG + '.antigo');
    fs.appendFileSync(ERR_LOG, msg);
  } catch { /* sem disco: só no console */ }
}
process.on('uncaughtException', (e) => {
  if ((e as NodeJS.ErrnoException)?.code === 'EADDRINUSE') return onServerError(e as NodeJS.ErrnoException);
  logCrash('uncaughtException', e);
});
process.on('unhandledRejection', (e) => logCrash('unhandledRejection', e));
app.get('/api/saude', (_req, res) => res.json({ ok: true, uptimeSec: Math.round(process.uptime()), errors: errCount, memMB: Math.round(process.memoryUsage().rss / 1e6) }));

function onServerError(e: NodeJS.ErrnoException) {
  if (e.code === 'EADDRINUSE') {
    console.log(`[server] ❌ a porta ${PORT} já está em uso — o servidor já está aberto em outra janela? Feche a outra e abra de novo.`);
    process.exit(1);
  }
  logCrash('server', e);
}
server.on('error', onServerError);
// o WebSocket repassa o erro do servidor HTTP: sem isto ele vira "erro inesperado"
wss.on('error', onServerError);
server.listen(PORT, () => {
  console.log(`[server] HTTP + WS em http://localhost:${PORT}  (ws: ws://localhost:${PORT}/ws)`);
  console.log(`[server] estado inicial rev=${store.get().rev}`);
});

/* HTTPS na rede local (porta 4443): o celular só libera o MICROFONE (intercom) em conexão
   segura. Certificado próprio, gerado uma vez (o celular pede "continuar" na 1ª vez). */
(async () => {
  try {
    const dir = path.resolve(process.cwd(), 'certs');
    const file = path.join(dir, 'cert.json');
    let pem: { private: string; cert: string };
    if (fs.existsSync(file)) pem = JSON.parse(fs.readFileSync(file, 'utf8'));
    else {
      const sel: any = await import('selfsigned');
      const gen = sel.generate ?? sel.default.generate;
      let r = gen([{ name: 'commonName', value: 'copa-aranas.local' }], { days: 3650, keySize: 2048 });
      if (r?.then) r = await r;
      pem = { private: r.private, cert: r.cert };
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(pem));
    }
    const httpsServer = https.createServer({ key: pem.private, cert: pem.cert }, app);
    new WebSocketServer({ server: httpsServer, path: '/ws' }).on('connection', onWsConnection);
    httpsServer
      .listen(HTTPS_PORT, () => console.log(`[server] HTTPS (celulares da equipe) em https://localhost:${HTTPS_PORT}/movel`))
      .on('error', (e) => console.log('[server] HTTPS não subiu:', String(e)));
  } catch (e) {
    console.log('[server] HTTPS desligado:', String(e));
  }
})();
