import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Express } from 'express';
import type { OverlayState } from '@aranas/shared';
import { createRecorder, type Recorder } from './gravador.js';
import { serveGroup } from './fmp4.js';
import { obsRecListen } from './obsrec.js';
import { obsRaw, obsStatus } from './obs.js';

/**
 * CÂMERAS GRAVANDO O JOGO INTEIRO (cada uma = UM vídeo no Replay Studio)
 *  - "limpa": a câmera da ATEM SEM placar, pela Câmera Virtual do OBS (configurada pra mostrar só a
 *    fonte da câmera). É dela que saem os replays (● GRAVAR REPLAY, celular dos comentaristas, lances).
 *  - "multiview": a saída HDMI da ATEM pela placa de captura (todas as câmeras juntas — lance polêmico).
 * Ligam sozinhas quando a bola rola e param no fim de jogo (só na mudança; o operador manda se mexer).
 */

const CFG_FILE = path.resolve(process.cwd(), 'cameras.json');
interface Cfg { auto: boolean; devices: Record<string, string> }

/* ── Câmera Virtual do OBS: precisa mostrar SÓ a câmera (sem placar) ── */
const OBS_DIR = path.join(process.env.APPDATA ?? '', 'obs-studio');
/** coleção aberta AGORA, perguntada ao OBS (o user.ini só é atualizado quando o OBS fecha) */
let liveCollection = '';
const nameCache = new Map<string, { mt: number; name: string }>();
function fileOfCollection(name: string): string | null {
  const dir = path.join(OBS_DIR, 'basic', 'scenes');
  try {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      try {
        const full = path.join(dir, f);
        const mt = fs.statSync(full).mtimeMs;
        let n = nameCache.get(full);
        if (!n || n.mt !== mt) { n = { mt, name: String(JSON.parse(fs.readFileSync(full, 'utf8')).name ?? '') }; nameCache.set(full, n); }
        if (n.name === name) return full;
      } catch { /* arquivo estranho */ }
    }
  } catch { /* sem pasta */ }
  return null;
}
function collectionFile(): string | null {
  if (liveCollection) { const f = fileOfCollection(liveCollection); if (f) return f; }
  try {
    const ini = fs.readFileSync(path.join(OBS_DIR, 'user.ini'), 'utf8');
    const f = /SceneCollectionFile=(.+)/.exec(ini)?.[1]?.trim();
    return f ? path.join(OBS_DIR, 'basic', 'scenes', f) : null;
  } catch {
    return null;
  }
}
const obsRunning = () => /obs64\.exe/i.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq obs64.exe'], { encoding: 'utf8' }).stdout || '');

/** o que a Câmera Virtual mostra hoje (lido do arquivo da coleção de cenas do OBS) */
export function vcamConfig(): { type: number; source?: string; scene?: string } | null {
  const f = collectionFile();
  if (!f) return null;
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const v = j['virtual-camera'] ?? {};
    return { type: Number(v.type2 ?? 3), source: v.source, scene: v.scene };
  } catch {
    return null;
  }
}
/** nome da coleção aberta no OBS se ela NÃO tem a cena ao vivo da Copa (senão null) */
function otherCollection(liveScene: string): string | null {
  const f = collectionFile();
  if (!f) return null;
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const has = (j.sources as Array<{ id: string; name: string }>).some((x) => x.id === 'scene' && x.name === liveScene);
    return has ? null : String(j.name ?? path.basename(f, '.json'));
  } catch {
    return null;
  }
}
/** a fonte de câmera (captura) da cena ao vivo, pelo arquivo do OBS */
function liveCameraSource(liveScene: string): string | null {
  const f = collectionFile();
  if (!f) return null;
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const src = j.sources as Array<{ name: string; id: string; settings?: { items?: Array<{ name: string }> } }>;
    const byName = new Map(src.map((s) => [s.name, s]));
    const scene = src.find((s) => s.id === 'scene' && s.name === liveScene) ?? src.find((s) => s.id === 'scene');
    for (const it of scene?.settings?.items ?? []) if (/dshow_input|decklink|av_capture/.test(byName.get(it.name)?.id ?? '')) return it.name;
    return src.find((s) => /dshow_input|decklink/.test(s.id))?.name ?? null;
  } catch {
    return null;
  }
}
/**
 * Configura a Câmera Virtual pra mostrar só a câmera (tipo "Fonte"). Só com o OBS FECHADO (o OBS
 * regrava esse arquivo quando fecha). Guarda uma cópia do arquivo antes.
 */
