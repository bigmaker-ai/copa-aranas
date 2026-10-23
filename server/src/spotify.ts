import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';

/**
 * SPOTIFY nas MÚSICAS DO JOGO (só no PC — hino e música da Copa continuam pelo OBS).
 * Controla o app do Spotify INSTALADO no PC da transmissão:
 *  - CONECTADO (API oficial, precisa de Spotify Premium): toca a playlist escolhida embaralhada,
 *    pausa, próxima, volume e mostra a música atual. Conexão feita uma vez pelo painel (o próprio
 *    operador faz o login no site do Spotify; o sistema guarda só a "chave de renovação" em spotify.json).
 *  - SEM CONEXÃO: teclas de mídia do Windows (tocar/pausar/próxima no que estiver no Spotify) e o
 *    nome da música pelo título da janela.
 * O som sai pelas caixas do PC (não passa pelo OBS) — com o "Áudio do desktop" mudo no OBS, não vai pra live.
 */

const CFG = path.resolve(process.cwd(), 'spotify.json');
const REDIRECT = (port: number) => `http://127.0.0.1:${port}/spotify/callback`;
const SCOPES = 'user-read-playback-state user-modify-playback-state user-read-currently-playing';
const EXE = path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'Spotify', 'Spotify.exe');

interface Cfg { clientId: string; refresh: string; playlist: string }
const load = (): Cfg => { try { return { clientId: '', refresh: '', playlist: '', ...JSON.parse(fs.readFileSync(CFG, 'utf8')) }; } catch { return { clientId: '', refresh: '', playlist: '' }; } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** link/URI de playlist → "spotify:playlist:ID" */
export function playlistUri(s: string): string {
  const m = /playlist[/:]([A-Za-z0-9]{10,})/.exec(String(s ?? ''));
  return m ? `spotify:playlist:${m[1]}` : '';
}

export interface SpNow { title: string; artist: string; pos: number; dur: number; playing: boolean }

export function registerSpotify(app: Express, port: number) {
  let cfg = load();
  const save = () => fs.writeFileSync(CFG, JSON.stringify(cfg, null, 1));
  let token = '';
  let tokenExp = 0;
  let pkce: { verifier: string; state: string } | null = null;

  /* ── conexão (PKCE: sem senha no sistema; o operador faz o login no site do Spotify) ── */
  app.get('/spotify/login', (_req, res) => {
    if (!cfg.clientId) return res.status(400).send('Cole o Client ID no painel primeiro.');
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    pkce = { verifier, state: crypto.randomBytes(12).toString('hex') };
    const q = new URLSearchParams({ client_id: cfg.clientId, response_type: 'code', redirect_uri: REDIRECT(port), scope: SCOPES, code_challenge_method: 'S256', code_challenge: challenge, state: pkce.state });
    res.redirect(`https://accounts.spotify.com/authorize?${q}`);
  });
  app.get('/spotify/callback', async (req, res) => {
    const code = String(req.query.code ?? '');
    if (!pkce || req.query.state !== pkce.state || !code) return res.send(page('⚠ Não deu pra conectar', String(req.query.error ?? 'tente de novo pelo painel')));
    const r = await tokenReq({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT(port), client_id: cfg.clientId, code_verifier: pkce.verifier });
    pkce = null;
    if (!r.ok) return res.send(page('⚠ Não deu pra conectar', r.error));
    res.send(page('✔ Spotify conectado', 'Pode fechar esta aba. As músicas do jogo agora tocam pelo Spotify.'));
  });
  const page = (t: string, m: string) => `<!doctype html><meta charset="utf-8"><body style="background:#090c0b;color:#edf3ef;font:16px system-ui;padding:40px"><h2>${t}</h2><p>${m.replace(/</g, '&lt;')}</p>`;

  async function tokenReq(body: Record<string, string>): Promise<{ ok: boolean; error: string }> {
    try {
      const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
      const j = (await r.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; error?: string };
      if (!j.access_token) return { ok: false, error: j.error_description || j.error || `erro ${r.status}` };
      token = j.access_token;
      tokenExp = Date.now() + ((j.expires_in ?? 3600) - 60) * 1000;
      if (j.refresh_token) { cfg.refresh = j.refresh_token; save(); }
      return { ok: true, error: '' };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  }
  async function auth(): Promise<string> {
    if (token && Date.now() < tokenExp) return token;
    if (!cfg.clientId || !cfg.refresh) return '';
    const r = await tokenReq({ grant_type: 'refresh_token', refresh_token: cfg.refresh, client_id: cfg.clientId });
    if (!r.ok && /invalid_grant|revoked/i.test(r.error)) { cfg.refresh = ''; save(); }
    return r.ok ? token : '';
  }
  async function api(method: string, p: string, body?: unknown): Promise<{ status: number; json: any }> {
    const t = await auth();
    if (!t) return { status: 401, json: null };
    const r = await fetch(`https://api.spotify.com/v1${p}`, { method, headers: { Authorization: `Bearer ${t}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let json: any = null;
    try { json = await r.json(); } catch { /* 204 */ }
    return { status: r.status, json };
  }

  /* ── app do Spotify no PC ── */
  /** roda um comando SEM travar o servidor: com spawnSync o tasklist /V (1–3 s) parava TUDO (WS, replay,
   *  telas) a cada consulta da aba Música (1×/s por celular) */
  const sh = (cmd: string, args: string[], ms = 8000) => new Promise<string>((ok) => {
    let out = '';
    try {
      const p = spawn(cmd, args, { windowsHide: true });
      const t = setTimeout(() => { try { p.kill(); } catch { /* */ } }, ms);
      p.stdout?.on('data', (b) => { out += String(b); });
      p.on('close', () => { clearTimeout(t); ok(out); });
      p.on('error', () => { clearTimeout(t); ok(out); });
    } catch { ok(out); }
  });
  let runC = { at: 0, v: false };
  const running = async (fresh = false): Promise<boolean> => {
    if (!fresh && Date.now() - runC.at < 3000) return runC.v;
    const v = /Spotify\.exe/i.test(await sh('tasklist', ['/FI', 'IMAGENAME eq Spotify.exe', '/NH']));
    runC = { at: Date.now(), v };
    return v;
  };
  async function abrir() {
    if (await running(true)) return;
    if (fs.existsSync(EXE)) spawn(EXE, ['--minimized'], { detached: true, stdio: 'ignore' }).unref();
    else spawn('cmd', ['/c', 'start', '', 'spotify:'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
  /** o aparelho = o app do Spotify DESTE PC */
  async function device(): Promise<string> {
    for (let i = 0; i < 12; i++) {
      const r = await api('GET', '/me/player/devices');
      const list = (r.json?.devices ?? []) as Array<{ id: string; name: string; type: string; is_active: boolean }>;
      const host = os.hostname().toLowerCase();
      const d = list.find((x) => x.name.toLowerCase() === host) ?? list.find((x) => x.type === 'Computer') ?? list.find((x) => x.is_active);
      if (d) return d.id;
      if (i === 0) await abrir();
      await sleep(1000);
    }
    return '';
  }

  /** teclas de mídia do Windows (modo sem conexão) */
  async function tecla(vk: number) {
    const ps = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, int e);' -Name K -Namespace W; [W.K]::keybd_event(${vk},0,1,0); [W.K]::keybd_event(${vk},0,3,0)`;
    await sh('powershell.exe', ['-NoProfile', '-Command', ps]);
    janC.at = 0; // o título muda (tocando/pausado)
  }
  const VK_PLAY_PAUSE = 0xb3, VK_NEXT = 0xb0;
  /** título da janela do Spotify: "Artista - Música" tocando; "Spotify…" parado (guardado 2 s: a aba Música consulta 1×/s) */
  let janC = { at: 0, v: '' };
  async function janela(fresh = false): Promise<string> {
    if (!fresh && Date.now() - janC.at < 2000) return janC.v;
    let v = '';
    const out = await sh('tasklist', ['/V', '/FI', 'IMAGENAME eq Spotify.exe', '/FO', 'CSV', '/NH']);
    for (const line of out.split(/\r?\n/)) {
      const t = line.split('","').pop()?.replace(/"$/, '') ?? '';
      if (t && t !== 'N/A' && !/^(GDI\+|Default IME|MSCTFIME|OleMainThreadWndName)/.test(t)) { v = t; break; }
    }
    janC = { at: Date.now(), v };
    return v;
  }

  const conectado = async () => !!(await auth());
  let ultima: { artist: string; title: string } | null = null;

  async function tocar(playlist: string): Promise<{ ok: boolean; error?: string }> {
    const uri = playlistUri(playlist || cfg.playlist);
    if (await conectado()) {
      if (!uri) return { ok: false, error: 'cole o link de uma playlist do Spotify' };
      const dev = await device();
      if (!dev) return { ok: false, error: 'o app do Spotify não apareceu neste PC — abra o Spotify e tente de novo' };
      await api('PUT', `/me/player/shuffle?state=true&device_id=${dev}`);
      const r = await api('PUT', `/me/player/play?device_id=${dev}`, { context_uri: uri });
      if (r.status === 403) return { ok: false, error: 'o Spotify precisa ser PREMIUM pra o sistema escolher a playlist' };
      if (r.status >= 300) return { ok: false, error: r.json?.error?.message ?? `Spotify: erro ${r.status}` };
      await sleep(400);
      await api('POST', `/me/player/next?device_id=${dev}`); // começa numa música sorteada (o shuffle vale a partir da 2ª)
      return { ok: true };
    }
    // sem conexão: só dá PLAY no que já está no Spotify (o operador deixa a playlist certa aberta)
    if (!(await running(true))) { await abrir(); await sleep(4000); }
    if (!/ - /.test(await janela(true))) await tecla(VK_PLAY_PAUSE);
    return { ok: true };
  }
  async function pausar(): Promise<void> {
    if (await conectado()) { await api('PUT', '/me/player/pause'); return; }
    if (/ - /.test(await janela(true))) await tecla(VK_PLAY_PAUSE);
  }
  async function continuar(): Promise<void> {
    if (await conectado()) { const dev = await device(); await api('PUT', `/me/player/play${dev ? `?device_id=${dev}` : ''}`); return; }
    if (!/ - /.test(await janela(true))) await tecla(VK_PLAY_PAUSE);
  }
  async function proxima(): Promise<void> {
    if (await conectado()) { await api('POST', '/me/player/next'); return; }
    await tecla(VK_NEXT);
  }
  async function volume(v: number): Promise<void> {
    if (await conectado()) await api('PUT', `/me/player/volume?volume_percent=${Math.round(Math.max(0, Math.min(1, v)) * 100)}`);
  }
  async function agora(): Promise<SpNow | null> {
    if (await conectado()) {
      const r = await api('GET', '/me/player/currently-playing');
      const it = r.json?.item;
      if (!it) return null;
      return { title: it.name, artist: (it.artists ?? []).map((a: { name: string }) => a.name).join(', '), pos: r.json.progress_ms ?? 0, dur: it.duration_ms ?? 0, playing: !!r.json.is_playing };
    }
    // tocando: "Artista - Música"; pausado: "Spotify Premium/Free" → mostra a última que tocou, pausada
    const t = await janela();
    const m = /^(.+?) - (.+)$/.exec(t);
    if (m) { ultima = { artist: m[1], title: m[2] }; return { ...ultima, pos: 0, dur: 0, playing: true }; }
    return (await running()) ?{ ...(ultima ?? { artist: 'Spotify', title: 'pausado' }), pos: 0, dur: 0, playing: false } : null;
  }

  /* ── rotas (painel) ── */
  app.get('/api/spotify', async (_req, res) => {
    res.json({ ok: true, instalado: fs.existsSync(EXE), aberto: await running(),clientId: cfg.clientId, conectado: await conectado(), playlist: cfg.playlist, redirect: REDIRECT(port) });
  });
  app.post('/api/spotify/cfg', (req, res) => {
    if (typeof req.body?.clientId === 'string') { const c = req.body.clientId.trim(); if (c !== cfg.clientId) { cfg.clientId = c; cfg.refresh = ''; token = ''; } }
    if (typeof req.body?.playlist === 'string') {
      const p = req.body.playlist.trim();
      if (p && !playlistUri(p)) return res.json({ ok: false, error: 'isso não parece um link de playlist do Spotify' });
      cfg.playlist = p;
    }
    save();
    res.json({ ok: true });
  });
  app.post('/api/spotify/desconectar', (_req, res) => { cfg.refresh = ''; token = ''; save(); res.json({ ok: true }); });

  return { tocar, pausar, continuar, proxima, volume, agora, conectado, playlist: () => cfg.playlist };
}
export type Spotify = ReturnType<typeof registerSpotify>;
