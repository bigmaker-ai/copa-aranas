import fs from 'node:fs';
import { divididaAtual } from './dividida.js';
import path from 'node:path';
import type { Express } from 'express';
import type { OutboundMessage } from '@aranas/shared';
import type { Client, WsHub } from './ws-hub.js';
import express from 'express';
import { spawn } from 'node:child_process';
import { currentProgramScene, getRecordDir, obsBackLive, obsCutTo, obsRemovePhoneCam, obsSetupPhoneCam } from './obs.js';
import { ffmpeg } from './highlights.js';
import { groupIndex, groupSeconds, serveGroup } from './fmp4.js';

/**
 * CÂMERA DE CELULAR (sem app): o operador escaneia o QR → página /cel no navegador → diz o
 * nome → o sistema cria a cena "[CA] Cel — Nome" no OBS com uma fonte navegador (/cel-view)
 * que RECEBE a imagem do celular por WebRTC na rede local (~0,2 s de atraso, até 1080p).
 *
 * O servidor só repassa a negociação: o celular é "pub" da câmera X, a tela do OBS é "sub".
 */

const FILE = path.resolve(process.cwd(), 'celcams.json');
const OPTS_FILE = path.resolve(process.cwd(), 'celcam-opts.json');

/** como está a imagem de um celular: ok · fraca (dá pra ver, mas atenção) · ruim (tire do ar) · caiu */
export type CelLevel = 'ok' | 'weak' | 'bad' | 'lost';

export interface CelCam {
  id: string;
  name: string;
  scene: string;
  source: string;
  createdAt: number;
}

const slug = (s: string) =>
  String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'cel';

/** um pedaço da gravação contínua de um celular (a tela do OBS manda a cada 1 s) */
interface Seg {
  cam: string;
  file: string;
  startAt: number;
  lastAt: number;
}

