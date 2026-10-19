import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Express } from 'express';
import { obsRaw } from './obs.js';

/**
 * TRANSMISSÃO NO YOUTUBE — as transmissões são criadas ANTES no YouTube Studio (uma por jogo,
 * agendada) e ficam salvas aqui: o link e a chave de cada jogo.
 * Ao escolher o confronto (Jogo de hoje) — ou no botão — o sistema:
 *   1. coloca no OBS o servidor + a chave daquele jogo
 *   2. começa a mandar o sinal (o YouTube recebe na pré-visualização)
 *   3. abre no navegador a sala de controle daquela transmissão (YouTube Studio)
 * e você só clica em "Transmitir ao vivo". Nunca mexe numa transmissão que já está no ar, e
 * gravar continua independente (transmitir não para a gravação do OBS).
 */

const CFG_FILE = path.resolve(process.cwd(), 'youtube.json');
const YT_SERVER = 'rtmp://a.rtmp.youtube.com/live2';
interface Game { link: string; videoId: string; key: string; title?: string; savedAt: number }
interface Cfg { auto: boolean; server: string; defaultKey: string; games: Record<string, Game> }

/** link do YouTube (Studio, /live/, watch?v=, youtu.be) → id do vídeo */
export function videoIdOf(link: string): string {
  const s = String(link || '').trim();
  const m =
    /studio\.youtube\.com\/video\/([\w-]{6,})/.exec(s) ??
    /youtube\.com\/live\/([\w-]{6,})/.exec(s) ??
    /[?&]v=([\w-]{6,})/.exec(s) ??
    /youtu\.be\/([\w-]{6,})/.exec(s) ??
    /^([\w-]{11})$/.exec(s);
  return m?.[1] ?? '';
}
const studioUrl = (id: string) => `https://studio.youtube.com/video/${id}/livestreaming`;
const mask = (k: string) => (k ? `••••${k.slice(-4)}` : '');