export function vcamFix(liveScene: string): { ok: boolean; error?: string; source?: string } {
  if (obsRunning()) return { ok: false, error: 'feche o OBS e clique de novo (ou no OBS: ⚙ da Câmera Virtual → Tipo de saída: Fonte → a câmera)' };
  const f = collectionFile();
  if (!f) return { ok: false, error: 'não achei a coleção de cenas do OBS' };
  const source = liveCameraSource(liveScene);
  if (!source) return { ok: false, error: 'não achei a fonte da câmera na cena ao vivo' };
  try {
    const raw = fs.readFileSync(f, 'utf8');
    fs.writeFileSync(`${f}.antes-camera-limpa`, raw);
    const j = JSON.parse(raw);
    j['virtual-camera'] = { type2: 2, source };
    fs.writeFileSync(f, JSON.stringify(j, null, 4));
    return { ok: true, source };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

export function registerCameras(app: Express, deps: {
  get: () => OverlayState; liveScene: () => string; addTake: (file: string, label: string, camId: string) => void; hdmiMultiview?: () => Promise<unknown>;
  /** celulares cadastrados (câmera do celular): cada um ganha a própria gravação pelo OBS */
  phones?: () => Array<{ id: string; name: string; source: string; online: boolean }>;
}) {
  let cfg: Cfg = { auto: true, devices: { limpa: 'OBS Virtual Camera', multiview: 'Cam Link 4K' } };
  try {
    const j = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
    cfg = { ...cfg, ...j, devices: { ...cfg.devices, ...(j.devices ?? {}) } };
  } catch {
    // migra a config antiga do multiview
    try {
      const mv = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'multiview.json'), 'utf8'));
      if (mv.device) cfg.devices.multiview = mv.device;
      if (typeof mv.auto === 'boolean') cfg.auto = mv.auto;
    } catch { /* padrão */ }
  }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));

  const vcamWarn = () => {
    // OBS aberto numa coleção que não é da Copa (ex.: uma coleção pessoal): não é problema do sistema, só avisa
    const other = otherCollection(deps.liveScene());
    if (other) return `o OBS está na coleção "${other}", que não é da Copa — abra a coleção da Copa no OBS e a gravação começa sozinha`;
    return '';
  };
  /** a câmera da cena ao vivo (fonte de captura), perguntando ao OBS */
  async function liveCamSource(): Promise<string | null> {
    try {
      const obs = await obsRaw();
      const items = ((await obs.call('GetSceneItemList', { sceneName: deps.liveScene() })) as unknown as { sceneItems: Array<{ sourceName: string; inputKind?: string }> }).sceneItems;
      return items.find((i) => /dshow_input|decklink|av_capture|v4l2|ndi/.test(i.inputKind ?? ''))?.sourceName ?? liveCameraSource(deps.liveScene());
    } catch {
      return liveCameraSource(deps.liveScene());
    }
  }
  const recs: Record<string, Recorder> = {
    // CÂMERA LIMPA: o próprio OBS grava (plugin Source Record) uma cena só com a câmera — sem
    // placar, sem precisar da Câmera Virtual
    limpa: createRecorder({
      id: 'limpa', label: 'Câmera limpa', emoji: '🎥', device: 'OBS · cena [CA] Câmera limpa · gravação', crf: 22, warn: vcamWarn,
      listen: obsRecListen({ scene: '[CA] Câmera limpa · gravação', source: liveCamSource, url: 'rtmp://127.0.0.1:19350/live/limpa' }),
    }),
    multiview: createRecorder({
      id: 'multiview', label: 'Multiview', emoji: '🔲', device: cfg.devices.multiview, crf: 26,
      beforeStart: async () => { await deps.hdmiMultiview?.().catch(() => {}); }, // saída HDMI da ATEM no multiview
    }),
  };

  // automático: só na MUDANÇA (bola começou a rolar / fim de jogo)
  let prevKey = '';
  setInterval(async () => {
    const st = deps.get();
    const p = st.clock.period;
    const rolling = st.clock.running && (p === '1H' || p === '2H' || p === 'ET1' || p === 'ET2');
    const key = `${p}|${rolling}`;
    const changed = key !== prevKey;
    const wasFT = prevKey.startsWith('FT|');
    prevKey = key;
    if (p === 'FT' && !wasFT) ftAt = Date.now();
    if (p !== 'FT') ftAt = 0;
    if (!cfg.auto || !changed) return;
    // multiview: só com a bola rolando (para no fim de jogo)
    const mv = recs.multiview;
    if (rolling && !mv.recording() && (await isCopaCollection())) await mv.start().catch(() => {});
    if (p === 'FT' && !wasFT && mv.recording()) await mv.stop();
  }, 2000);

  let copaAt = 0, copaOk = false;
  async function isCopaCollection(): Promise<boolean> {
    if (Date.now() - copaAt < 10_000) return copaOk;
    copaAt = Date.now();
    try {
      const obs = await obsRaw();
      liveCollection = ((await obs.call('GetSceneCollectionList')) as { currentSceneCollectionName: string }).currentSceneCollectionName;
      const sl = (await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> };
      const names = sl.scenes.map((x) => x.sceneName);
      copaOk = names.includes(deps.liveScene()) && names.some((n) => n.startsWith('[CA] '));
    } catch {
      copaOk = false;
    }
    return copaOk;
  }

  /* CÂMERA LIMPA: grava SEMPRE que o OBS estiver aberto (antes do jogo, intervalo…) — um replay
     pedido em qualquer hora sai sem placar. Para 15 min depois do fim de jogo; volta quando o placar
     sai do fim de jogo (novo jogo / zerar). Se o operador parar à mão, respeita até a próxima mudança. */
  let ftAt = 0;
  let manualStop = false;
  let tries = 0;
  setInterval(async () => {
    const r = recs.limpa;
    if (!cfg.auto) return;
    const ftLong = ftAt > 0 && Date.now() - ftAt > 15 * 60_000;
    if (r.recording()) {
      tries = 0;
      // fim de jogo: NÃO para (parar a gravação do OBS pode travar o OBS) — ela termina quando o OBS fecha
      return;
    }
    if (manualStop || ftLong || !obsStatus().connected) return;
    // o OBS pode estar sendo usado pra OUTRA coisa (outra coleção de cenas — aula, reunião…): só grava
    // sozinho quando a coleção aberta é a da Copa (tem a cena ao vivo e as cenas [CA])
    if (!(await isCopaCollection()) || vcamWarn()) return;
    // tenta de novo a cada ~10 s se falhar (OBS abrindo, Câmera Virtual ligando)
    if (tries++ % 5 !== 0) return;
    const res = await r.start().catch(() => ({ ok: false }));
    if (res.ok) console.log('[cameras] câmera limpa gravando (replays sem placar a qualquer hora)');
  }, 2000);
  // mudança de jogo / zerar → volta a valer o automático
  let lastPeriod = '';
  setInterval(() => { const p = deps.get().clock.period; if (p !== lastPeriod) { lastPeriod = p; manualStop = false; } }, 2000);
  process.on('exit', () => { for (const r of Object.values(recs)) void r.stop(); });

  /* CELULARES: cada celular cadastrado ganha uma cena "[CA] Cel Nome · gravação" (só a imagem dele) gravada
     pelo OBS enquanto ele está conectado. Além de gravar o jogo todo do celular (troca de ângulo no
     replay ao vivo), a fonte fica "visível" pro OBS e a imagem não congela fora do ar. */
  const phoneOff = new Map<string, number>();
  const PORTAS = path.resolve(process.cwd(), 'portas-gravacao.json');
  const phonePort = new Map<string, number>(Object.entries((() => { try { return JSON.parse(fs.readFileSync(PORTAS, 'utf8')) as Record<string, number>; } catch { return {}; } })()));
  const portaDe = (id: string) => {
    let p = phonePort.get(id);
    if (!p) {
      const usadas = new Set(phonePort.values());
      for (p = 19352; usadas.has(p); p++);
      phonePort.set(id, p);
      try { fs.writeFileSync(PORTAS, JSON.stringify(Object.fromEntries(phonePort), null, 1)); } catch { /* */ }
    }
    return p;
  };
  const phoneListen = new Map<string, ReturnType<typeof obsRecListen>>();
  setInterval(async () => {
    if (!cfg.auto || !deps.phones || !obsStatus().connected) return;
    const list = deps.phones();
    const copa = await isCopaCollection();
    for (const ph of list) {
      const id = `cel-${ph.id}`.toLowerCase().replace(/[^a-z0-9-]/g, '');
      let r = recs[id];
      if (!r) {
        // a fonte é buscada NA HORA (troca de nome recria a fonte com outro nome)
        const phId = ph.id;
        const listen = obsRecListen({ scene: `[CA] Cel ${ph.name} · gravação`, source: async () => deps.phones?.().find((p) => p.id === phId)?.source ?? ph.source, url: `rtmp://127.0.0.1:${portaDe(id)}/live/${id}` });
        phoneListen.set(id, listen);
        r = recs[id] = createRecorder({
          id, label: ph.name, emoji: '📱', device: `OBS · cena [CA] Cel ${ph.name} · gravação`, crf: 22,
          listen,
        });
      }
      // gravando: confere se a imagem da câmera continua na cena gravada (senão o take sai preto)
      if (r.recording() && copa) await phoneListen.get(id)?.check().catch(() => {});
      // começa quando o celular conecta e NÃO para se ele cair (a rede pisca): fica UMA gravação
      // contínua por celular no jogo todo (para junto com a câmera limpa, 15 min depois do fim)
      const ftLong = ftAt > 0 && Date.now() - ftAt > 15 * 60_000;
      if (ftLong) continue; // não para (risco de travar o OBS) e não começa outra depois do jogo
      if (!r.recording() && copa && !ftLong && (ph.online || phoneOff.has(id))) {
        const res = await r.start().catch(() => ({ ok: false }));
        if (res.ok) { phoneOff.set(id, Date.now()); console.log(`[cameras] 📱 ${ph.name}: gravando pelo OBS`); }
      }
    }
  }, 5000);

  /** recorta [from, to] de uma câmera e põe na lista de takes (`label` aparece no Studio) */
  async function cutTake(id: string, from: number, to: number, label: string): Promise<string | null> {
    const r = recs[id];
    if (!r || !r.recording()) return null;
    const out = await r.cut(from, to, label).catch(() => null);
    if (out) deps.addTake(out, `${id === 'limpa' ? '🎥' : '🔲'} ${label}`, id);
    return out;
  }

  /* ── rotas ── */
  const view = () => ({
    ok: true,
    auto: cfg.auto,
    vcam: vcamConfig(),
    cams: Object.values(recs).map((r) => r.status()),
  });
  app.get('/api/cameras', (_req, res) => res.json(view()));
  app.post('/api/cameras/cfg', (req, res) => {
    if (typeof req.body?.auto === 'boolean') cfg.auto = req.body.auto;
    const d = req.body?.devices;
    if (d && typeof d === 'object') for (const [k, v] of Object.entries(d)) if (recs[k] && typeof v === 'string' && v.trim()) { cfg.devices[k] = v.trim(); recs[k].setDevice(v.trim()); }
    save();
    res.json({ ok: true });
  });
  app.post('/api/cameras/:id/start', async (req, res) => {
    if (req.params.id === 'limpa') manualStop = false;
    res.json(recs[req.params.id] ? await recs[req.params.id].start() : { ok: false, error: 'câmera desconhecida' });
  });
  app.post('/api/cameras/:id/stop', async (req, res) => {
    if (req.params.id === 'limpa') manualStop = true;
    res.json(recs[req.params.id] ? await recs[req.params.id].stop() : { ok: false });
  });
  app.get('/api/cameras/:id/snap', (req, res) => {
    const r = recs[req.params.id];
    const f = r?.snapFile();
    if (!f || !fs.existsSync(f)) return res.status(404).end();
    res.setHeader('cache-control', 'no-store');
    res.sendFile(f);
  });
  app.post('/api/cameras/vcam-fix', (_req, res) => res.json(vcamFix(deps.liveScene())));
  // compatibilidade: o painel antigo do multiview
  app.get('/api/multiview', (_req, res) => {
    const s = recs.multiview.status();
    res.json({ ok: true, auto: cfg.auto, device: s.device, recording: s.recording, sec: s.sec, parts: 0, snapAt: s.snapAt, lastError: s.lastError });
  });
  app.post('/api/multiview/start', async (_req, res) => res.json(await recs.multiview.start()));
  app.post('/api/multiview/stop', async (_req, res) => res.json(await recs.multiview.stop()));
  app.get('/api/multiview/snap', (_req, res) => {
    const f = recs.multiview.snapFile();
    if (!fs.existsSync(f)) return res.status(404).end();
    res.setHeader('cache-control', 'no-store');
    res.sendFile(f);
  });

  /* ── Replay Studio: cada gravação = um vídeo virtual "g~câmera~sessão~fragmentos" ── */
  async function studioGroups() {
    const out = [];
    for (const r of Object.values(recs)) {
      for (const g of await r.groups()) {
        // fotografia em múltiplos de 10 fragmentos (o id muda a cada ~10 s; o player troca sem emenda)
        const n = g.growing ? Math.max(1, Math.floor(g.frags / 10) * 10) : g.frags;
        out.push({ id: `g~${g.key}~${n}`, label: g.label, createdAt: g.startedAt, seconds: g.seconds, growing: g.growing, camId: r.id, angle: `${r.emoji} ${r.label}` });
      }
    }
    return out;
  }
  /** /studio-media/g~… → entrega o vídeo virtual (true = tratou) */
  async function serveStudio(id: string, req: Parameters<typeof serveGroup>[0], res: Parameters<typeof serveGroup>[1]): Promise<boolean> {
    const m = /^g~([a-z0-9-]+)~(\d{8}-\d{6})~(\d+)$/.exec(id);
    if (!m) return false;
    const files = await recs[m[1]]?.filesOf(m[2]);
    if (!files?.length) { res.status(404).end(); return true; }
    serveGroup(req, res, files, Number(m[3]));
    return true;
  }

  return {
    /** para todas (disco quase cheio) */
    stopAll: async () => { for (const r of Object.values(recs)) if (r.recording()) await r.stop(); },
    cutTake,
    /** recorta sem pôr na lista (quem chama decide o rótulo) */
    cutRaw: async (id: string, from: number, to: number, label: string) => (recs[id]?.recording() ? recs[id].cut(from, to, label).catch(() => null) : null),
    recording: (id: string) => !!recs[id]?.recording(),
    status: (id: string) => recs[id]?.status(),
    /** recorta [from, to] de cada celular que o OBS está gravando → takes "📸 Nome — rótulo" */
    cutPhones: async (from: number, to: number, label: string): Promise<number> => {
      let n = 0;
      for (const r of Object.values(recs)) {
        if (!r.id.startsWith('cel-') || !r.recording()) continue;
        const out = await r.cut(from, to, label).catch(() => null);
        if (out) { deps.addTake(out, `📸 ${r.label} — ${label}`, r.id); n++; }
      }
      return n;
    },
    studioGroups,
    serveStudio,
    trechosDirs: async () => {
      const out: string[] = [];
      for (const r of Object.values(recs)) {
        const f = r.snapFile();
        out.push(path.join(path.dirname(f), 'trechos'));
      }
      return out;
    },
  };
}