export function registerCelcam(
  app: Express,
  deps: {
    hub: WsHub;
    port: number;
    liveScene: () => string;
    /** trecho cortado vira take na lista do Replay Studio */
    addTake: (file: string, label: string, camId: string) => void;
    /** replay / melhores momentos no ar → nenhuma câmera entra por cima (devolve o motivo) */
    airLock?: () => Promise<string | null>;
    /** o OBS já está gravando este celular (plugin)? então a gravação antiga (upload da página) não precisa */
    obsRecords?: (cam: string) => boolean;
  },
) {
  let cams: CelCam[] = [];
  try {
    cams = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    /* primeira vez */
  }
  const save = () => fs.writeFileSync(FILE, JSON.stringify(cams, null, 1));

  /* ── GRAVAÇÃO PRO REPLAY: a tela de cada celular dentro do OBS grava o que recebe e manda
     pra cá (pedaços de 5 min). Num lance, corta o trecho de cada celular → take no Studio. ── */
  const segs = new Map<string, Seg>(); // "cam|segId" → pedaço
  let recRoot = '';
  let recAt = 0;
  let recReal = false;
  /** pasta do OBS (a do jogo do dia) conferida a cada 30 s; OBS fechado → reserva até ele aparecer */
  async function recDir(): Promise<string> {
    if (!recRoot || Date.now() - recAt > 30_000 || !recReal) {
      const r = await getRecordDir();
      if (r) { recRoot = path.join(r, 'celulares'); recReal = true; } else if (!recRoot) recRoot = path.join(path.resolve(process.cwd(), 'gravacoes'), 'celulares');
      recAt = Date.now();
    }
    fs.mkdirSync(recRoot, { recursive: true });
    return recRoot;
  }
  // gravação velha (mais de 2 dias) sai sozinha — dá pra rever o jogo no dia seguinte
  setTimeout(async () => {
    try {
      const root = await recDir();
      for (const d of fs.readdirSync(root)) {
        const dir = path.join(root, d);
        if (!fs.statSync(dir).isDirectory() || d === 'trechos') continue;
        for (const f of fs.readdirSync(dir)) {
          const full = path.join(dir, f);
          if (Date.now() - fs.statSync(full).mtimeMs > 48 * 3600_000) fs.rmSync(full, { force: true });
        }
      }
    } catch {
      /* ignora */
    }
  }, 5000);

  app.post('/api/celcam/:id/rec', express.raw({ type: '*/*', limit: '40mb' }), async (req, res) => {
    const cam = String(req.params.id).replace(/[^a-z0-9-]/gi, '');
    const segId = String(req.query.seg ?? '').replace(/[^0-9]/g, '');
    const start = Number(req.query.start) || Date.now();
    if (!cam || !segId || !Buffer.isBuffer(req.body)) return res.status(400).end();
    // o celular agora é gravado pelo PRÓPRIO OBS (cena "[CA] Cel Nome · gravação", cameras.ts):
    // a gravação antiga pela página do OBS ficaria duplicada — ignora
    if (deps.obsRecords?.(cam)) return res.json({ ok: true, ignored: true });
    const key = `${cam}|${segId}`;
    let seg = segs.get(key);
    if (!seg) {
      const dir = path.join(await recDir(), cam);
      fs.mkdirSync(dir, { recursive: true });
      seg = { cam, file: path.join(dir, `${segId}.webm`), startAt: start, lastAt: start };
      segs.set(key, seg);
      // só os pedaços recentes ficam na memória
      for (const [k, s] of segs) if (Date.now() - s.lastAt > 3 * 3600_000) segs.delete(k);
    }
    fs.appendFileSync(seg.file, req.body);
    seg.lastAt = Date.now();
    res.json({ ok: true });
  });

  function run(args: string[]): Promise<boolean> {
    return new Promise((resolve) => {
      const exe = ffmpeg();
      if (!exe) return resolve(false);
      const p = spawn(exe, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'ignore' });
      p.on('exit', (c) => resolve(c === 0));
      p.on('error', () => resolve(false));
    });
  }

  /**
   * Corta [from, to] (epoch ms) de CADA celular que estava gravando → takes "📸 Nome — rótulo".
   * Espera o último pedaço chegar (a tela manda a cada 1 s).
   */
  async function cutPhones(from: number, to: number, label: string): Promise<number> {
    await new Promise((r) => setTimeout(r, Math.max(0, to + 2500 - Date.now())));
    const byCam = new Map<string, Seg[]>();
    for (const s of segs.values()) {
      if (s.lastAt < from || s.startAt > to) continue;
      byCam.set(s.cam, [...(byCam.get(s.cam) ?? []), s]);
    }
    let n = 0;
    const outDir = path.join(await recDir(), 'trechos');
    fs.mkdirSync(outDir, { recursive: true });
    for (const [camId, list] of byCam) {
      // o pedaço que contém o começo do trecho (se cruzar a troca de pedaço, pega até o fim dele)
      const s = list.sort((a, b) => a.startAt - b.startAt).find((x) => x.startAt <= from + 1000) ?? list[0];
      const ss = Math.max(0, (from - s.startAt) / 1000);
      const len = Math.max(1, (Math.min(to, s.lastAt) - Math.max(from, s.startAt)) / 1000);
      const name = cams.find((c) => c.id === camId)?.name ?? camId;
      const out = path.join(outDir, `${camId}-${new Date(from).toISOString().replace(/[:.]/g, '-').slice(0, 19)}.mp4`);
      const ok = await run(['-ss', ss.toFixed(2), '-i', s.file, '-t', len.toFixed(2), '-an',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
      if (ok && fs.existsSync(out)) {
        deps.addTake(out, `📸 ${name} — ${label}`, camId);
        n++;
      }
    }
    return n;
  }
  let keySeq = 0;
  const key = (c: Client) => (c.cel ? c.cel.key : `k${(++keySeq).toString(36)}`);

  /** mensagens cel:* do WebSocket */
  function onCel(client: Client, m: any) {
    if (m.type === 'cel:pub' || m.type === 'cel:sub') {
      client.cel = { cam: String(m.cam), role: m.type === 'cel:pub' ? 'pub' : 'sub', key: key(client) };
      const others = deps.hub.list().filter((c) => c.cel?.cam === client.cel!.cam && c !== client);
      if (client.cel.role === 'sub') {
        // tela do OBS chegou: avisa o celular dessa câmera pra mandar a imagem
        for (const pub of others.filter((c) => c.cel!.role === 'pub')) deps.hub.send(pub, { type: 'cel:viewer', viewer: client.cel.key } as OutboundMessage);
      } else {
        // celular chegou: manda a imagem pra todas as telas que já estavam esperando
        for (const sub of others.filter((c) => c.cel!.role === 'sub')) deps.hub.send(client, { type: 'cel:viewer', viewer: sub.cel!.key } as OutboundMessage);
      }
    } else if (m.type === 'cel:signal' && client.cel) {
      const to = deps.hub.list().find((c) => c.cel?.key === m.to);
      if (to) deps.hub.send(to, { type: 'cel:signal', from: client.cel.key, data: m.data } as OutboundMessage);
    }
  }
  const online = (id: string) => deps.hub.list().some((c) => c.cel?.cam === id && c.cel.role === 'pub');
  /** quantas telas (fonte do OBS) estão esperando/recebendo essa câmera */
  const viewers = (id: string) => deps.hub.list().filter((c) => c.cel?.cam === id && c.cel.role === 'sub').length;

  // no-store: o celular nunca fica com a página velha guardada
  app.get('/cel', (_req, res) => { res.setHeader('cache-control', 'no-store'); res.sendFile(path.resolve(process.cwd(), 'public/cel.html')); });
  /** versão da página da câmera — o celular compara e mostra "toque pra atualizar" */
  const versaoVista = new Map<string, number>(); // celular (IP) → última vez que a página NOVA perguntou
  app.get('/api/cel/versao', (req, res) => {
    if (req.query.diag) return res.json({ ok: true, vistos: Object.fromEntries([...versaoVista].map(([k, t]) => [k, Math.round((Date.now() - t) / 1000) + 's atrás'])), erros: celErros });
    versaoVista.set(String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''), Date.now());
    let v = '';
    try { v = String(Math.round(fs.statSync(path.resolve(process.cwd(), 'public/cel.html')).mtimeMs)); } catch { /* */ }
    res.json({ ok: true, v });
  });
  /** o que deu errado na página da câmera de cada celular (pra diagnosticar de longe) */
  const celErros: string[] = [];
  app.post('/api/cel/diag', (req, res) => {
    const ip = String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    const msg = `${new Date().toLocaleTimeString('pt-BR')} ${ip} ${String(req.body?.msg ?? '').slice(0, 300)}`;
    celErros.push(msg); if (celErros.length > 30) celErros.shift();
    console.log('[cel diag]', msg);
    res.json({ ok: true });
  });
  app.get('/cel-view', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/cel-view.html')));


  /** o celular diz o nome → cria (ou reaproveita) a cena no OBS */
  app.post('/api/celcam/register', async (req, res) => {
    const name = String(req.body?.name ?? '').trim().slice(0, 24);
    if (!name) return res.json({ ok: false, error: 'digite seu nome' });
    // mesmo QR pra todos: cada celular é uma câmera. Celular NOVO com um nome que outro celular
    // conectado já usa → vira "Pedro 2" (senão os dois disputariam a mesma cena)
    let id = String(req.body?.id || '').trim();
    let finalName = name;
    if (!id) {
      id = slug(name);
      for (let n = 2; online(id) || (n > 2 && cams.some((c) => c.id === id)); n++) {
        finalName = `${name} ${n}`;
        id = slug(finalName);
      }
    }
    let cam = cams.find((c) => c.id === id);
    const viewUrl = `http://127.0.0.1:${deps.port}/cel-view?cam=${encodeURIComponent(id)}&rec=1`;
    const r = await obsSetupPhoneCam(finalName, viewUrl);
    if (!r.ok) return res.json({ ok: false, error: `não consegui criar a cena no OBS (${r.error}) — o OBS está aberto e conectado?` });
    if (cam && cam.scene !== r.scene) {
      // trocou o nome: a cena antiga sai
      await obsRemovePhoneCam(cam.scene, cam.source).catch(() => {});
    }
    cam = { id, name: finalName, scene: r.scene!, source: r.source!, createdAt: cam?.createdAt ?? Date.now() };
    cams = [...cams.filter((c) => c.id !== id), cam];
    save();
    res.json({ ok: true, cam, created: r.created });
  });

  app.post('/api/celcam/:id/air', async (req, res) => {
    const c = cams.find((x) => x.id === req.params.id);
    if (!c) return res.json({ ok: false, error: 'câmera não cadastrada' });
    const h = healthOf(c.id);
    if (h.level === 'lost') return res.json({ ok: false, error: `não dá pra pôr no ar: ${h.why}` });
    const lock = await deps.airLock?.().catch(() => null);
    if (lock) return res.json({ ok: false, blocked: true, error: lock });
    res.json(await obsCutTo(c.scene));
  });
  app.post('/api/celcam/:id/back', async (_req, res) => res.json(divididaAtual.on() ? await divididaAtual.sair() : await obsBackLive()));
  app.post('/api/celcam/:id/delete', async (req, res) => {
    const c = cams.find((x) => x.id === req.params.id);
    if (!c) return res.json({ ok: true });
    const r = await obsRemovePhoneCam(c.scene, c.source);
    if (!r.ok) return res.json(r);
    cams = cams.filter((x) => x.id !== c.id);
    save();
    res.json({ ok: true });
  });

  /* saúde da conexão de cada câmera: o celular (pub) e a tela do OBS (sub) mandam a cada 2 s */
  const tele = new Map<string, { pub?: any; sub?: any; freezes?: { at: number; n: number }[]; zeroSince?: number | null }>();
  app.post('/api/celcam/:id/tele', (req, res) => {
    const id = String(req.params.id);
    const b = req.body ?? {};
    const t = tele.get(id) ?? {};
    const now = Date.now();
    if (b.role === 'pub') t.pub = { ...b, at: now };
    else {
      t.sub = { ...b, at: now };
      // travadas dos últimos 10 s e há quanto tempo a imagem está parada
      t.freezes = [...(t.freezes ?? []), { at: now, n: Number(b.freezes) || 0 }].filter((f) => now - f.at <= 10_000);
      t.zeroSince = (Number(b.fps) || 0) <= 2 ? (t.zeroSince ?? now) : null;
    }
    tele.set(id, t);
    res.json({ ok: true });
  });

  /* ── NOTA DA CONEXÃO (o celular mostra o aviso; o painel também) ── */
  const startedAt = Date.now();
  function healthOf(id: string): { level: CelLevel; why: string } {
    // logo depois de ligar o servidor o celular ainda está reconectando — não é queda
    if (Date.now() - startedAt < 12_000) return { level: 'ok', why: '' };
    if (!online(id)) return { level: 'lost', why: 'o celular desconectou' };
    const t = tele.get(id) ?? {};
    const s = t.sub && Date.now() - t.sub.at < 5000 ? t.sub : null;
    if (!s) return { level: 'lost', why: 'a imagem não está chegando no OBS' };
    if (t.zeroSince && Date.now() - t.zeroSince >= 3000) return { level: 'lost', why: 'a imagem congelou' };
    const f = t.freezes ?? [];
    const fr = f.length > 1 ? f[f.length - 1].n - f[0].n : 0;
    const fps = Number(s.fps) || 0, lost = Number(s.lostPct) || 0, jit = Number(s.jitter) || 0;
    const p = t.pub && Date.now() - t.pub.at < 5000 ? t.pub : null;
    const lim =
      p?.limit === 'bandwidth' ? 'Wi-Fi fraco'
      : p?.limit === 'cpu' ? 'celular no limite'
      : p?.camFps && p.camFps < 22 ? 'a câmera entrega poucos quadros (pouca luz?)'
      : '';
    if (fps < 15 || lost > 3 || fr >= 2) return { level: 'bad', why: fr >= 2 ? 'a imagem está travando' : lost > 3 ? 'perdendo muito sinal' : 'imagem muito picotada' };
    if (fps < 24 || lost > 1 || jit > 60 || fr >= 1 || lim) return { level: 'weak', why: lim || (fr ? 'deu uma travadinha' : 'sinal oscilando') };
    return { level: 'ok', why: '' };
  }

  /* ── TROCA AUTOMÁTICA: o celular que está NO AR caiu → volta pra câmera principal sozinho.
     Dá pra desligar no painel (volta ao jeito antigo: só o operador troca). ── */
  let opts = { autoFallback: true };
  try {
    opts = { ...opts, ...JSON.parse(fs.readFileSync(OPTS_FILE, 'utf8')) };
  } catch {
    /* padrão */
  }
  let lastAuto: { id: string; name: string; why: string; at: number } | null = null;
  let busyAuto = false;
  let lostSince = 0;
  setInterval(async () => {
    if (!opts.autoFallback || busyAuto) return;
    busyAuto = true;
    try {
      const program = await currentProgramScene();
      const c = cams.find((x) => x.scene === program);
      if (!c) return;
      const h = healthOf(c.id);
      // só troca se a queda durar 2 s (um soluço do Wi-Fi não tira a câmera do ar)
      if (h.level !== 'lost') { lostSince = 0; return; }
      lostSince ||= Date.now();
      if (Date.now() - lostSince < 2000) return;
      lostSince = 0;
      const r = await obsBackLive();
      if (r.ok) {
        lastAuto = { id: c.id, name: c.name, why: h.why, at: Date.now() };
        console.log(`[celcam] ${c.name} caiu (${h.why}) → voltei pra câmera principal`);
      }
    } finally {
      busyAuto = false;
    }
  }, 1000);
  app.post('/api/celcam/opts', (req, res) => {
    if (typeof req.body?.autoFallback === 'boolean') opts.autoFallback = req.body.autoFallback;
    fs.writeFileSync(OPTS_FILE, JSON.stringify(opts, null, 1));
    res.json({ ok: true, opts });
  });
  const teleOf = (id: string) => {
    const t = tele.get(id) ?? {};
    const fresh = (x: any) => (x && Date.now() - x.at < 8000 ? x : null);
    return { pub: fresh(t.pub), sub: fresh(t.sub) };
  };

  app.get('/api/celcam', async (_req, res) => {
    const program = await currentProgramScene();
    res.json({ ok: true, cams: cams.map((c) => ({ ...c, online: online(c.id), viewers: viewers(c.id), onAir: program === c.scene, tele: teleOf(c.id), health: healthOf(c.id) })), program, opts, lastAuto: lastAuto && Date.now() - lastAuto.at < 20_000 ? lastAuto : null });
  });

  /** quais celulares estão gravando agora (pra lista/diagnóstico) */
  const recording = (id: string) => [...segs.values()].some((s) => s.cam === id && Date.now() - s.lastAt < 5000);
  app.get('/api/celcam/rec', (_req, res) => res.json({ ok: true, cams: cams.map((c) => ({ id: c.id, recording: recording(c.id) })) }));

  /** pastas com a gravação COMPLETA de cada celular (pro Replay Studio listar) + rótulo de cada pedaço */
  async function recordingDirs(): Promise<Array<{ dir: string; label: (file: string, mtimeMs: number) => string }>> {
    const root = await recDir();
    const out: Array<{ dir: string; label: (file: string, mtimeMs: number) => string }> = [];
    let subs: string[] = [];
    try { subs = fs.readdirSync(root); } catch { return out; }
    for (const d of subs) {
      const dir = path.join(root, d);
      if (d === 'trechos' || !fs.statSync(dir).isDirectory()) continue;
      const name = cams.find((c) => c.id === d)?.name ?? d;
      const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      out.push({
        dir,
        label: (file, mtimeMs) => {
          const start = Number(path.basename(file).replace(/\D/g, ''));
          return `📱 ${name} · ${start > 1e12 ? hhmm(start) : '?'}–${hhmm(mtimeMs)} (gravação completa)`;
        },
      });
    }
    return out;
  }

  /* ── UM VÍDEO POR CELULAR: cada pedaço (webm) que termina vira MP4 fragmentado (cópia, sem
     perder qualidade) em <celular>/mp4/; no Replay Studio os pedaços aparecem juntos (fmp4.ts) ── */
  let converting = false;
  const mp4Of = (webm: string) => path.join(path.dirname(webm), 'mp4', path.basename(webm).replace(/\.webm$/i, '.mp4'));
  async function convertPending() {
    if (converting) return;
    converting = true;
    try {
      const root = await recDir();
      for (const d of fs.readdirSync(root)) {
        const dir = path.join(root, d);
        if (d === 'trechos' || !fs.statSync(dir).isDirectory()) continue;
        for (const f of fs.readdirSync(dir).filter((x) => /^\d+\.webm$/.test(x)).sort()) {
          const webm = path.join(dir, f);
          const out = mp4Of(webm);
          if (fs.existsSync(out) || fs.existsSync(out + '.falhou')) continue;
          // pedaço ainda chegando (o celular manda a cada 1 s): espera ele parar
          if (Date.now() - fs.statSync(webm).mtimeMs < 20_000) continue;
          fs.mkdirSync(path.dirname(out), { recursive: true });
          const frag = ['-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4'];
          const tmp = out + '.tmp';
          let ok = await run(['-i', webm, '-map', '0:v:0', '-c:v', 'copy', ...frag, tmp]);
          // VP8/VP9 não vai pra MP4 sem converter: converte leve
          if (!ok) ok = await run(['-i', webm, '-map', '0:v:0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '30', '-pix_fmt', 'yuv420p', ...frag, tmp]);
          if (ok && fs.existsSync(tmp)) fs.renameSync(tmp, out);
          else { try { fs.rmSync(tmp, { force: true }); fs.writeFileSync(out + '.falhou', ''); } catch { /* */ } }
        }
      }
    } catch {
      /* ignora */
    } finally {
      converting = false;
    }
  }
  setInterval(() => void convertPending(), 15_000);

  /** gravações completas: um vídeo por celular por sessão (pedaços seguidos, sem buraco > 2 min) */
  async function phoneGroups(): Promise<Array<{ key: string; label: string; files: string[]; frags: number; startedAt: number; seconds: number; growing: boolean; cam: string; name: string }>> {
    const out: Array<{ key: string; label: string; files: string[]; frags: number; startedAt: number; seconds: number; growing: boolean; cam: string; name: string }> = [];
    let root = '';
    try { root = await recDir(); } catch { return out; }
    const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    for (const d of fs.readdirSync(root)) {
      const md = path.join(root, d, 'mp4');
      if (!fs.existsSync(md)) continue;
      const parts = fs.readdirSync(md).filter((x) => /^\d+\.mp4$/.test(x)).sort().map((x) => ({ file: path.join(md, x), start: Number(x.split('.')[0]) }));
      // separa em sessões (celular ficou desligado mais de 2 min = outra gravação)
      const sessions: Array<typeof parts> = [];
      for (const p of parts) {
        const last = sessions[sessions.length - 1];
        const prev = last?.[last.length - 1];
        if (!prev || p.start - prev.start > 7 * 60_000) sessions.push([p]);
        else last.push(p);
      }
      const name = cams.find((c) => c.id === d)?.name ?? d;
      for (const sess of sessions) {
        const files = sess.map((p) => p.file);
        const g = groupIndex(files);
        if (!g) continue;
        const end = sess[0].start + groupSeconds(g) * 1000;
        // só a ÚLTIMA sessão pode estar gravando
        const live = sess === sessions[sessions.length - 1] && [...segs.values()].some((x) => x.cam === d && Date.now() - x.lastAt < 30_000);
        out.push({ key: `cel~${d}~${sess[0].start}`, label: `📱 ${name} · ${hhmm(sess[0].start)}–${hhmm(end)} (jogo inteiro${live ? ', gravando' : ''})`, files, frags: g.frags.length, startedAt: sess[0].start, seconds: groupSeconds(g), growing: live, cam: d, name });
      }
    }
    return out;
  }
  /** /studio-media/c~celular~início~fragmentos → vídeo virtual do celular (true = tratou) */
  async function serveStudio(id: string, req: Parameters<typeof serveGroup>[0], res: Parameters<typeof serveGroup>[1]): Promise<boolean> {
    const m = /^c~([a-z0-9-]+)~(\d+)~(\d+)$/i.exec(id);
    if (!m) return false;
    const g = (await phoneGroups()).find((x) => x.key === `cel~${m[1]}~${m[2]}`);
    if (!g) { res.status(404).end(); return true; }
    serveGroup(req, res, g.files, Number(m[3]));
    return true;
  }

  return { onCel, cutPhones, recordingDirs, phoneGroups, serveStudio, list: () => cams.map((c) => ({ id: c.id, name: c.name, source: c.source, online: online(c.id) })) };
}
