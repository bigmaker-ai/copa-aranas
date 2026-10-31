import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { MARK, obsRaw } from './obs.js';
import { pickFolder } from './pasta.js';
import { corrigir, dados, onPastaChange, pastaGeral } from './dados.js';
import type { Spotify } from './spotify.js';

/**
 * MÚSICA (aba Música do app da equipe) — três pastas:
 *  - HINO NACIONAL e MÚSICA DA COPA: tocam no OBS pela fonte "[CA] Música · transmissão" → vão pra
 *    LIVE (e saem nas caixas do PC também)
 *  - MÚSICAS DO JOGO (organização, intervalo…): tocam pela fonte "[CA] Música · só no PC", que o OBS
 *    só MONITORA (caixas do PC) — NUNCA vão pra transmissão (direitos autorais do YouTube)
 * As duas fontes ficam nas cenas do jogo, fora da tela (só o som). Começar uma música para a outra.
 * Músicas do jogo: tocam embaralhadas, uma atrás da outra.
 */

const CFG_FILE = path.resolve(process.cwd(), 'musica.json');
export const MUS_LIVE = MARK + 'Música · transmissão';
export const MUS_PC = MARK + 'Música · só no PC';
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac|wma|opus)$/i;
type Kind = 'hino' | 'copa' | 'jogo';
/** fonteJogo: as músicas do jogo vêm da PASTA (OBS, só no PC) ou do SPOTIFY (app no PC) */
interface Cfg { hino: string; copa: string; jogo: string; volLive: number; volPc: number; fonteJogo?: 'pasta' | 'spotify'; golSeg?: number; golArquivo?: string }

// pastas padrão = dentro da PASTA GERAL da Copa (dados.ts)
const padroes = () => ({
  hino: dados('07 - Músicas', '1 - Hino Nacional'),
  copa: dados('06 - Vinhetas transmissão', '01 - Música da copa', 'MUSICA DA COPA'),
  jogo: dados('07 - Músicas', '3 - Músicas do jogo'),
});
const DEFAULTS: Cfg = {
  ...padroes(),
  volLive: 0.8,
  volPc: 0.8,
};