export function registerYoutube(app: Express, deps: { currentMatchId: () => number | null }) {
  let cfg: Cfg = { auto: true, server: YT_SERVER, defaultKey: '', games: {} };
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) }; } catch { /* nada salvo ainda */ }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));
  let last = { at: 0, msg: '', ok: true };
  const note = (ok: boolean, msg: string) => { last = { at: Date.now(), msg, ok }; console.log(`[youtube] ${msg}`); };

  function openBrowser(url: string) {
    // abre no navegador padrão do PC da transmissão
    spawn('cmd.exe', ['/c', 'start', '', url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
  }

  async function startFor(id: number | null, opts: { open?: boolean } = {}): Promise<{ ok: boolean; error?: string; url?: string }> {
    if (!id) return { ok: false, error: 'escolha antes o jogo de hoje (Preparar → Jogo de hoje)' };
    const g = cfg.games[String(id)];
    const key = g?.key || cfg.defaultKey;
    if (!key) return { ok: false, error: 'esse jogo ainda não tem a chave da transmissão salva (cartão 📺 Transmissão no YouTube)' };
    try {
      const obs = await obsRaw();
      const st = (await obs.call('GetStreamStatus')) as { outputActive: boolean };
      // já está transmitindo: não mexe (trocar a chave derrubaria a live)
      if (st.outputActive) {
        if (g?.videoId && opts.open !== false) openBrowser(studioUrl(g.videoId));
        note(true, 'o OBS já estava transmitindo — não mexi');
        return { ok: true, url: g?.videoId ? studioUrl(g.videoId) : undefined };
      }
      await obs.call('SetStreamServiceSettings', { streamServiceType: 'rtmp_custom', streamServiceSettings: { server: cfg.server || YT_SERVER, key, use_auth: false } as any });
      await obs.call('StartStream');
      const url = g?.videoId ? studioUrl(g.videoId) : 'https://studio.youtube.com/channel/UC/livestreaming';
      if (opts.open !== false) openBrowser(url);
      note(true, `transmissão iniciada no OBS${g?.title ? ` (${g.title})` : ''} — falta clicar em "Transmitir ao vivo" no YouTube`);
      return { ok: true, url };
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      note(false, `não deu pra iniciar: ${msg}`);
      return { ok: false, error: msg };
    }
  }

  /** escolheu o confronto no "Jogo de hoje" → se estiver no automático e o jogo tiver chave, já inicia */
  function onMatch(id: number) {
    if (!cfg.auto) return;
    if (!cfg.games[String(id)]?.key && !cfg.defaultKey) return;
    void startFor(id);
  }

  app.get('/api/youtube', async (_req, res) => {
    let streaming = false, reconnecting = false;
    try {
      const s = (await (await obsRaw()).call('GetStreamStatus')) as { outputActive: boolean; outputReconnecting: boolean };
      streaming = s.outputActive; reconnecting = s.outputReconnecting;
    } catch { /* OBS fora */ }
    const games: Record<string, Omit<Game, 'key'> & { keyMask: string; hasKey: boolean; studio: string }> = {};
    for (const [id, g] of Object.entries(cfg.games)) games[id] = { link: g.link, videoId: g.videoId, title: g.title, savedAt: g.savedAt, keyMask: mask(g.key), hasKey: !!g.key, studio: g.videoId ? studioUrl(g.videoId) : '' };
    res.json({ ok: true, auto: cfg.auto, server: cfg.server, defaultKeyMask: mask(cfg.defaultKey), games, current: deps.currentMatchId(), streaming, reconnecting, last });
  });
  /** salva o link e/ou a chave de um jogo (chave vazia = mantém a que já estava) */
  app.post('/api/youtube/game', (req, res) => {
    const id = String(Number(req.body?.id) || '');
    if (!id) return res.json({ ok: false, error: 'jogo inválido' });
    const cur = cfg.games[id] ?? { link: '', videoId: '', key: '', savedAt: 0 };
    const link = typeof req.body?.link === 'string' ? req.body.link.trim() : cur.link;
    const videoId = link ? videoIdOf(link) : '';
    if (link && !videoId) return res.json({ ok: false, error: 'não reconheci o link — cole o link da transmissão (ex.: https://youtube.com/live/… ou https://studio.youtube.com/video/…)' });
    const key = typeof req.body?.key === 'string' && req.body.key.trim() ? req.body.key.trim() : cur.key;
    cfg.games[id] = { link, videoId, key, title: typeof req.body?.title === 'string' ? req.body.title : cur.title, savedAt: Date.now() };
    save();
    res.json({ ok: true, videoId, keyMask: mask(key) });
  });
  app.post('/api/youtube/game/:id/delete', (req, res) => { delete cfg.games[String(req.params.id)]; save(); res.json({ ok: true }); });
  app.post('/api/youtube/cfg', (req, res) => {
    if (typeof req.body?.auto === 'boolean') cfg.auto = req.body.auto;
    if (typeof req.body?.defaultKey === 'string') cfg.defaultKey = req.body.defaultKey.trim();
    if (typeof req.body?.server === 'string' && req.body.server.trim()) cfg.server = req.body.server.trim();
    save();
    res.json({ ok: true });
  });
  app.post('/api/youtube/start', async (req, res) => res.json(await startFor(Number(req.body?.id) || deps.currentMatchId())));
  app.post('/api/youtube/stop', async (_req, res) => {
    try { await (await obsRaw()).call('StopStream'); note(true, 'transmissão parada no OBS'); res.json({ ok: true }); } catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.post('/api/youtube/open', (req, res) => {
    const g = cfg.games[String(Number(req.body?.id) || deps.currentMatchId() || '')];
    if (!g?.videoId) return res.json({ ok: false, error: 'esse jogo não tem o link da transmissão salvo' });
    openBrowser(studioUrl(g.videoId));
    res.json({ ok: true });
  });

  return {
    onMatch,
    /** id do vídeo da transmissão do jogo de agora ('' = link não salvo) */
    videoIdAtual: () => cfg.games[String(deps.currentMatchId())]?.videoId ?? '',
  };
}
