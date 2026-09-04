import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import {
  isInbound,
  type Cue,
  type InboundMessage,
  type OverlayState,
  type SponsorSlot,
} from '@aranas/shared';
import { StateStore } from './state-store.js';
import { WsHub } from './ws-hub.js';
import { Rotations } from './rotations.js';
import { importFromSheets, type SheetsConfig } from './sheets.js';
import { buildLineupBoard, listRosters, loadRosters } from './lineup.js';
import { airReplay, backToLive, obsStatus, saveReplay, sponsorFrame } from './obs.js';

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

/* ─────────────────────────── HTTP ─────────────────────────── */

const app = express();
app.use(cors());
app.use(express.json({ limit: '12mb' }));

app.get('/healthz', (_req, res) => res.json({ ok: true }));
app.get('/api/state', (_req, res) => res.json(store.get()));

/** IPs da máquina na rede local — o painel usa p/ gerar o QR code de pareamento. */
const PANEL_PORT = Number(process.env.PANEL_PORT ?? 5174);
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
  res.json({ ok: true, ips, apiPort: PORT, panelPort: PANEL_PORT });
});

// espelha as logos de patrocinador (o painel :5174 usa isto pra pré-visualizar)
app.use(
  '/sponsors',
  express.static(path.resolve(process.cwd(), '../overlay/public/sponsors')),
);

// espelha fotos de jogadores/comissão + elenco (o painel :5174 usa pra pré-visualizar)
const OVERLAY_PUBLIC = path.resolve(process.cwd(), '../overlay/public');
app.use('/players', express.static(path.join(OVERLAY_PUBLIC, 'players')));
app.use('/coaches', express.static(path.join(OVERLAY_PUBLIC, 'coaches')));
app.use('/logos', express.static(path.join(OVERLAY_PUBLIC, 'logos')));
app.get('/rosters.json', (_req, res) => res.sendFile(path.join(OVERLAY_PUBLIC, 'rosters.json')));

/* ─────────────────────── ESCALAÇÃO (lineup board) ─────────────────────── */

app.get('/api/rosters', (_req, res) => res.json({ ok: true, teams: listRosters() }));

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

/** grava os últimos N segundos (Replay Buffer do OBS) num arquivo */
app.post('/api/replay/save', async (_req, res) => {
  res.json(await saveReplay());
});

/** coloca o último replay gravado no ar (troca de cena no OBS) + wipe/selo no overlay */
app.post('/api/replay/air', async (_req, res) => {
  const r = await airReplay();
  if (r.ok) {
    broadcastState(store.patch({ replay: { active: true } } as any));
    hub.broadcast({ type: 'cue', cue: { name: 'replay:enter' }, id: `c${++cueSeq}`, ts: Date.now() });
  }
  res.json(r);
});

/** volta pra cena ao vivo + apaga o selo */
app.post('/api/replay/live', async (_req, res) => {
  const r = await backToLive();
  broadcastState(store.patch({ replay: { active: false } } as any));
  hub.broadcast({ type: 'cue', cue: { name: 'replay:exit' }, id: `c${++cueSeq}`, ts: Date.now() });
  res.json(r);
});

/** moldura de patrocínio (estilo Cazé): troca pra cena do patrocínio por ~10s, volta sozinho */
app.post('/api/sponsor/frame', async (req, res) => {
  const on = (req.body as { on?: boolean })?.on !== false;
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

wss.on('connection', (socket) => {
  const client = hub.add(socket);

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
        break;
      }
      case 'clock': {
        broadcastState(store.clock(m.op));
        break;
      }
      case 'cue': {
        if (m.cue.name === 'sponsor:flash') {
          rotations.showRandomSponsor(true);
          break;
        }
        if (m.cue.name === 'nameSwap:flash') {
          rotations.flashName();
          break;
        }
        const changed = visibilityPatchFor(m.cue);
        if (changed) broadcastState(changed);
        if (m.cue.name === 'scoreboard:show' || m.cue.name === 'scoreboard:hide') rotations.sync();
        hub.broadcast({ type: 'cue', cue: m.cue, id: `c${++cueSeq}`, ts: Date.now() });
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
    hub.remove(client);
    broadcastClients();
  });
  socket.on('error', () => {});
});

// semeia a lista de patrocinadores a partir da pasta do overlay
if (store.get().sponsorRotation.slots.length === 0) {
  const slots = scanSponsors();
  if (slots.length > 0) store.patch({ sponsorRotation: { slots } as any });
  console.log(`[server] ${slots.length} logos de patrocinador carregadas de overlay/public/sponsors`);
}
rotations.sync();

server.listen(PORT, () => {
  console.log(`[server] HTTP + WS em http://localhost:${PORT}  (ws: ws://localhost:${PORT}/ws)`);
  console.log(`[server] estado inicial rev=${store.get().rev}`);
});
