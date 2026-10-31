import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import type { OverlayState } from '@aranas/shared';
import { MARK, currentProgramScene, obsRaw } from './obs.js';
import * as tv from './meettv.js';

/**
 * BATE-PAPO / ENTREVISTA (antes do jogo, intervalo…): 2 ou 3 imagens juntas na cena "[CA] Bate-papo",
 * com o fundo animado e as molduras da tela dividida (overlay ?view=split&modo=bate).
 *  - imagens: 'atem' (comentaristas — a câmera da cena ao vivo), 'cel:<id>' (câmera de celular), 'meet' (Google Meet)
 *  - 2 imagens = lado a lado; 3 = a 1ª grande à esquerda + 2 menores à direita
 *  - GOOGLE MEET: captura da janela do Chrome (escolhida no app). 🎯 ENQUADRAR: foto da janela → acha o rosto
 *    (scripts/enquadrar.py, YuNet) → recorta 16:9 com a pessoa no centro (some a borda/os botões do Meet).
 *    "Seguir": re-enquadra sozinho a cada 6 s (só se a pessoa se mexeu de verdade).
 *  - MEET TV (o jeito fácil, meettv.ts): um Chrome só da transmissão entra na chamada; o app lista os NOMES
 *    de quem está lá e mostra o escolhido em tela cheia — sem fixar no Meet, sem recorte, sem janela pra escolher.
 */

const OUTER = MARK + 'Bate-papo';
const BG = MARK + 'Bate-papo fundo';
const TOP = MARK + 'Bate-papo molduras';
export const MEET = MARK + 'Google Meet';
/** o som do Chrome da TV (só ele — é outro processo do Chrome normal) */
const MEET_AUDIO = MARK + 'Áudio do Meet';
const SCRIPT = path.resolve(process.cwd(), '../scripts/enquadrar.py');
/** cena de APOIO (nunca vai ao ar): segura as fontes que só existiriam numa cena montada e desmontada
 *  (Meet, chat do YouTube). Sem ela, tirar a fonte da última cena fazia o OBS APAGAR a fonte. */
export const GUARDA = MARK + 'Fontes guardadas';
/** cria a fonte (se faltar) já dentro da cena de apoio, ou garante que ela esteja lá */
export async function guardarFonte(name: string, criar?: { inputKind: string; inputSettings: Record<string, unknown> }) {
  const obs = await obsRaw();
  const scenes = ((await obs.call('GetSceneList')) as any).scenes.map((s: any) => s.sceneName) as string[];
  if (!scenes.includes(GUARDA)) await obs.call('CreateScene', { sceneName: GUARDA });
  const ins = ((await obs.call('GetInputList')) as any).inputs.map((i: any) => i.inputName) as string[];
  if (!ins.includes(name)) {
    if (!criar) return false;
    await obs.call('CreateInput', { sceneName: GUARDA, inputName: name, inputKind: criar.inputKind, inputSettings: criar.inputSettings as any, sceneItemEnabled: false });
    return true;
  }
  const its = ((await obs.call('GetSceneItemList', { sceneName: GUARDA })) as any).sceneItems as Array<{ sourceName: string }>;
  if (!its.some((i) => i.sourceName === name)) await obs.call('CreateSceneItem', { sceneName: GUARDA, sourceName: name, sceneItemEnabled: false });
  return true;
}

