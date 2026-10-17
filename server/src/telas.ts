import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Express } from 'express';
import { MARK, currentProgramScene, obsBackLive, obsRaw } from './obs.js';
import { pickFolder } from './pasta.js';
import { dados } from './dados.js';

/**
 * TELAS DE PAUSA — "[CA] Intervalo" e "[CA] Começaremos em instantes".
 *  - Propagandas: os vídeos de uma pasta tocam um atrás do outro (o sistema troca o arquivo
 *    quando um acaba — não precisa de VLC). Sem vídeos, a tela mostra o design completo.
 *  - Por cima: a tela do overlay (?view=intervalo / ?view=inicio) com placar/confronto.
 *  - MUTE AUTOMÁTICO: entrou numa dessas cenas → os microfones/capturas são mutados (só fica o
 *    som das propagandas); saiu → volta SÓ o que o sistema mutou (o que já estava mudo continua).
 */

const CFG_FILE = path.resolve(process.cwd(), 'telas.json');
export const INTERVALO = MARK + 'Intervalo';
export const INICIO = MARK + 'Começaremos em instantes';
const BG = MARK + 'Tela fundo';
const ADS = MARK + 'Propagandas';
/** vídeo animado do "Começaremos em instantes" (em loop, por baixo dos cards de patrocinador) */
const VID_INICIO = MARK + 'Começaremos vídeo';
const videoInicio = () => dados('06 - Vinhetas transmissão', 'Começaremos em instantes.mp4');
/** pasta padrão dos vídeos de propaganda do intervalo (dentro da pasta geral) */
const adsPadrao = () => dados('10 - Propagandas intervalo');
const INFO: Record<string, string> = { [INTERVALO]: MARK + 'Tela intervalo', [INICIO]: MARK + 'Tela começaremos' };
const VIEW: Record<string, string> = { [INTERVALO]: 'intervalo', [INICIO]: 'inicio' };
const VIDEO = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;
/** fontes que não são "captura" (não mutar no automático) */
const NOT_CAPTURE = /^(ffmpeg_source|vlc_source|browser_source|image_source|color_source|text_|slideshow|scene|group|monitor_capture|window_capture|game_capture)/;

interface Cfg { adsFolder: string; autoMute: boolean; mute: string[] | null }

