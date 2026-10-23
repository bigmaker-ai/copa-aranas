import type { Express } from 'express';
import type { OverlayState } from '@aranas/shared';
import { MARK, currentProgramScene, obsRaw } from './obs.js';

/**
 * TELA DIVIDIDA — o JOGO ao vivo de um lado e o DRONE (ou a câmera de um celular) do outro, num
 * fundo animado, com molduras/títulos e um card de patrocinador passando embaixo (overlay ?view=split).
 *  - entra com MOVIMENTO: o jogo está em tela cheia e encolhe pra esquerda enquanto a outra imagem
 *    desliza da direita; na saída, o contrário (igual à tela de patrocínio)
 *  - cena "[CA] Tela dividida" com uma cena INTERNA (no modo estúdio do OBS a cena do ar é uma cópia
 *    congelada, mas as cenas aninhadas animam)
 */

const OUTER = MARK + 'Tela dividida';
const INNER = MARK + 'Tela dividida · animação';
const BG = MARK + 'Dividida fundo';
const TOP = MARK + 'Dividida molduras';
const W = 1920, H = 1080;
/** janelas (px no canvas 1920×1080) — iguais às do overlay (SplitView) */
export const SPLIT_L = { x: 50, y: 214, w: 890, h: 501 };
export const SPLIT_R = { x: 980, y: 214, w: 890, h: 501 };
const FULL = { x: 0, y: 0, w: W, h: H };
const ANIM_MS = 750;
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Rect = { x: number; y: number; w: number; h: number };
const lerp = (a: Rect, b: Rect, t: number): Rect => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });
const tf = (r: Rect) => ({ positionX: r.x, positionY: r.y, alignment: 5, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: Math.max(2, r.w), boundsHeight: Math.max(2, r.h), boundsAlignment: 0 });

/** a tela dividida no ar agora (pros botões de VOLTAR saírem com a animação) */
export const divididaAtual: { on: () => boolean; sair: () => Promise<{ ok: boolean; error?: string }> } = { on: () => false, sair: async () => ({ ok: true }) };