type Rect = { x: number; y: number; w: number; h: number };
const DUO: Rect[] = [{ x: 50, y: 214, w: 890, h: 501 }, { x: 980, y: 214, w: 890, h: 501 }];
const TRIO: Rect[] = [{ x: 40, y: 208, w: 1180, h: 664 }, { x: 1260, y: 208, w: 600, h: 338 }, { x: 1260, y: 534, w: 600, h: 338 }];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function registerBatePapo(app: Express, deps: {
  overlayBase: string;
  liveScene: () => string;
  get: () => OverlayState;
  patch: (p: Partial<OverlayState>) => void;
  airLock?: () => Promise<string | null>;
  phones: () => Array<{ id: string; name: string; source: string; online: boolean }>;
}) {
  let fontesAtuais: string[] = [];
  let busy = false;
  let crop: { left: number; top: number; right: number; bottom: number } | null = null;
  let seguir = false;
  /** a fonte do Meet aponta pro Chrome da TV (aí não recorta nem enquadra: a página já mostra só a pessoa) */
  let modoTV = false;
  /** último corte da barra de título do Chrome da TV (já entra cortado, sem piscar) */
  let cropTV: Record<string, number> | null = null;

  async function camAtem(): Promise<string | null> {
    try {
      const obs = await obsRaw();
      const items = ((await obs.call('GetSceneItemList', { sceneName: deps.liveScene() })) as any).sceneItems as Array<{ sourceName: string; inputKind?: string }>;
      return items.find((i) => /dshow_input|decklink|av_capture|v4l2|ndi/.test(i.inputKind ?? ''))?.sourceName ?? null;
    } catch { return null; }
  }

  async function fonte(f: string): Promise<{ source?: string; error?: string }> {
    if (f === 'atem') { const s = await camAtem(); return s ? { source: s } : { error: 'não achei a câmera da ATEM na cena ao vivo' }; }
    if (f === 'meet') {
      const ins = ((await (await obsRaw()).call('GetInputList')) as any).inputs.map((i: any) => i.inputName) as string[];
      return ins.includes(MEET) ? { source: MEET } : { error: 'escolha a janela do Google Meet primeiro' };
    }
    const id = f.startsWith('cel:') ? f.slice(4) : '';
    const c = deps.phones().find((x) => x.id === id);
    if (!c) return { error: 'câmera de celular não encontrada' };
    if (!c.online) return { error: `a câmera de ${c.name} não está conectada` };
    return { source: c.source };
  }

  /** a cena com fundo e molduras (cria o que faltar) */
  async function garanteCena() {
    const obs = await obsRaw();
    const scenes = ((await obs.call('GetSceneList')) as any).scenes.map((s: any) => s.sceneName) as string[];
    const inputs = ((await obs.call('GetInputList')) as any).inputs.map((i: any) => i.inputName) as string[];
    if (!scenes.includes(OUTER)) await obs.call('CreateScene', { sceneName: OUTER });
    const items = async () => ((await obs.call('GetSceneItemList', { sceneName: OUTER })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
    for (const [name, layer] of [[BG, 'bg'], [TOP, 'top&modo=bate']] as const) {
      const st = { url: `${deps.overlayBase}/?view=split&layer=${layer}`, width: 1920, height: 1080, fps: 30, reroute_audio: false, shutdown: false, css: 'body{background:transparent;margin:0;overflow:hidden}' };
      if (!inputs.includes(name)) await obs.call('CreateInput', { sceneName: OUTER, inputName: name, inputKind: 'browser_source', inputSettings: st as any });
      else if (!(await items()).some((i) => i.sourceName === name)) await obs.call('CreateSceneItem', { sceneName: OUTER, sourceName: name });
    }
    return items;
  }

  async function montar(fs2: string[]): Promise<{ ok: boolean; error?: string }> {
    const lista = [...new Set(fs2)].slice(0, 3);
    if (lista.length < 2) return { ok: false, error: 'escolha 2 ou 3 imagens' };
    const lock = await deps.airLock?.().catch(() => null);
    if (lock) return { ok: false, error: lock };
    const srcs: string[] = [];
    for (const f of lista) { const r = await fonte(f); if (!r.source) return { ok: false, error: r.error }; srcs.push(r.source); }
    if (busy) return { ok: false, error: 'um instante — ainda montando' };
    busy = true;
    try {
      const obs = await obsRaw();
      if (lista.includes('meet')) await guardarFonte(MEET);
      const comAudio = lista.includes('meet') && modoTV && (await guardarFonte(MEET_AUDIO).catch(() => false));
      const items = await garanteCena();
      const rects = lista.length === 3 ? TRIO : DUO;
      // tira as imagens da vez anterior (fica fundo e molduras)
      for (const it of await items()) if (it.sourceName !== BG && it.sourceName !== TOP) await obs.call('RemoveSceneItem', { sceneName: OUTER, sceneItemId: it.sceneItemId });
      const ids: number[] = [];
      for (const [k, s] of srcs.entries()) {
        // entra ESCONDIDA e só aparece já no lugar (sem piscar no tamanho original)
        const id = ((await obs.call('CreateSceneItem', { sceneName: OUTER, sourceName: s, sceneItemEnabled: false })) as any).sceneItemId as number;
        const r = rects[k];
        const c = s === MEET && modoTV && cropTV ? cropTV : s === MEET && crop && !modoTV ? { cropLeft: crop.left, cropTop: crop.top, cropRight: crop.right, cropBottom: crop.bottom } : { cropLeft: 0, cropTop: 0, cropRight: 0, cropBottom: 0 };
        await obs.call('SetSceneItemTransform', {
          sceneName: OUTER, sceneItemId: id,
          sceneItemTransform: { ...c, positionX: r.x + r.w / 2, positionY: r.y + r.h / 2, alignment: 0, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsAlignment: 0, boundsWidth: r.w, boundsHeight: r.h } as any,
        });
        ids.push(id);
      }
      // ordem (de baixo pra cima): fundo · imagens · molduras
      const all = await items();
      const bgId = all.find((i) => i.sourceName === BG)!.sceneItemId;
      const topId = all.find((i) => i.sourceName === TOP)!.sceneItemId;
      await obs.call('SetSceneItemIndex', { sceneName: OUTER, sceneItemId: bgId, sceneItemIndex: 0 });
      await obs.call('SetSceneItemIndex', { sceneName: OUTER, sceneItemId: topId, sceneItemIndex: all.length - 1 });
      for (const id of ids) await obs.call('SetSceneItemEnabled', { sceneName: OUTER, sceneItemId: id, sceneItemEnabled: true });
      // a voz do convidado: o áudio do Chrome da TV só toca com o bate-papo no ar
      if (comAudio) await obs.call('CreateSceneItem', { sceneName: OUTER, sourceName: MEET_AUDIO, sceneItemEnabled: true });
      fontesAtuais = lista;
      deps.patch({ bate: { on: true, rects: rects.slice(0, lista.length), at: Date.now() } } as Partial<OverlayState>);
      if ((await currentProgramScene()) !== OUTER) await obs.call('SetCurrentProgramScene', { sceneName: OUTER });
      // o OBS só ENXERGA a janela do Meet com ela no ar: enquadra sozinho logo depois de entrar (se ainda não enquadrou)
      if (lista.includes('meet') && modoTV) setTimeout(() => { void cortaMolduraTV().catch(() => {}); }, 1200);
      if (lista.includes('meet') && !crop && !modoTV) setTimeout(() => { void enquadrar(false).then((x) => { if (!x.ok) console.log('[bate-papo] enquadrar:', x.error); }); }, 2000);
      console.log(`[bate-papo] no ar: ${lista.join(' + ')}`);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    } finally {
      busy = false;
    }
  }

  async function sair(): Promise<{ ok: boolean; error?: string }> {
    try {
      deps.patch({ bate: { on: false, rects: deps.get().bate?.rects ?? [], at: Date.now() } } as Partial<OverlayState>);
      await sleep(350);
      if ((await currentProgramScene()) === OUTER) await (await obsRaw()).call('SetCurrentProgramScene', { sceneName: deps.liveScene() });
      fontesAtuais = [];
      return { ok: true };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  }

  // alguém trocou de cena no OBS: o bate-papo saiu do ar
  setInterval(async () => {
    if (!deps.get().bate?.on || busy) return;
    const p = await currentProgramScene().catch(() => '');
    if (p && p !== OUTER) { fontesAtuais = []; deps.patch({ bate: { on: false, rects: deps.get().bate?.rects ?? [], at: Date.now() } } as Partial<OverlayState>); }
  }, 2000);

  /* ── GOOGLE MEET: escolher a janela + enquadrar no rosto ── */
  async function garanteMeet() {
    const obs = await obsRaw();
    void obs;
    // captura "Windows 10" (method 2): pega a janela do Chrome mesmo com aceleração de vídeo — guardada na cena de apoio
    await guardarFonte(MEET, { inputKind: 'window_capture', inputSettings: { method: 2, cursor: false, client_area: true } });
  }
  async function janelas(): Promise<Array<{ nome: string; valor: string }>> {
    await garanteMeet();
    const r = (await (await obsRaw()).call('GetInputPropertiesListPropertyItems', { inputName: MEET, propertyName: 'window' })) as any;
    const l = (r.propertyItems as Array<{ itemName: string; itemValue: string }>).filter((i) => i.itemValue).map((i) => ({ nome: i.itemName, valor: i.itemValue }));
    // o Meet primeiro
    return l.sort((a, b) => Number(/meet/i.test(b.nome)) - Number(/meet/i.test(a.nome)));
  }

  function detecta(img: string): Promise<{ w: number; h: number; faces: number[][]; error?: string }> {
    return new Promise((ok) => {
      const p = spawn('python', ['-W', 'ignore', SCRIPT, img], { windowsHide: true });
      let out = '';
      p.stdout.on('data', (b) => (out += b));
      p.on('exit', () => { try { ok(JSON.parse(out.trim().split('\n').pop() || '{}')); } catch { ok({ w: 0, h: 0, faces: [], error: 'o detector de rosto não respondeu' }); } });
      p.on('error', () => ok({ w: 0, h: 0, faces: [], error: 'Python não encontrado' }));
    });
  }

  /** recorte 16:9 com a pessoa no centro (cabeça e ombros); `suave` = só muda se mexeu bastante */
  async function enquadrar(suave = false): Promise<{ ok: boolean; error?: string; mudou?: boolean }> {
    const obs = await obsRaw();
    const ins = ((await obs.call('GetInputList')) as any).inputs.map((i: any) => i.inputName) as string[];
    if (!ins.includes(MEET)) return { ok: false, error: 'escolha a janela do Google Meet primeiro' };
    const tmp = path.join(os.tmpdir(), `copa-meet-${Date.now()}.png`);
    try {
      const shot = (await obs.call('GetSourceScreenshot', { sourceName: MEET, imageFormat: 'png' }).catch(() => null)) as { imageData: string } | null;
      if (!shot) return { ok: false, error: 'o OBS só enxerga o Meet com o bate-papo NO AR — ponha no ar que ele enquadra sozinho (ou toque 🎯 com ele no ar)' };
      fs.writeFileSync(tmp, Buffer.from(shot.imageData.split(',')[1], 'base64'));
      const d = await detecta(tmp);
      if (d.error) return { ok: false, error: d.error };
      if (!d.faces?.length || !d.w) return { ok: false, error: 'não achei o rosto da pessoa na janela do Meet (ela está com a câmera ligada e fixada?)' };
      // o maior rosto = o convidado (o "você" do Meet fica pequeno no canto)
      const [fx, fy, fw, fh] = d.faces.sort((a, b) => b[2] * b[3] - a[2] * a[3])[0];
      let cw = Math.min(d.w, fw * 4.2);
      let ch = (cw * 9) / 16;
      if (ch > d.h) { ch = d.h; cw = (ch * 16) / 9; }
      const left = Math.max(0, Math.min(d.w - cw, fx + fw / 2 - cw / 2));
      const top = Math.max(0, Math.min(d.h - ch, fy - fh * 0.9));
      const novo = { left: Math.round(left), top: Math.round(top), right: Math.round(d.w - left - cw), bottom: Math.round(d.h - top - ch) };
      if (suave && crop) {
        const mexeu = Math.abs(novo.left - crop.left) + Math.abs(novo.top - crop.top) + Math.abs(novo.right - crop.right) + Math.abs(novo.bottom - crop.bottom);
        if (mexeu < d.w * 0.08) return { ok: true, mudou: false };
      }
      crop = novo;
      // aplica no Meet que está na cena (se estiver)
      const its = ((await obs.call('GetSceneItemList', { sceneName: OUTER }).catch(() => ({ sceneItems: [] }))) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
      for (const it of its.filter((i) => i.sourceName === MEET)) {
        await obs.call('SetSceneItemTransform', { sceneName: OUTER, sceneItemId: it.sceneItemId, sceneItemTransform: { cropLeft: crop.left, cropTop: crop.top, cropRight: crop.right, cropBottom: crop.bottom } as any });
      }
      return { ok: true, mudou: true };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    } finally {
      try { fs.rmSync(tmp, { force: true }); } catch { /* */ }
    }
  }
  /** aponta a captura (vídeo + som) pro Chrome da TV — a janela tem título fixo, não precisa escolher */
  async function ligaTV() {
    await garanteMeet();
    const obs = await obsRaw();
    // priority 0 = acha pelo TÍTULO (o Chrome normal também é chrome.exe)
    await obs.call('SetInputSettings', { inputName: MEET, inputSettings: { window: tv.JANELA_OBS, priority: 0, method: 2, client_area: true } as any, overlay: true });
    await guardarFonte(MEET_AUDIO, { inputKind: 'wasapi_process_output_capture', inputSettings: { window: tv.JANELA_OBS, priority: 0 } })
      .then(async (ok) => { if (ok) await obs.call('SetInputSettings', { inputName: MEET_AUDIO, inputSettings: { window: tv.JANELA_OBS, priority: 0 } as any, overlay: true }); })
      .catch((e) => console.log('[bate-papo] áudio do Meet:', (e as Error)?.message));
    modoTV = true;
    crop = null;
    await cortaMolduraTV();
  }
  /** corta só a barra de título do Chrome da TV: captura (o OBS só sabe o tamanho com ela no ar) − área da página */
  async function cortaMolduraTV() {
    const obs = await obsRaw();
    const its = ((await obs.call('GetSceneItemList', { sceneName: OUTER }).catch(() => ({ sceneItems: [] }))) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
    const pg = await tv.areaPagina();
    for (const it of its.filter((i) => i.sourceName === MEET)) {
      const t = ((await obs.call('GetSceneItemTransform', { sceneName: OUTER, sceneItemId: it.sceneItemId })) as any).sceneItemTransform as { sourceWidth: number; sourceHeight: number };
      const sobraW = pg && t.sourceWidth ? Math.max(0, t.sourceWidth - pg.w) : 0;
      const sobraH = pg && t.sourceHeight ? Math.max(0, t.sourceHeight - pg.h) : 0;
      // sobra demais = não é a moldura (janela trocada/redimensionada): não corta
      const c = sobraH < 120 && sobraW < 60 ? { cropLeft: Math.floor(sobraW / 2), cropRight: Math.ceil(sobraW / 2), cropTop: sobraH, cropBottom: 0 } : { cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0 };
      if (pg && t.sourceWidth) cropTV = c;
      await obs.call('SetSceneItemTransform', { sceneName: OUTER, sceneItemId: it.sceneItemId, sceneItemTransform: c as any });
    }
  }
  // o servidor reiniciou com o Chrome da TV aberto: continua no modo TV
  void tv.estado().then((e) => { if (e.aberto) modoTV = true; }).catch(() => {});

  setInterval(() => { if (seguir && !modoTV && fontesAtuais.includes('meet') && deps.get().bate?.on) void enquadrar(true).catch(() => {}); }, 6000);

  /* ── rotas ── */
  app.get('/api/bate', (_req, res) => {
    res.json({
      ok: true, on: !!deps.get().bate?.on, fontes: fontesAtuais, seguir, enquadrado: !!crop,
      celulares: deps.phones().map((c) => ({ id: c.id, name: c.name, online: c.online })),
    });
  });
  app.post('/api/bate', async (req, res) => res.json(await montar(Array.isArray(req.body?.fontes) ? req.body.fontes.map(String) : [])));
  app.post('/api/bate/sair', async (_req, res) => res.json(await sair()));
  app.get('/api/bate/meet/janelas', async (_req, res) => {
    try { res.json({ ok: true, janelas: await janelas() }); } catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.post('/api/bate/meet/janela', async (req, res) => {
    try {
      await garanteMeet();
      await (await obsRaw()).call('SetInputSettings', { inputName: MEET, inputSettings: { window: String(req.body?.valor ?? ''), method: 2, client_area: true } as any, overlay: true });
      crop = null;
      modoTV = false;
      res.json({ ok: true });
    } catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.post('/api/bate/meet/enquadrar', async (_req, res) => res.json(await enquadrar(false)));
  app.post('/api/bate/meet/seguir', (req, res) => { seguir = !!req.body?.on; res.json({ ok: true, seguir }); });
  const erro = (e: unknown) => ({ ok: false, error: String((e as Error)?.message ?? e) });
  app.get('/api/bate/tv', async (_req, res) => res.json({ ok: true, modoTV, nome: tv.cfg().nome ?? tv.NOME_PADRAO, ...(await tv.estado()) }));
  app.post('/api/bate/tv/abrir', async (req, res) => {
    try {
      const r = await tv.abrir(String(req.body?.link ?? tv.cfg().link ?? ''));
      if (r.ok) await ligaTV();
      res.json(r);
    } catch (e) { res.json(erro(e)); }
  });
  app.post('/api/bate/tv/entrar', async (req, res) => res.json(await tv.entrar(req.body?.nome ? String(req.body.nome) : undefined)));
  app.post('/api/bate/tv/mostrar', async (req, res) => res.json(await tv.mostrar(req.body?.id ? String(req.body.id) : null)));
  app.post('/api/bate/tv/fechar', async (_req, res) => { modoTV = false; res.json(await tv.fechar()); });

  return { sair, on: () => !!deps.get().bate?.on };
}