export function registerMusica(app: Express, deps: { scenes: () => Promise<string[]>; spotify?: Spotify }) {
  let cfg: Cfg = { ...DEFAULTS };
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) }; } catch { /* padrão */ }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));
  // pasta salva que não existe neste PC (copiou o sistema pra outro PC) → a mesma dentro da pasta geral
  const ajustar = () => { const d = padroes(); for (const k of ['hino', 'copa', 'jogo'] as const) cfg[k] = corrigir(cfg[k], d[k]); };
  ajustar();
  onPastaChange(() => { const d = padroes(); for (const k of ['hino', 'copa', 'jogo'] as const) cfg[k] = d[k]; save(); });
  // 1ª vez: cria as pastas do hino e das músicas do jogo (é só soltar os arquivos lá)
  for (const k of ['hino', 'jogo'] as const) { try { if (!fs.existsSync(cfg[k]) && cfg[k] === padroes()[k]) fs.mkdirSync(cfg[k], { recursive: true }); } catch { /* */ } }

  const files = (k: Kind) => {
    try { return fs.readdirSync(cfg[k]).filter((f) => AUDIO.test(f)).sort((a, b) => a.localeCompare(b, 'pt')); } catch { return []; }
  };

  /* ── OBS: as duas fontes nas cenas do jogo (fora da tela, só o som) ── */
  async function setup(apply: boolean): Promise<string[]> {
    const notes: string[] = [];
    try {
      const obs = await obsRaw();
      const names = ((await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string }> }).inputs.map((i) => i.inputName);
      const scenes = await deps.scenes();
      if (!scenes.length) return notes;
      for (const [src, mon] of [[MUS_LIVE, 'OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT'], [MUS_PC, 'OBS_MONITORING_TYPE_MONITOR_ONLY']] as const) {
        for (const sc of scenes) {
          const items = ((await obs.call('GetSceneItemList', { sceneName: sc })) as any).sceneItems as Array<{ sourceName: string }>;
          if (items.some((i) => i.sourceName === src)) continue;
          if (!apply) { notes.push(`pôr a fonte de música "${src}" na cena "${sc}"`); continue; }
          let id: number;
          if (names.includes(src)) id = ((await obs.call('CreateSceneItem', { sceneName: sc, sourceName: src })) as any).sceneItemId;
          else {
            id = ((await obs.call('CreateInput', { sceneName: sc, inputName: src, inputKind: 'ffmpeg_source', inputSettings: { is_local_file: true, looping: false, restart_on_activate: false, close_when_inactive: false } as any })) as any).sceneItemId;
            names.push(src);
          }
          await obs.call('SetSceneItemTransform', { sceneName: sc, sceneItemId: id, sceneItemTransform: { positionX: -400, positionY: -400, boundsType: 'OBS_BOUNDS_STRETCH', boundsWidth: 2, boundsHeight: 2, alignment: 5 } as any }).catch(() => {});
        }
        if (apply && names.includes(src)) {
          await obs.call('SetInputAudioMonitorType', { inputName: src, monitorType: mon }).catch(() => {});
          await obs.call('SetInputMute', { inputName: src, inputMuted: false }).catch(() => {});
        }
      }
      if (apply) {
        await obs.call('SetInputVolume', { inputName: MUS_LIVE, inputVolumeMul: cfg.volLive }).catch(() => {});
        await obs.call('SetInputVolume', { inputName: MUS_PC, inputVolumeMul: cfg.volPc }).catch(() => {});
        notes.push('música conferida (hino/copa vão pra live; músicas do jogo só no PC)');
      }
    } catch (e) {
      notes.push(`⚠ música: ${String((e as Error)?.message ?? e)}`);
    }
    return notes;
  }

  /* ── tocar ── */
  let now: { kind: Kind; file: string; src: string } | null = null;
  let queue: string[] = []; // músicas do jogo que faltam (embaralhadas)
  async function playFile(kind: Kind, file: string) {
    const obs = await obsRaw();
    await setup(true);
    const src = kind === 'jogo' ? MUS_PC : MUS_LIVE;
    const other = kind === 'jogo' ? MUS_LIVE : MUS_PC;
    await obs.call('TriggerMediaInputAction', { inputName: other, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' }).catch(() => {});
    await obs.call('SetInputSettings', { inputName: src, inputSettings: { local_file: path.join(cfg[kind], file), is_local_file: true, looping: false } as any });
    await obs.call('TriggerMediaInputAction', { inputName: src, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' }).catch(() => {});
    now = { kind, file, src };
    console.log(`[musica] tocando (${kind === 'jogo' ? 'só no PC' : 'na transmissão'}): ${file}`);
  }
  const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const viaSpotify = () => cfg.fonteJogo === 'spotify' && !!deps.spotify;
  async function play(kind: Kind, file?: string): Promise<{ ok: boolean; error?: string }> {
    cancelaGol(); // outra música mandada pelo app: a trilha do gol não pode cortar ela depois
    // hino / música da Copa entrando: o Spotify pausa (não toca duas coisas juntas)
    if (kind !== 'jogo' && now?.src === 'spotify') { await deps.spotify!.pausar().catch(() => {}); now = null; }
    if (kind === 'jogo' && viaSpotify()) {
      await silence().catch(() => {});
      const r = await deps.spotify!.tocar('');
      if (r.ok) { now = { kind: 'jogo', file: 'Spotify', src: 'spotify' }; queue = []; console.log('[musica] músicas do jogo pelo Spotify'); }
      return r;
    }
    const list = files(kind);
    if (!list.length) return { ok: false, error: `a pasta ${kind === 'hino' ? 'do Hino Nacional' : kind === 'copa' ? 'da música da Copa' : 'das músicas do jogo'} está vazia — ponha os arquivos em: ${cfg[kind]}` };
    let f = file && list.includes(file) ? file : list[0];
    if (kind === 'jogo') {
      if (!file) { queue = shuffle([...list]); f = queue.shift()!; } else queue = shuffle(list.filter((x) => x !== f));
    }
    try { await playFile(kind, f); return { ok: true }; } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  }
  async function next() {
    if (now?.kind !== 'jogo') return { ok: false, error: 'só as músicas do jogo têm "próxima"' };
    if (now.src === 'spotify') { await deps.spotify!.proxima(); return { ok: true }; }
    if (!queue.length) queue = shuffle(files('jogo').filter((x) => x !== now?.file));
    const f = queue.shift();
    if (!f) return { ok: false, error: 'sem mais músicas' };
    await playFile('jogo', f);
    return { ok: true };
  }
  /**
   * SILÊNCIO: para as duas fontes E tira o arquivo delas. O OBS guarda a última música na fonte e,
   * quando abre de novo, começa a tocar sozinho — música só toca quando alguém manda pelo app.
   */
  async function silence(only?: string) {
    const obs = await obsRaw();
    for (const src of only ? [only] : [MUS_LIVE, MUS_PC]) {
      await obs.call('TriggerMediaInputAction', { inputName: src, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' }).catch(() => {});
      await obs.call('SetInputSettings', { inputName: src, inputSettings: { local_file: '' } as any }).catch(() => {});
    }
  }
  async function media(action: 'PAUSE' | 'PLAY' | 'STOP') {
    if (!now) { if (action === 'STOP') await silence().catch(() => {}); return { ok: true }; }
    if (now.src === 'spotify') {
      const sp = deps.spotify!;
      if (action === 'PAUSE') await sp.pausar();
      else if (action === 'PLAY') await sp.continuar();
      else { await sp.pausar(); now = null; }
      return { ok: true };
    }
    const obs = await obsRaw();
    if (action === 'STOP') { const src = now.src; now = null; queue = []; if (src === MUS_LIVE) cancelaGol(); await silence(src).catch(() => {}); return { ok: true }; }
    await obs.call('TriggerMediaInputAction', { inputName: now.src, mediaAction: `OBS_WEBSOCKET_MEDIA_INPUT_ACTION_${action}` }).catch(() => {});
    return { ok: true };
  }

  // acabou uma música do jogo → a próxima (a do hino/copa só para)
  let watching = false;
  let ouvindo = false; // o obs-websocket é um só (obsRaw): os avisos se registram UMA vez (antes, a cada reconexão
  // somava mais um → no fim de uma música do jogo o next() rodava N vezes e pulava músicas)
  /** acabou de conectar e ninguém mandou tocar: cala as fontes — menos a que está tocando há mais de 15 s
   *  (o SERVIDOR reiniciou no meio do hino; o OBS recém-aberto que toca a última música sozinho está no começo) */
  async function calaAoConectar() {
    const obs = await obsRaw();
    for (const src of [MUS_LIVE, MUS_PC]) {
      const m = (await obs.call('GetMediaInputStatus', { inputName: src }).catch(() => null)) as { mediaState?: string; mediaCursor?: number | null } | null;
      if (m?.mediaState === 'OBS_MEDIA_STATE_PLAYING' && (m.mediaCursor ?? 0) > 15_000) continue;
      await silence(src).catch(() => {});
    }
  }
  setInterval(async () => {
    if (watching) return;
    try {
      const obs = await obsRaw();
      watching = true;
      if (!ouvindo) {
        ouvindo = true;
        obs.on('MediaInputPlaybackEnded', (ev: any) => {
          if (ev?.inputName === MUS_PC && now?.kind === 'jogo') void next().catch(() => {});
          else if (ev?.inputName === MUS_LIVE && now?.src === MUS_LIVE) { now = null; cancelaGol(); void silence(MUS_LIVE).catch(() => {}); }
        });
        obs.on('ConnectionClosed', () => { watching = false; });
      }
      if (!now) void calaAoConectar().catch(() => {});
    } catch {
      watching = false;
    }
  }, 3000);

  /* ── TRILHA DO GOL: a música da Copa SÓ INSTRUMENTAL ([music]) na transmissão, por N segundos, e sai
     suave (o volume desce em ~3 s). Tocar de novo enquanto toca = já começa a sair. ── */
  let golAte = 0;
  let golT: ReturnType<typeof setTimeout> | null = null;
  let saindo = false;
  let golGen = 0; // muda a cada trilha nova / cancelamento: a saída suave antiga para no meio
  const arquivoGol = () => {
    const l = files('copa');
    if (cfg.golArquivo && l.includes(cfg.golArquivo)) return cfg.golArquivo;
    // a música própria do gol ("musica copa gollll.mp3") vem primeiro; senão a da Copa só instrumental
    return l.find((f) => /\bgo+l+\b/i.test(f)) ?? l.find((f) => /\[music\]/i.test(f) && /copa/i.test(f)) ?? l.find((f) => /\[music\]/i.test(f)) ?? l[0];
  };
  /** outra coisa assumiu a fonte da transmissão (hino, copa, stop, acabou sozinha): esquece a trilha do gol */
  function cancelaGol() {
    if (golT) { clearTimeout(golT); golT = null; }
    golAte = 0;
    golGen++;
  }
  async function saiSuave() {
    if (saindo) return;
    saindo = true;
    if (golT) { clearTimeout(golT); golT = null; }
    const gen = golGen;
    try {
      const obs = await obsRaw();
      for (let i = 1; i <= 24 && gen === golGen; i++) {
        await obs.call('SetInputVolume', { inputName: MUS_LIVE, inputVolumeMul: cfg.volLive * (1 - i / 24) ** 2 }).catch(() => {});
        await new Promise((r) => setTimeout(r, 120));
      }
      if (gen === golGen) {
        if (now?.src === MUS_LIVE) now = null;
        await silence(MUS_LIVE).catch(() => {});
      }
      // volume de volta ao atual (pode ter mudado durante a saída)
      await obs.call('SetInputVolume', { inputName: MUS_LIVE, inputVolumeMul: cfg.volLive }).catch(() => {});
    } finally {
      if (gen === golGen) golAte = 0;
      saindo = false;
    }
  }
  async function trilhaGol(): Promise<{ ok: boolean; error?: string; seg?: number; saindo?: boolean }> {
    // tocando OU já saindo (inclusive a saída automática do fim do tempo): o toque só faz sair
    if (golAte > Date.now() || saindo) { void saiSuave(); return { ok: true, saindo: true }; }
    const f = arquivoGol();
    if (!f) return { ok: false, error: `ponha a música da Copa (só a trilha, [music]) em: ${cfg.copa}` };
    try {
      if (now?.src === 'spotify') { await deps.spotify!.pausar().catch(() => {}); now = null; }
      cancelaGol();
      await playFile('copa', f); // o setup() do playFile já põe o volume da transmissão
      const seg = cfg.golSeg ?? 20;
      golAte = Date.now() + seg * 1000;
      golT = setTimeout(() => void saiSuave(), seg * 1000);
      return { ok: true, seg };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  }
  app.post('/api/musica/gol', async (_req, res) => res.json(await trilhaGol()));
  app.get('/api/musica/gol', (_req, res) => res.json({ ok: true, tocando: golAte > Date.now(), restaMs: Math.max(0, golAte - Date.now()), seg: cfg.golSeg ?? 20, arquivo: arquivoGol() ?? '' }));

  /* ── rotas ── */
  app.get('/api/musica', async (_req, res) => {
    let pos = 0, dur = 0, state = '';
    let desktopOn = false;
    try {
      const obs = await obsRaw();
      if (now && now.src !== 'spotify') {
        const m = (await obs.call('GetMediaInputStatus', { inputName: now.src })) as { mediaState: string; mediaCursor: number | null; mediaDuration: number | null };
        pos = m.mediaCursor ?? 0; dur = m.mediaDuration ?? 0; state = m.mediaState;
        if (state === 'OBS_MEDIA_STATE_ENDED' || state === 'OBS_MEDIA_STATE_STOPPED') { if (now.kind !== 'jogo') now = null; }
      }
      // áudio do desktop ligado no OBS: a música "só no PC" vazaria pra live pelas caixas
      const sp = (await obs.call('GetSpecialInputs')) as { desktop1?: string | null };
      if (sp.desktop1) desktopOn = !((await obs.call('GetInputMute', { inputName: sp.desktop1 })) as { inputMuted: boolean }).inputMuted;
    } catch { /* OBS fora */ }
    let nowOut = now ? { kind: now.kind, file: now.file, live: now.src === MUS_LIVE, pos, dur, paused: state === 'OBS_MEDIA_STATE_PAUSED', spotify: false } : null;
    if (now?.src === 'spotify') {
      const a = await deps.spotify!.agora().catch(() => null);
      nowOut = { kind: 'jogo', file: a ? `${a.artist} – ${a.title}` : 'Spotify', live: false, pos: a?.pos ?? 0, dur: a?.dur ?? 0, paused: a ? !a.playing : false, spotify: true };
    }
    res.json({
      ok: true,
      fonteJogo: viaSpotify() ? 'spotify' : 'pasta',
      spotifyPlaylist: deps.spotify?.playlist() ?? '',
      folders: { hino: cfg.hino, copa: cfg.copa, jogo: cfg.jogo },
      files: { hino: files('hino'), copa: files('copa'), jogo: files('jogo') },
      now: nowOut,
      queue: queue.length,
      vol: { live: cfg.volLive, pc: cfg.volPc },
      desktopOn,
    });
  });
  app.post('/api/musica/play', async (req, res) => {
    const k = (['hino', 'copa', 'jogo'] as const).find((x) => x === req.body?.kind);
    if (!k) return res.json({ ok: false, error: 'qual música?' });
    res.json(await play(k, typeof req.body?.file === 'string' ? req.body.file : undefined));
  });
  app.post('/api/musica/next', async (_req, res) => res.json(await next().catch((e) => ({ ok: false, error: String(e?.message ?? e) }))));
  app.post('/api/musica/pause', async (_req, res) => res.json(await media('PAUSE')));
  app.post('/api/musica/resume', async (_req, res) => res.json(await media('PLAY')));
  app.post('/api/musica/stop', async (_req, res) => res.json(await media('STOP')));
  app.post('/api/musica/volume', async (req, res) => {
    const v = Math.max(0, Math.min(1, Number(req.body?.value)));
    const which = req.body?.which === 'pc' ? 'pc' : 'live';
    if (which === 'pc') cfg.volPc = v; else cfg.volLive = v;
    save();
    try { await (await obsRaw()).call('SetInputVolume', { inputName: which === 'pc' ? MUS_PC : MUS_LIVE, inputVolumeMul: v }); } catch { /* */ }
    if (which === 'pc' && viaSpotify()) await deps.spotify!.volume(v).catch(() => {});
    res.json({ ok: true });
  });
  /** de onde vêm as músicas do jogo: pasta ou Spotify (+ link da playlist) */
  app.post('/api/musica/fonte', async (req, res) => {
    const f = req.body?.fonte === 'spotify' ? 'spotify' : 'pasta';
    if (f !== cfg.fonteJogo && now?.kind === 'jogo') await media('STOP').catch(() => {});
    cfg.fonteJogo = f;
    save();
    res.json({ ok: true });
  });
  app.post('/api/musica/cfg', (req, res) => {
    const gs = Number(req.body?.golSeg);
    if (Number.isFinite(gs) && gs >= 5 && gs <= 180) cfg.golSeg = Math.round(gs);
    for (const k of ['hino', 'copa', 'jogo'] as const) {
      const v = req.body?.[k];
      if (typeof v !== 'string' || !v.trim()) continue;
      const f = v.trim().replace(/^"|"$/g, '');
      if (!fs.existsSync(f)) return res.json({ ok: false, error: `pasta não encontrada: ${f}` });
      cfg[k] = f;
    }
    save();
    res.json({ ok: true });
  });
  /** abre a janela do Windows (no PC) pra escolher a pasta */
  app.post('/api/musica/pick', async (req, res) => {
    const k = (['hino', 'copa', 'jogo'] as const).find((x) => x === req.body?.kind);
    if (!k) return res.json({ ok: false, error: 'qual pasta?' });
    const title = k === 'hino' ? 'Pasta do Hino Nacional' : k === 'copa' ? 'Pasta da música da Copa' : 'Pasta das músicas do jogo';
    const r = await pickFolder(title, fs.existsSync(cfg[k]) ? cfg[k] : pastaGeral());
    if (r.ok && r.folder) { cfg[k] = r.folder; save(); }
    res.json(r);
  });

  return { setup };
}