export function registerDividida(
  app: Express,
  deps: {
    overlayBase: string;
    liveScene: () => string;
    get: () => OverlayState;
    patch: (p: Partial<OverlayState>) => void;
    /** fonte da outra imagem: 'drone' ou 'cel:<id>' → nome da fonte no OBS + título (ou erro) */
    fonte: (f: string) => Promise<{ source?: string; label?: string; error?: string }>;
    airLock?: () => Promise<string | null>;
  },
) {
  let on = false;
  let busy = false;
  let fonteAtual = '';
  let ids = { live: -1, src: -1 };
  let voltarPara = '';

  /** MONTAR TUDO: cria/confere a cena da tela dividida (fundo animado + molduras), sem imagens */
  async function setup(apply: boolean): Promise<string[]> {
    try {
      const obs = await obsRaw();
      const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
      const falta = !scenes.includes(OUTER) || !scenes.includes(INNER);
      if (!apply) return falta ? [`criar a cena "${OUTER}" (jogo + drone/celular/replay lado a lado)`] : [];
      await base();
      return [falta ? `cena "${OUTER}" criada` : `tela dividida conferida`];
    } catch (e) {
      return [`⚠ tela dividida: ${String((e as Error)?.message ?? e)}`];
    }
  }
  async function base() {
    const obs = await obsRaw();
    const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
    const inputs = ((await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string }> }).inputs.map((i) => i.inputName);
    if (!scenes.includes(INNER)) await obs.call('CreateScene', { sceneName: INNER });
    if (!scenes.includes(OUTER)) await obs.call('CreateScene', { sceneName: OUTER });
    const items = async (sc: string) => ((await obs.call('GetSceneItemList', { sceneName: sc })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
    if (!(await items(OUTER)).some((i) => i.sourceName === INNER)) await obs.call('CreateSceneItem', { sceneName: OUTER, sourceName: INNER });
    for (const [name, layer] of [[BG, 'bg'], [TOP, 'top']] as const) {
      const url = `${deps.overlayBase}/?view=split&layer=${layer}`;
      const st = { url, width: W, height: H, fps: 30, reroute_audio: false, shutdown: false, restart_when_active: false, css: 'body{background:transparent;margin:0;overflow:hidden}' };
      if (!inputs.includes(name)) await obs.call('CreateInput', { sceneName: INNER, inputName: name, inputKind: 'browser_source', inputSettings: st as any });
      else {
        await obs.call('SetInputSettings', { inputName: name, inputSettings: st as any, overlay: true });
        if (!(await items(INNER)).some((i) => i.sourceName === name)) await obs.call('CreateSceneItem', { sceneName: INNER, sourceName: name });
      }
    }
  }

  async function cena(source: string) {
    const obs = await obsRaw();
    const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((s) => s.sceneName);
    const inputs = ((await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string }> }).inputs.map((i) => i.inputName);
    if (!scenes.includes(INNER)) await obs.call('CreateScene', { sceneName: INNER });
    if (!scenes.includes(OUTER)) await obs.call('CreateScene', { sceneName: OUTER });
    const items = async (sc: string) => ((await obs.call('GetSceneItemList', { sceneName: sc })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
    if (!(await items(OUTER)).some((i) => i.sourceName === INNER)) await obs.call('CreateSceneItem', { sceneName: OUTER, sourceName: INNER });
    const browser = async (name: string, layer: string) => {
      const url = `${deps.overlayBase}/?view=split&layer=${layer}`;
      const st = { url, width: W, height: H, fps: 30, reroute_audio: false, shutdown: false, restart_when_active: false, css: 'body{background:transparent;margin:0;overflow:hidden}' };
      if (!inputs.includes(name)) await obs.call('CreateInput', { sceneName: INNER, inputName: name, inputKind: 'browser_source', inputSettings: st as any });
      else {
        await obs.call('SetInputSettings', { inputName: name, inputSettings: st as any, overlay: true });
        if (!(await items(INNER)).some((i) => i.sourceName === name)) await obs.call('CreateSceneItem', { sceneName: INNER, sourceName: name });
      }
    };
    await browser(BG, 'bg');
    await browser(TOP, 'top');
    // tira a outra imagem da vez anterior (o JOGO fica: trocar de fonte com a tela dividida no ar não pisca
    // o fundo) e põe a nova ESCONDIDA — ela nasce no canto com o tamanho original e apareceria no ar por
    // cima de tudo até o primeiro quadro da animação; entrar() mostra depois de posicionar
    const live = deps.liveScene();
    const antes = await items(INNER);
    for (const it of antes) if (it.sourceName !== BG && it.sourceName !== TOP && it.sourceName !== live) await obs.call('RemoveSceneItem', { sceneName: INNER, sceneItemId: it.sceneItemId });
    const jaTem = antes.find((i) => i.sourceName === live);
    ids.live = jaTem ? jaTem.sceneItemId : ((await obs.call('CreateSceneItem', { sceneName: INNER, sourceName: live, sceneItemEnabled: false })) as any).sceneItemId;
    ids.src = ((await obs.call('CreateSceneItem', { sceneName: INNER, sourceName: source, sceneItemEnabled: false })) as any).sceneItemId;
    // ordem (de baixo pra cima): fundo · jogo · outra imagem · molduras
    const all = await items(INNER);
    const order = [all.find((i) => i.sourceName === BG)!.sceneItemId, ids.live, ids.src, all.find((i) => i.sourceName === TOP)!.sceneItemId];
    for (const [i, id] of order.entries()) await obs.call('SetSceneItemIndex', { sceneName: INNER, sceneItemId: id, sceneItemIndex: i }).catch(() => {});
    for (const n of [BG, TOP]) {
      const id = all.find((i) => i.sourceName === n)!.sceneItemId;
      await obs.call('SetSceneItemTransform', { sceneName: INNER, sceneItemId: id, sceneItemTransform: tf(FULL) as any }).catch(() => {});
    }
  }

  async function quadro(e: number, saindo = false) {
    const obs = await obsRaw();
    // o jogo: tela cheia → janela da esquerda; a outra imagem: de fora (direita) → janela da direita
    const fora = { ...SPLIT_R, x: W + 40 };
    const live = lerp(FULL, SPLIT_L, e);
    const src = lerp(fora, SPLIT_R, e);
    void saindo;
    await obs.callBatch([
      { requestType: 'SetSceneItemTransform', requestData: { sceneName: INNER, sceneItemId: ids.live, sceneItemTransform: tf(live) } },
      { requestType: 'SetSceneItemTransform', requestData: { sceneName: INNER, sceneItemId: ids.src, sceneItemTransform: tf(src) } },
    ] as any);
  }
  async function anima(de: number, ate: number) {
    const t0 = Date.now();
    for (;;) {
      const k = Math.min(1, (Date.now() - t0) / ANIM_MS);
      await quadro(de + (ate - de) * ease(k));
      if (k >= 1) break;
      await sleep(12);
    }
  }

  async function entrar(f: string): Promise<{ ok: boolean; error?: string }> {
    if (busy) return { ok: false, error: 'um instante — ainda animando' };
    const lock = await deps.airLock?.().catch(() => null);
    if (lock) return { ok: false, error: lock };
    const fo = await deps.fonte(f);
    if (!fo.source) return { ok: false, error: fo.error ?? 'imagem não encontrada' };
    const live = deps.liveScene();
    if (!live) return { ok: false, error: 'escolha a cena ao vivo no painel (Preparar)' };
    busy = true;
    try {
      const obs = await obsRaw();
      if (on && fonteAtual !== f) { await anima(1, 0); on = false; }
      await cena(fo.source);
      await quadro(0);
      for (const id of [ids.live, ids.src]) await obs.call('SetSceneItemEnabled', { sceneName: INNER, sceneItemId: id, sceneItemEnabled: true }).catch(() => {});
      const prog = await currentProgramScene();
      if (prog !== OUTER) voltarPara = prog || live;
      deps.patch({ split: { on: true, label: fo.label ?? '', kind: f.startsWith('cel') ? 'cel' : 'drone', at: Date.now() } } as Partial<OverlayState>);
      await obs.call('SetCurrentProgramScene', { sceneName: OUTER });
      await sleep(250); // o OBS termina a transição (jogo em tela cheia nas duas = troca invisível)
      await anima(0, 1);
      on = true;
      fonteAtual = f;
      console.log(`[dividida] no ar: jogo + ${fo.label}`);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    } finally {
      busy = false;
    }
  }

  async function sair(): Promise<{ ok: boolean; error?: string }> {
    if (busy) return { ok: false, error: 'um instante — ainda animando' };
    busy = true;
    try {
      const obs = await obsRaw();
      deps.patch({ split: { ...(deps.get().split ?? { label: '', kind: 'drone', at: 0 }), on: false } } as Partial<OverlayState>);
      if (on) await anima(1, 0);
      on = false;
      fonteAtual = '';
      await obs.call('SetCurrentProgramScene', { sceneName: deps.liveScene() || voltarPara });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    } finally {
      busy = false;
    }
  }

  // alguém trocou a cena no OBS direto: a tela dividida não está mais no ar
  setInterval(async () => {
    if (!on || busy) return;
    const p = await currentProgramScene().catch(() => '');
    if (p && p !== OUTER) { on = false; fonteAtual = ''; deps.patch({ split: { ...(deps.get().split ?? { label: '', kind: 'drone', at: 0 }), on: false } } as Partial<OverlayState>); }
  }, 2000);

  app.get('/api/dividida', (_req, res) => res.json({ ok: true, on, fonte: fonteAtual }));
  /** { fonte: 'drone' | 'cel:<id>' } — de novo com a mesma fonte = sai */
  app.post('/api/dividida', async (req, res) => {
    const f = String(req.body?.fonte ?? '');
    if (on && fonteAtual === f) return res.json(await sair());
    res.json(await entrar(f));
  });
  app.post('/api/dividida/sair', async (_req, res) => res.json(await sair()));

  divididaAtual.on = () => on;
  divididaAtual.sair = sair;
  return { on: () => on, entrar, sair, fonte: () => fonteAtual, setup };
}
