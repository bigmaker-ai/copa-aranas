import type { Express } from 'express';
import { MARK, currentProgramScene, obsRaw } from './obs.js';

/**
 * VÍDEO DO YOUTUBE NA TRANSMISSÃO: cola o link no app → cena "[CA] Vídeo do YouTube" (tela cheia, com o
 * som do vídeo) ou do lado do jogo na tela dividida (fonte 'youtube'). Aceita youtu.be, watch?v=, shorts,
 * live e o tempo (&t=90 / t=1m30s). Vídeo com "incorporação desativada" pelo dono não toca fora do YouTube.
 */

const CENA = MARK + 'Vídeo do YouTube';
export const YT_FONTE = MARK + 'YouTube (vídeo)';

export function linkYoutube(raw: string): { id: string; start: number } | null {
  const s = String(raw || '').trim();
  const m = s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/live\/|\/embed\/)([\w-]{11})/) ?? s.match(/^([\w-]{11})$/);
  if (!m) return null;
  const t = s.match(/[?&](?:t|start)=([\dhms]+)/)?.[1] ?? '';
  let start = 0;
  if (/^\d+$/.test(t)) start = Number(t);
  else if (t) for (const [, n, u] of t.matchAll(/(\d+)([hms])/g)) start += Number(n) * (u === 'h' ? 3600 : u === 'm' ? 60 : 1);
  return { id: m[1], start };
}
export const urlEmbed = (v: { id: string; start: number }) =>
  `https://www.youtube.com/embed/${v.id}?autoplay=1&controls=0&rel=0&modestbranding=1&playsinline=1&iv_load_policy=3${v.start ? `&start=${v.start}` : ''}`;
/** só o vídeo, tela cheia, sem nada da página */
const CSS = 'body{margin:0;background:#000;overflow:hidden} .ytp-chrome-top,.ytp-pause-overlay,.ytp-watermark,.ytp-gradient-top,.ytp-show-cards-title{display:none !important}';

/** cria/atualiza a fonte do vídeo (usada na cena própria e na tela dividida) */
export async function fonteYoutube(v: { id: string; start: number }, onde: 'cena' | 'guardar', guardar?: (name: string, criar?: { inputKind: string; inputSettings: Record<string, unknown> }) => Promise<boolean>) {
  const obs = await obsRaw();
  const settings = { url: urlEmbed(v), width: 1920, height: 1080, fps: 30, reroute_audio: true, restart_when_active: true, shutdown: true, css: CSS };
  const ins = ((await obs.call('GetInputList')) as any).inputs.map((i: any) => i.inputName) as string[];
  if (onde === 'cena') {
    const scenes = ((await obs.call('GetSceneList')) as any).scenes.map((s: any) => s.sceneName) as string[];
    if (!scenes.includes(CENA)) await obs.call('CreateScene', { sceneName: CENA });
    if (!ins.includes(YT_FONTE)) await obs.call('CreateInput', { sceneName: CENA, inputName: YT_FONTE, inputKind: 'browser_source', inputSettings: settings as any });
    else {
      await obs.call('SetInputSettings', { inputName: YT_FONTE, inputSettings: settings as any, overlay: true });
      const its = ((await obs.call('GetSceneItemList', { sceneName: CENA })) as any).sceneItems as Array<{ sourceName: string }>;
      if (!its.some((i) => i.sourceName === YT_FONTE)) await obs.call('CreateSceneItem', { sceneName: CENA, sourceName: YT_FONTE });
    }
    // o som do vídeo vai pra transmissão (monitorar + sair)
    await obs.call('SetInputAudioMonitorType', { inputName: YT_FONTE, monitorType: 'OBS_MONITORING_TYPE_NONE' }).catch(() => {});
  } else {
    if (!ins.includes(YT_FONTE)) await guardar?.(YT_FONTE, { inputKind: 'browser_source', inputSettings: settings });
    else { await obs.call('SetInputSettings', { inputName: YT_FONTE, inputSettings: settings as any, overlay: true }); await guardar?.(YT_FONTE); }
  }
}

export function registerYoutubeTela(app: Express, deps: { liveScene: () => string; airLock?: () => Promise<string | null> }) {
  let atual: { id: string; start: number; link: string } | null = null;

  app.get('/api/ytela', async (_req, res) => {
    const prog = await currentProgramScene().catch(() => '');
    res.json({ ok: true, noAr: prog === CENA, link: atual?.link ?? '' });
  });
  /** { link } → põe o vídeo em tela cheia no ar */
  app.post('/api/ytela', async (req, res) => {
    const link = String(req.body?.link ?? atual?.link ?? '');
    const v = linkYoutube(link);
    if (!v) return res.json({ ok: false, error: 'link do YouTube inválido' });
    const lock = await deps.airLock?.().catch(() => null);
    if (lock) return res.json({ ok: false, error: lock });
    try {
      await fonteYoutube(v, 'cena');
      atual = { ...v, link };
      const obs = await obsRaw();
      await obs.call('SetCurrentProgramScene', { sceneName: CENA });
      res.json({ ok: true });
    } catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.post('/api/ytela/sair', async (_req, res) => {
    try {
      if ((await currentProgramScene()) === CENA) await (await obsRaw()).call('SetCurrentProgramScene', { sceneName: deps.liveScene() });
      res.json({ ok: true });
    } catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  return { link: () => atual?.link ?? '', set: (link: string) => { const v = linkYoutube(link); if (v) atual = { ...v, link }; return !!v; } };
}