export function registerTelas(app: Express, deps: { overlayBase: string; liveScene: () => string; vinheta?: (to: string) => Promise<boolean>; voltar?: () => Promise<{ ok: boolean; error?: string }> }) {
  let cfg: Cfg = { adsFolder: '', autoMute: true, mute: null };
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) };
  } catch {
    /* padrão */
  }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));
  // sem pasta escolhida (ou de outro PC): a da pasta geral
  const adsDir = () => (cfg.adsFolder && fs.existsSync(cfg.adsFolder) ? cfg.adsFolder : adsPadrao());
  try { fs.mkdirSync(adsPadrao(), { recursive: true }); } catch { /* */ }
  const ads = () => {
    try {
      return adsDir() ? fs.readdirSync(adsDir()).filter((f) => VIDEO.test(f)).sort((a, b) => a.localeCompare(b, 'pt')).map((f) => path.join(adsDir(), f)) : [];
    } catch {
      return [];
    }
  };
  const ours = (scene: string) => scene === INTERVALO || scene === INICIO;

  /* ── montar no OBS (usa o que já existe, cria o que falta) ── */
  async function setup(apply: boolean): Promise<string[]> {
    const notes: string[] = [];
    try {
      const obs = await obsRaw();
      const V = (await obs.call('GetVideoSettings')) as { baseWidth: number; baseHeight: number };
      const full = { positionX: 0, positionY: 0, alignment: 5, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: V.baseWidth, boundsHeight: V.baseHeight, boundsAlignment: 0 };
      const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
      const inputs = () => obs.call('GetInputList').then((r) => (r as unknown as { inputs: Array<{ inputName: string }> }).inputs.map((i) => i.inputName));
      const hasAds = ads().length > 0;
      for (const sc of [INICIO, INTERVALO]) {
        const info = INFO[sc];
        // Começaremos com o vídeo animado: a página só põe os cards de patrocinador passando por cima
        const comVideo = sc === INICIO && fs.existsSync(videoInicio());
        const url = comVideo ? `${deps.overlayBase}/?view=inicio&video=1` : `${deps.overlayBase}/?view=${VIEW[sc]}&ads=${hasAds ? 1 : 0}`;
        if (!scenes.includes(sc)) {
          if (!apply) { notes.push(`criar a cena "${sc}" (propagandas + placar, mic mutado)`); continue; }
          await obs.call('CreateScene', { sceneName: sc });
          notes.push(`cena "${sc}" criada`);
        }
        if (!apply) continue;
        const items = ((await obs.call('GetSceneItemList', { sceneName: sc })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
        const now = await inputs();
        const put = async (name: string, kind: string, settings: Record<string, unknown>) => {
          const it = items.find((i) => i.sourceName === name);
          if (it) return it.sceneItemId;
          if (now.includes(name)) return ((await obs.call('CreateSceneItem', { sceneName: sc, sourceName: name })) as any).sceneItemId as number;
          return ((await obs.call('CreateInput', { sceneName: sc, inputName: name, inputKind: kind, inputSettings: settings as any })) as any).sceneItemId as number;
        };
        const bg = await put(BG, 'color_source_v3', { color: 0xff0b120d, width: V.baseWidth, height: V.baseHeight });
        const ad = await put(ADS, 'ffmpeg_source', { is_local_file: true, looping: false, restart_on_activate: false, close_when_inactive: false });
        const inf = await put(info, 'browser_source', { url, width: V.baseWidth, height: V.baseHeight, shutdown: false, restart_when_active: false });
        let vid = -1;
        if (sc === INICIO) {
          vid = await put(VID_INICIO, 'ffmpeg_source', { is_local_file: true, local_file: videoInicio(), looping: true, restart_on_activate: true, close_when_inactive: false });
          await obs.call('SetInputSettings', { inputName: VID_INICIO, inputSettings: { local_file: videoInicio(), looping: true } as any }).catch(() => {});
          await obs.call('SetSceneItemEnabled', { sceneName: sc, sceneItemId: vid, sceneItemEnabled: comVideo }).catch(() => {});
        }
        await obs.call('SetInputSettings', { inputName: info, inputSettings: { url } as any }).catch(() => {});
        const ordem = vid >= 0 ? [bg, vid, ad, inf] : [bg, ad, inf];
        for (const [i, id] of ordem.entries()) await obs.call('SetSceneItemIndex', { sceneName: sc, sceneItemId: id, sceneItemIndex: i }).catch(() => {});
        for (const id of ordem) await obs.call('SetSceneItemTransform', { sceneName: sc, sceneItemId: id, sceneItemTransform: full as any }).catch(() => {});
        await obs.call('SetSceneItemEnabled', { sceneName: sc, sceneItemId: ad, sceneItemEnabled: hasAds && !comVideo }).catch(() => {});
      }
      if (apply && !notes.length) notes.push(`telas "${INICIO}" e "${INTERVALO}" conferidas`);
      if (!hasAds) notes.push(apply ? `(sem vídeo de propaganda: o intervalo mostra o design completo — ponha os vídeos em "${adsDir()}")` : '');
    } catch (e) {
      notes.push(`⚠ telas de intervalo: ${String((e as Error)?.message ?? e)}`);
    }
    return notes.filter(Boolean);
  }

  /* ── propagandas: uma atrás da outra ── */
  let idx = -1;
  let onAir = false;
  async function playNext() {
    const list = ads();
    if (!list.length) return;
    idx = (idx + 1) % list.length;
    const obs = await obsRaw();
    await obs.call('SetInputSettings', { inputName: ADS, inputSettings: { local_file: list[idx], is_local_file: true } as any });
    await obs.call('TriggerMediaInputAction', { inputName: ADS, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' }).catch(() => {});
  }

  /* ── mute automático ── */
  const mutedByUs = new Set<string>();
  async function captureInputs(): Promise<Array<{ name: string; kind: string; muted: boolean | null }>> {
    const obs = await obsRaw();
    const { inputs } = (await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string; inputKind: string }> };
    const out: Array<{ name: string; kind: string; muted: boolean | null }> = [];
    for (const i of inputs) {
      if (i.inputName === ADS) continue;
      let muted: boolean | null = null;
      try { muted = ((await obs.call('GetInputMute', { inputName: i.inputName })) as { inputMuted: boolean }).inputMuted; } catch { continue; } // sem áudio
      out.push({ name: i.inputName, kind: i.inputKind, muted });
    }
    return out;
  }
  const toMute = <T extends { name: string; kind: string }>(list: T[]): T[] =>
    cfg.mute ? list.filter((i) => cfg.mute!.includes(i.name)) : list.filter((i) => !NOT_CAPTURE.test(i.kind));
  async function muteAll() {
    if (!cfg.autoMute) return;
    const obs = await obsRaw();
    for (const i of toMute(await captureInputs())) {
      if (i.muted) continue; // já estava mudo: não é nosso
      await obs.call('SetInputMute', { inputName: i.name, inputMuted: true }).catch(() => {});
      mutedByUs.add(i.name);
    }
    if (mutedByUs.size) console.log(`[telas] mutado: ${[...mutedByUs].join(', ')}`);
  }
  async function restore() {
    if (!mutedByUs.size) return;
    const obs = await obsRaw();
    for (const name of mutedByUs) await obs.call('SetInputMute', { inputName: name, inputMuted: false }).catch(() => {});
    console.log(`[telas] áudio de volta: ${[...mutedByUs].join(', ')}`);
    mutedByUs.clear();
  }

  // vigia a cena no ar (qualquer jeito de trocar: botão do app, clique no OBS, atalho)
  let watching = false;
  setInterval(async () => {
    if (watching) return;
    try {
      const obs = await obsRaw();
      watching = true;
      obs.on('CurrentProgramSceneChanged', (ev: any) => {
        const name = String(ev?.sceneName ?? '');
        if (ours(name)) {
          if (!onAir) { onAir = true; playNext().catch(() => {}); }
          muteAll().catch(() => {});
        } else if (onAir) {
          onAir = false;
          restore().catch(() => {});
          obs.call('TriggerMediaInputAction', { inputName: ADS, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' }).catch(() => {});
        }
      });
      obs.on('MediaInputPlaybackEnded', (ev: any) => {
        if (ev?.inputName === ADS && onAir) playNext().catch(() => {});
      });
      obs.on('ConnectionClosed', () => { watching = false; });
      // já estava numa dessas cenas quando o servidor ligou
      const prog = await currentProgramScene();
      if (ours(prog) && !onAir) { onAir = true; muteAll().catch(() => {}); }
    } catch {
      watching = false;
    }
  }, 3000);

  /* ── rotas ── */
  app.get('/api/telas', async (_req, res) => {
    let inputs: Array<{ name: string; kind: string; muted: boolean | null; willMute: boolean }> = [];
    try {
      const list = await captureInputs();
      const set = new Set(toMute(list).map((i) => i.name));
      inputs = list.map((i) => ({ ...i, willMute: set.has(i.name) }));
    } catch {
      /* OBS fechado */
    }
    res.json({ ok: true, ...cfg, ads: ads().map((f) => path.basename(f)), onAir, mutedNow: [...mutedByUs], inputs });
  });
  app.post('/api/telas/cfg', async (req, res) => {
    const b = req.body ?? {};
    if (typeof b.adsFolder === 'string') {
      const f = b.adsFolder.trim().replace(/^"|"$/g, '');
      if (f && !fs.existsSync(f)) return res.json({ ok: false, error: 'pasta não encontrada' });
      cfg.adsFolder = f;
    }
    if (typeof b.autoMute === 'boolean') cfg.autoMute = b.autoMute;
    if (b.mute === null || Array.isArray(b.mute)) cfg.mute = b.mute;
    save();
    await setup(true).catch(() => {}); // atualiza as telas (com/sem propagandas)
    res.json({ ok: true });
  });
  app.post('/api/telas/pick', async (_req, res) => res.json(await pickFolder('Pasta dos vídeos de propaganda', cfg.adsFolder || process.cwd())));
  /** põe a tela no ar (com a transição do OBS) */
  app.post('/api/telas/air', async (req, res) => {
    try {
      const sc = req.body?.tela === 'intervalo' ? INTERVALO : INICIO;
      const obs = await obsRaw();
      const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
      if (!scenes.includes(sc)) await setup(true);
      // intervalo: entra com a vinheta "Show do intervalo" (card de um patrocinador sorteado)
      if (sc === INTERVALO && deps.vinheta) await deps.vinheta(sc);
      else await obs.call('SetCurrentProgramScene', { sceneName: sc });
      res.json({ ok: true });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
  app.post('/api/telas/back', async (_req, res) => res.json(deps.voltar ? await deps.voltar() : await obsBackLive()));

  return { setup };
}
