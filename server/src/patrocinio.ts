import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import type { Express } from 'express';
import { Jimp } from 'jimp';
import { MARK, currentProgramScene, obsBackLive, obsRaw } from './obs.js';
import { norm, rosterOf, sim } from './match.js';
import type { OverlayState } from '@aranas/shared';
import { pickFolder } from './pasta.js';
import { dados, onPastaChange } from './dados.js';

/* frases do narrador: jogo PAROU (atendimento, jogador no chão…) / VOLTOU (bola rolando…) */
const RE_PAUSE =
  /\batendimento\b|\b(esta|ficou|caiu|caido|cai|segue) no chao\b|\bjogador (caido|no chao|sentindo|sentiu)\b|\bsentiu\b|\bca(i|im)bra\b|\bmaca\b|\bmedico\b|\bmassagista\b|\bfisioterapeuta\b|\bjogo (parado|paralisado|esta parado)\b|\bparalisad[oa]\b|\bparada (tecnica|pra hidratacao|para hidratacao)\b|\bhidratacao\b|\b(para|parou|paralisa|paralisou) o jogo\b/;
const RE_RESUME =
  /\bbola rolando\b|\brola a bola\b|\b(recomeca|recomecou|reinicia|reiniciou|retoma|retomou|retomado|volta|voltou) (o )?(jogo|partida|bola)\b|\b(ta|esta) valendo\b|\bjogo segue\b|\bsegue o jogo\b|\bbola em jogo\b|\bvoltou a rolar\b/;

/**
 * TELA DE PATROCÍNIO (estilo Cazé): o jogo ENCOLHE e entra na janela da arte do patrocinador,
 * a arte desliza por cima; no fim o jogo cresce de volta e o sistema volta pra cena de antes.
 *
 * - O operador só escolhe a PASTA das artes. Cada arte tem a janela do jogo num lugar/tamanho
 *   diferente: o sistema acha a janela verde de cada uma, deixa transparente e encaixa o jogo
 *   nela (dá pra ajustar fino arte por arte no painel).
 * - Tudo pelo WebSocket do OBS (não precisa criar transição "Move" na mão). A cena é
 *   "[CA] Patrocínio": fundo → a cena que estava no ar (aninhada) → arte A → arte B (por cima,
 *   com filtro de opacidade pra trocar de arte com fade).
 */

const CFG_FILE = path.resolve(process.cwd(), 'patrocinio.json');
const OUT_DIR = path.resolve(process.cwd(), 'patrocinio-artes');
const defaultFolder = () => dados('02 - Patrocinadores', 'artes lado tela');

export const PATRO_SCENE = MARK + 'Patrocínio';
/* a animação mora numa cena INTERNA: no modo estúdio com "duplicar cena", o OBS põe no ar uma
   CÓPIA congelada da cena de cima — mas cenas aninhadas não são copiadas, então a animação aparece */
const INNER = MARK + 'Patrocínio · animação';
const BG = MARK + 'Patrocínio fundo';
const ART_A = MARK + 'Patrocínio arte A';
const ART_B = MARK + 'Patrocínio arte B';
const FADE = MARK + 'opacidade';

/** retângulo em FRAÇÃO da tela (0..1) — não depende da resolução */
interface Rect { x: number; y: number; w: number; h: number }
interface Art {
  file: string; // nome do arquivo original
  out: string; // cópia com a janela transparente
  win: Rect | null; // janela detectada (fração da arte)
  fix: { x: number; y: number; w: number } | null; // ajuste manual do jogo (fração da tela)
  on: boolean; // entra no rodízio
  /** outros jeitos de falar a marca (o narrador / o Whisper) — separados por vírgula */
  aliases?: string;
}
interface Cfg {
  folder: string;
  arts: Art[];
  seconds: number;
  slideSeconds: number;
  animMs: number;
  next: number;
  /** 'auto' = a animação do sistema ("[CA] Patrocínio") · 'cena' = uma cena de patrocínio feita antes, no OBS */
  mode: 'auto' | 'cena';
  oldScene: string;
  /** patrocínio nas PARADAS do jogo (narrador + intervalo/fim/antes do jogo) */
  auto: { mode: 'off' | 'suggest' | 'auto'; gap: number; periods: boolean };
  /** o narrador falou a marca → a arte DELA: avisar / automático / desligado; e quanto tempo fica */
  mention: { mode: 'off' | 'suggest' | 'auto'; seconds: number };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lerp = (a: Rect, b: Rect, t: number): Rect => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

export function registerPatrocinio(app: Express, deps: { liveScene: () => string; period: () => string; get: () => OverlayState; /** takes do produto (tema do cinegrafista com o nome da marca) */ takesDe?: (marca: string) => Promise<string | null> }) {
  let cfg: Cfg = { folder: '', arts: [], seconds: 10, slideSeconds: 10, animMs: 800, next: 0, mode: 'auto', oldScene: '', auto: { mode: 'suggest', gap: 30, periods: true }, mention: { mode: 'suggest', seconds: 15 } };
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) };
    cfg.mention = Object.assign({ mode: 'suggest', seconds: 15 }, cfg.mention ?? {});
  } catch {
    /* primeira vez */
  }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));
  let work = { busy: false, done: 0, total: 0, error: '' };

  /* ── ARTES: acha a janela verde (ou já transparente) a partir do centro e deixa transparente ── */
  const isGreen = (r: number, g: number, b: number) => g > 110 && r < 120 && g - r > 45 && g - b > 20;
  async function processArt(src: string): Promise<{ out: string; win: Rect | null }> {
    const st = fs.statSync(src);
    const out = path.join(OUT_DIR, crypto.createHash('sha1').update(`${src}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 12) + '.png');
    const img = await Jimp.read(src);
    const { width: W, height: H, data } = img.bitmap;
    const hole = (p: number) => { const i = p * 4; return data[i + 3] < 16 || isGreen(data[i], data[i + 1], data[i + 2]); };
    let seed = -1;
    for (let r = 0; r < Math.min(W, H) / 2 && seed < 0; r += 4) {
      for (const [x, y] of [[W / 2 + r, H / 2], [W / 2 - r, H / 2], [W / 2, H / 2 + r], [W / 2, H / 2 - r]]) {
        const p = Math.floor(y) * W + Math.floor(x);
        if (hole(p)) { seed = p; break; }
      }
    }
    if (seed < 0) {
      await img.write(out as `${string}.png`);
      return { out, win: null };
    }
    const seen = new Uint8Array(W * H);
    const q = [seed];
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    while (q.length) {
      const p = q.pop()!;
      if (seen[p]) continue;
      seen[p] = 1;
      if (!hole(p)) continue;
      data[p * 4 + 3] = 0;
      const x = p % W, y = (p / W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x + 1 < W) q.push(p + 1); if (x > 0) q.push(p - 1); if (y + 1 < H) q.push(p + W); if (y > 0) q.push(p - W);
    }
    // borda: pixels esverdeados encostados na janela ficam semi-transparentes (sem fiozinho verde)
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const p = y * W + x, i = p * 4;
      if (data[i + 3] === 0) continue;
      const near = data[(p + 1) * 4 + 3] === 0 || data[(p - 1) * 4 + 3] === 0 || data[(p + W) * 4 + 3] === 0 || data[(p - W) * 4 + 3] === 0;
      if (near && isGreen(data[i], data[i + 1], data[i + 2])) data[i + 3] = 60;
    }
    await img.write(out as `${string}.png`);
    return { out, win: { x: x0 / W, y: y0 / H, w: (x1 - x0 + 1) / W, h: (y1 - y0 + 1) / H } };
  }

  async function loadFolder(folder: string) {
    const files = fs.readdirSync(folder).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort((a, b) => a.localeCompare(b, 'pt'));
    if (!files.length) throw new Error('nenhuma imagem (PNG/JPG) nessa pasta');
    fs.mkdirSync(OUT_DIR, { recursive: true });
    work = { busy: true, done: 0, total: files.length, error: '' };
    const prev = new Map(cfg.arts.map((a) => [a.file, a]));
    const arts: Art[] = [];
    for (const f of files) {
      const r = await processArt(path.join(folder, f));
      const old = cfg.folder === folder ? prev.get(f) : undefined;
      arts.push({ file: f, out: r.out, win: r.win, fix: old?.fix ?? null, on: old?.on ?? true });
      work.done++;
    }
    cfg = { ...cfg, folder, arts, next: 0 };
    save();
    // limpa cópias que não são mais usadas
    const keep = new Set(arts.map((a) => path.basename(a.out)));
    for (const f of fs.readdirSync(OUT_DIR)) if (!keep.has(f)) fs.rmSync(path.join(OUT_DIR, f), { force: true });
    work.busy = false;
    run(() => prime()).catch(() => {}); // a cena do OBS já mostra a arte
  }
  function startLoad(folder: string) {
    loadFolder(folder).catch((e) => { work = { ...work, busy: false, error: String(e?.message ?? e) }; });
  }
  // 1ª vez neste PC: já usa a pasta padrão das artes da Copa, se existir
  if ((!cfg.folder || !fs.existsSync(cfg.folder)) && fs.existsSync(defaultFolder())) startLoad(defaultFolder());
  // pasta já escolhida mas as cópias sumiram (PC novo / pasta limpa): refaz
  else if (cfg.folder && cfg.arts.some((a) => !fs.existsSync(a.out)) && fs.existsSync(cfg.folder)) startLoad(cfg.folder);
  // entrou ou saiu arte da pasta (patrocinador novo / que saiu): refaz o rodízio com o que está lá agora
  else if (cfg.folder && fs.existsSync(cfg.folder)) {
    const naPasta = fs.readdirSync(cfg.folder).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort().join('|');
    if (naPasta !== cfg.arts.map((a) => a.file).sort().join('|')) startLoad(cfg.folder);
  }
  // trocou a pasta geral no painel: se a pasta das artes não existe (era de outro PC), usa a da pasta nova
  onPastaChange(() => { if ((!cfg.folder || !fs.existsSync(cfg.folder)) && fs.existsSync(defaultFolder())) startLoad(defaultFolder()); });

  /* ── onde o jogo fica em cada arte (fração da tela) ── */
  let W = 1920, H = 1080;
  function gameRect(a: Art): Rect {
    const k = (W / H) * (9 / 16); // altura em fração = largura × k (jogo é 16:9)
    if (a.fix) return { x: a.fix.x, y: a.fix.y, w: a.fix.w, h: a.fix.w * k };
    if (!a.win) return { x: 0.06, y: 0.06, w: 0.7, h: 0.7 * k };
    // cobre a janela inteira (sobra um pouquinho por baixo da arte, nunca aparece fresta)
    const px = { x: a.win.x * W, y: a.win.y * H, w: a.win.w * W, h: a.win.h * H };
    const w = Math.max(px.w, (px.h * 16) / 9) + 6, h = (w * 9) / 16;
    return { x: (px.x + px.w / 2 - w / 2) / W, y: (px.y + px.h / 2 - h / 2) / H, w: w / W, h: h / H };
  }
  const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };
  const tf = (r: Rect) => ({
    positionX: r.x * W, positionY: r.y * H, alignment: 5, rotation: 0, scaleX: 1, scaleY: 1,
    boundsType: 'OBS_BOUNDS_STRETCH', boundsAlignment: 0, boundsWidth: Math.max(1, r.w * W), boundsHeight: Math.max(1, r.h * H),
    cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0,
  });

  /* ── OBS: monta (ou reaproveita) a cena "[CA] Patrocínio" ── */
  const ids = { bg: 0, a: 0, b: 0, game: 0 };
  async function ensureScene() {
    const obs = await obsRaw();
    const V = (await obs.call('GetVideoSettings')) as { baseWidth: number; baseHeight: number };
    W = V.baseWidth; H = V.baseHeight;
    const { scenes } = (await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> };
    if (!scenes.some((s) => s.sceneName === PATRO_SCENE)) await obs.call('CreateScene', { sceneName: PATRO_SCENE });
    if (!scenes.some((s) => s.sceneName === INNER)) await obs.call('CreateScene', { sceneName: INNER });
    const { inputs } = (await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string }> };
    const items = ((await obs.call('GetSceneItemList', { sceneName: INNER })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
    const put = async (name: string, kind: string, settings: Record<string, unknown>) => {
      const has = items.find((i) => i.sourceName === name);
      if (has) return has.sceneItemId;
      if (inputs.some((i) => i.inputName === name)) return ((await obs.call('CreateSceneItem', { sceneName: INNER, sourceName: name })) as any).sceneItemId as number;
      return ((await obs.call('CreateInput', { sceneName: INNER, inputName: name, inputKind: kind, inputSettings: settings as any })) as any).sceneItemId as number;
    };
    ids.bg = await put(BG, 'color_source_v3', { color: 0xff0e1410, width: W, height: H });
    ids.a = await put(ART_A, 'image_source', {});
    ids.b = await put(ART_B, 'image_source', {});
    const f = ((await obs.call('GetSourceFilterList', { sourceName: ART_B })) as any).filters as Array<{ filterName: string }>;
    if (!f.some((x) => x.filterName === FADE))
      await obs.call('CreateSourceFilter', { sourceName: ART_B, filterName: FADE, filterKind: 'color_filter_v2', filterSettings: { opacity: 0 } });
    await obs.call('SetSceneItemTransform', { sceneName: INNER, sceneItemId: ids.bg, sceneItemTransform: tf(FULL) as any });
    // a cena de cima: só a interna, tela cheia (tira o que for da montagem antiga, que já está na interna)
    const outer = ((await obs.call('GetSceneItemList', { sceneName: PATRO_SCENE })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
    let innerId = outer.find((i) => i.sourceName === INNER)?.sceneItemId;
    if (!innerId) innerId = ((await obs.call('CreateSceneItem', { sceneName: PATRO_SCENE, sourceName: INNER })) as any).sceneItemId as number;
    for (const it of outer) if (it.sourceName !== INNER) await obs.call('RemoveSceneItem', { sceneName: PATRO_SCENE, sceneItemId: it.sceneItemId });
    await obs.call('SetSceneItemTransform', { sceneName: PATRO_SCENE, sceneItemId: innerId!, sceneItemTransform: tf(FULL) as any });
  }

  /* ── TAKES DO PRODUTO na janela: o cinegrafista gravou takes com o tema dessa marca → a sequência roda
     em loop (sem som) DENTRO da janela da arte, por cima do jogo encolhido; some antes de qualquer animação ── */
  const TAKES = MARK + 'Patrocínio · takes do produto';
  async function itemTakes(): Promise<number | null> {
    const obs = await obsRaw();
    const items = ((await obs.call('GetSceneItemList', { sceneName: INNER })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number }>;
    return items.find((i) => i.sourceName === TAKES)?.sceneItemId ?? null;
  }
  async function escondeTakes() {
    const id = await itemTakes().catch(() => null);
    if (id != null) await (await obsRaw()).call('SetSceneItemEnabled', { sceneName: INNER, sceneItemId: id, sceneItemEnabled: false }).catch(() => {});
  }
  async function mostraTakes(art: Art, r: Rect) {
    if (!deps.takesDe) return;
    const file = await deps.takesDe(brandOf(art.file)).catch(() => null);
    if (!file) { await escondeTakes(); return; }
    const obs = await obsRaw();
    const settings = { local_file: file, is_local_file: true, looping: true, restart_on_activate: true, close_when_inactive: true, hw_decode: true };
    let id = await itemTakes();
    const { inputs } = (await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string }> };
    if (id == null) {
      id = inputs.some((i) => i.inputName === TAKES)
        ? ((await obs.call('CreateSceneItem', { sceneName: INNER, sourceName: TAKES, sceneItemEnabled: false })) as any).sceneItemId as number
        : ((await obs.call('CreateInput', { sceneName: INNER, inputName: TAKES, inputKind: 'ffmpeg_source', inputSettings: settings as any, sceneItemEnabled: false })) as any).sceneItemId as number;
    } else await obs.call('SetInputSettings', { inputName: TAKES, inputSettings: settings as any, overlay: true });
    await obs.call('SetInputMute', { inputName: TAKES, inputMuted: true }).catch(() => {});
    await obs.call('SetSceneItemTransform', { sceneName: INNER, sceneItemId: id, sceneItemTransform: tf(r) as any });
    // logo acima do jogo, embaixo das artes
    const items = ((await obs.call('GetSceneItemList', { sceneName: INNER })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number; sceneItemIndex: number }>;
    const jogo = items.find((i) => i.sceneItemId === ids.game);
    if (jogo) await obs.call('SetSceneItemIndex', { sceneName: INNER, sceneItemId: id, sceneItemIndex: jogo.sceneItemIndex + 1 }).catch(() => {});
    await obs.call('SetSceneItemEnabled', { sceneName: INNER, sceneItemId: id, sceneItemEnabled: true });
    await obs.call('TriggerMediaInputAction', { inputName: TAKES, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' }).catch(() => {});
    console.log(`[patrocinio] takes do produto na janela: ${brandOf(art.file)}`);
  }

  /** troca de cena sempre em CORTE (a animação é nossa; o corte é invisível porque a 1ª imagem é igual) */
  let selfAt = 0; // a última troca de cena feita POR NÓS (o vigia não confunde com o operador)
  async function cutTo(sceneName: string) {
    selfAt = Date.now();
    const obs = await obsRaw();
    const t = (await obs.call('GetSceneTransitionList')) as any;
    const cur = t.currentSceneTransitionName as string;
    const cut = (t.transitions as Array<{ transitionName: string; transitionKind: string }>).find((x) => x.transitionKind === 'cut_transition')?.transitionName;
    if (cut && cut !== cur) await obs.call('SetCurrentSceneTransition', { transitionName: cut });
    await obs.call('SetCurrentProgramScene', { sceneName });
    if (cut && cut !== cur) setTimeout(() => obs.call('SetCurrentSceneTransition', { transitionName: cur }).catch(() => {}), 200);
  }

  const setTf = (sceneItemId: number, r: Rect) => ({ requestType: 'SetSceneItemTransform', requestData: { sceneName: INNER, sceneItemId, sceneItemTransform: tf(r) } });
  /**
   * ZOOM DA ARTE: em e=0 a arte está gigante, com o BURACO (onde fica o jogo) cobrindo a tela
   * inteira — só se vê o jogo; em e=1 está no tamanho certo. A arte e o jogo crescem/encolhem
   * juntos (o jogo sempre preenche o buraco), centrados no buraco.
   */
  function zoomAt(art: Art, target: Rect, e: number): any[] {
    const hole = art.win ?? target;
    const hc = { x: hole.x + hole.w / 2, y: hole.y + hole.h / 2 };
    const s0 = Math.max(1 / hole.w, 1 / hole.h); // buraco ≥ a tela
    const sc = s0 ** (1 - e); // zoom em escala logarítmica (velocidade constante pro olho)
    const cx = 0.5 + (hc.x - 0.5) * e;
    const cy = 0.5 + (hc.y - 0.5) * e;
    const ox = cx - hc.x * sc;
    const oy = cy - hc.y * sc;
    const artR: Rect = { x: ox, y: oy, w: sc, h: sc };
    const gameR: Rect = { x: target.x * sc + ox, y: target.y * sc + oy, w: target.w * sc, h: target.h * sc };
    return [setTf(ids.game, gameR), setTf(ids.a, artR), setTf(ids.b, artR)];
  }
  const fade = (opacity: number) => ({ requestType: 'SetSourceFilterSettings', requestData: { sourceName: ART_B, filterName: FADE, filterSettings: { opacity } } });

  async function tween(ms: number, frame: (t: number) => any[]) {
    const obs = await obsRaw();
    const t0 = Date.now();
    for (;;) {
      const k = Math.min(1, (Date.now() - t0) / Math.max(1, ms));
      await obs.callBatch(frame(ease(k)) as any);
      if (k >= 1) break;
      await sleep(12);
    }
  }

  /* ── estado do patrocínio no ar ── */
  let active = false, hold = false, from = '', front: 'A' | 'B' = 'A', curArt = -1, curRect: Rect = FULL;
  let backTimer: ReturnType<typeof setTimeout> | null = null, rotTimer: ReturnType<typeof setInterval> | null = null;
  let endsAt = 0;
  // uma coisa de cada vez (entrar, trocar arte, sair)
  let chain: Promise<unknown> = Promise.resolve();
  const run = <T,>(fn: () => Promise<T>): Promise<T> => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

  const enabled = () => cfg.arts.map((a, i) => ({ a, i })).filter((x) => x.a.on && fs.existsSync(x.a.out));
  function pickNext(): number {
    const list = enabled();
    if (!list.length) return -1;
    const n = list.find((x) => x.i >= cfg.next) ?? list[0];
    cfg.next = n.i + 1;
    save();
    return n.i;
  }
  const clearTimers = () => { if (backTimer) clearTimeout(backTimer); if (rotTimer) clearInterval(rotTimer); backTimer = rotTimer = null; };

  async function setFile(name: string, file: string) {
    const obs = await obsRaw();
    await obs.call('SetInputSettings', { inputName: name, inputSettings: { file } });
  }

  /** a cena que está no ar entra aninhada (o jogo + placar exatamente como estão) */
  async function nestGame(want: string) {
    const obs = await obsRaw();
    const items = ((await obs.call('GetSceneItemList', { sceneName: INNER })) as any).sceneItems as Array<{ sourceName: string; sceneItemId: number; sourceType: string }>;
    const scenes = ((await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> }).scenes.map((x) => x.sceneName);
    const ok = (n?: string) => !!n && n !== PATRO_SCENE && n !== INNER && scenes.includes(n);
    const nest = (ok(want) && want) || items.find((it) => it.sourceType === 'OBS_SOURCE_TYPE_SCENE' && ok(it.sourceName))?.sourceName || deps.liveScene();
    for (const it of items) if (it.sourceType === 'OBS_SOURCE_TYPE_SCENE' && it.sourceName !== nest) await obs.call('RemoveSceneItem', { sceneName: INNER, sceneItemId: it.sceneItemId });
    ids.game = items.find((it) => it.sourceName === nest)?.sceneItemId ?? (((await obs.call('CreateSceneItem', { sceneName: INNER, sourceName: nest })) as any).sceneItemId as number);
    for (const [id, idx] of [[ids.bg, 0], [ids.game, 1], [ids.a, 2], [ids.b, 3]] as const) await obs.call('SetSceneItemIndex', { sceneName: INNER, sceneItemId: id, sceneItemIndex: idx });
  }

  /**
   * Deixa a cena MONTADA fora do ar: a 1ª arte com o jogo encaixado no buraco. Sem isso a cena
   * fica preta quando alguém olha ela no OBS (a arte só era colocada na hora de entrar no ar).
   */
  async function prime() {
    if (cfg.mode === 'cena' || active || work.busy) return;
    const list = enabled();
    if (!list.length) return;
    const obs = await obsRaw();
    await ensureScene();
    const prog = await currentProgramScene();
    if (prog === PATRO_SCENE) return; // no ar: não mexe
    const art = cfg.arts[curArt] && cfg.arts[curArt].on ? cfg.arts[curArt] : list[0].a;
    await nestGame(prog || deps.liveScene());
    await setFile(ART_A, art.out);
    front = 'A';
    await obs.callBatch([fade(0), ...zoomAt(art, gameRect(art), 1)] as any);
  }

  async function enter(o: { hold?: boolean; art?: number } = {}) {
    if (cfg.mode === 'cena') return enterOld(!!o.hold);
    if (active) {
      // outro patrocinador com um já no ar: SAI (volta pro jogo, animação de saída) e ENTRA o novo
      // (animação de entrada) — a troca direta entre as artes não ficava bonita
      if (o.art == null || o.art === curArt) return { ok: true };
      await exit();
      await sleep(350);
      return enter(o);
    }
    if (work.busy) return { ok: false, error: 'ainda preparando as artes — espere uns segundos' };
    const i = o.art != null && cfg.arts[o.art] ? o.art : pickNext();
    if (i < 0) return { ok: false, error: 'nenhuma arte de patrocínio — escolha a pasta das artes no painel' };
    const obs = await obsRaw();
    await ensureScene();
    const prog = await currentProgramScene();
    if (!prog) return { ok: false, error: 'OBS desconectado' };
    // já está na cena (alguém escolheu ela direto no OBS, ou ficou de antes): anima a entrada ali mesmo
    const already = prog === PATRO_SCENE;
    if (!already) from = prog;
    else if (lastProgram && lastProgram !== PATRO_SCENE) from = lastProgram;
    await nestGame(from);
    await setFile(ART_A, cfg.arts[i].out);
    front = 'A';
    curArt = i;
    const target = gameRect(cfg.arts[i]);
    await obs.callBatch([fade(0), ...zoomAt(cfg.arts[i], target, 0)] as any);
    await sleep(150); // a imagem carrega
    if (!already) await cutTo(PATRO_SCENE);
    active = true;
    hold = !!o.hold || already;
    await tween(cfg.animMs, (t) => zoomAt(cfg.arts[i], target, t));
    curRect = target;
    void mostraTakes(cfg.arts[i], target).catch(() => {});
    clearTimers();
    if (enabled().length > 1 && cfg.slideSeconds > 0) rotTimer = setInterval(() => run(() => rotate()).catch(() => {}), cfg.slideSeconds * 1000);
    if (!hold) { endsAt = Date.now() + cfg.seconds * 1000; backTimer = setTimeout(() => run(() => exit()).catch(() => {}), cfg.seconds * 1000); }
    else endsAt = 0;
    return { ok: true };
  }

  /** troca pra outra arte com fade, e o jogo se encaixa na janela dela */
  async function showArt(i: number) {
    if (!active || !cfg.arts[i]) return { ok: false, error: 'patrocínio não está no ar' };
    if ((await currentProgramScene()) !== PATRO_SCENE) { active = false; clearTimers(); return { ok: false, error: 'saiu da cena de patrocínio' }; }
    const obs = await obsRaw();
    const art = cfg.arts[i];
    await escondeTakes();
    await setFile(front === 'A' ? ART_B : ART_A, art.out);
    await sleep(150);
    const a = curRect, b = gameRect(art), toB = front === 'A';
    await tween(600, (t) => [fade(toB ? t : 1 - t), setTf(ids.game, lerp(a, b, t))]);
    front = toB ? 'B' : 'A';
    curArt = i;
    curRect = b;
    void mostraTakes(art, b).catch(() => {});
    void obs;
    return { ok: true };
  }
  async function rotate() {
    if (!active) return;
    const i = pickNext();
    if (i >= 0 && i !== curArt) await showArt(i);
  }

  /* ── cena de patrocínio feita antes no OBS: só troca pra ela (com a transição do OBS) e volta ── */
  async function enterOld(h: boolean) {
    if (!cfg.oldScene) return { ok: false, error: 'escolha qual cena de patrocínio usar' };
    const obs = await obsRaw();
    const prog = await currentProgramScene();
    if (prog !== cfg.oldScene) from = prog;
    await obs.call('SetCurrentProgramScene', { sceneName: cfg.oldScene });
    active = true;
    hold = h;
    clearTimers();
    if (!h) { endsAt = Date.now() + cfg.seconds * 1000; backTimer = setTimeout(() => run(() => exit()).catch(() => {}), cfg.seconds * 1000); }
    else endsAt = 0;
    return { ok: true };
  }

  /** pra onde voltar: a cena de antes; se o servidor reiniciou no meio, a que está aninhada na tela */
  async function goBack(force: boolean) {
    const obs = await obsRaw();
    const { scenes } = (await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }> };
    const has = (n: string) => !!n && scenes.some((s) => s.sceneName === n);
    let target = has(from) ? from : '';
    if (!target) {
      try {
        const items = ((await obs.call('GetSceneItemList', { sceneName: INNER })) as any).sceneItems as Array<{ sourceName: string; sourceType: string }>;
        target = items.find((i) => i.sourceType === 'OBS_SOURCE_TYPE_SCENE' && has(i.sourceName))?.sourceName ?? '';
      } catch {
        /* sem a cena */
      }
    }
    if (!target && has(deps.liveScene())) target = deps.liveScene();
    if (!target) return obsBackLive();
    if (force) await cutTo(target);
    else { selfAt = Date.now(); await obs.call('SetCurrentProgramScene', { sceneName: target }); }
    return { ok: true };
  }

  async function exit() {
    clearTimers();
    const prog = await currentProgramScene();
    endsAt = 0;
    // patrocínio no ar mesmo sem o sistema saber (ex.: o servidor reiniciou no meio): volta pra câmera
    if (!active) {
      if (prog === PATRO_SCENE) return goBack(true);
      if (cfg.oldScene && prog === cfg.oldScene) return goBack(false);
      return { ok: true };
    }
    active = false;
    lastEnd = Date.now();
    if (cfg.mode === 'cena') {
      if (prog === cfg.oldScene) return goBack(false);
      return { ok: true };
    }
    if (prog !== PATRO_SCENE) return { ok: true }; // o operador já trocou de cena
    // saída: o contrário — a arte cresce até o buraco cobrir a tela, aí corta pro jogo
    await escondeTakes();
    const art = cfg.arts[curArt];
    const a = curRect;
    if (art) await tween(cfg.animMs, (t) => zoomAt(art, a, 1 - t));
    else await tween(cfg.animMs, (t) => [setTf(ids.game, lerp(a, FULL, t))]);
    const r = await goBack(true);
    // fora do ar a cena volta a ficar montada (quem olhar no OBS vê a arte, não uma tela preta)
    setTimeout(() => run(() => prime()).catch(() => {}), 600);
    return r;
  }

  let bouncing = false;
  async function manualExit(target: string) {
    if (!active) return;
    bouncing = true;
    try {
      clearTimers();
      active = false;
      endsAt = 0;
      lastEnd = Date.now();
      const art = cfg.arts[curArt];
      const a = curRect;
      await cutTo(PATRO_SCENE);
      if (art) await tween(cfg.animMs, (t) => zoomAt(art, a, 1 - t));
      await cutTo(target);
    } finally {
      bouncing = false;
    }
    setTimeout(() => run(() => prime()).catch(() => {}), 600);
  }

  /* ── a cena foi escolhida DIRETO NO OBS (clique na cena / atalho): roda a animação de entrada
     do mesmo jeito; se saiu dela pelo OBS, o sistema esquece que estava no ar ── */
  let lastProgram = '';
  let watching = false;
  setInterval(async () => {
    if (watching) return;
    try {
      const obs = await obsRaw();
      watching = true;
      obs.on('CurrentProgramSceneChanged', (ev: any) => {
        const name = String(ev?.sceneName ?? '');
        const self = Date.now() - selfAt < 2500 || bouncing;
        if (name === PATRO_SCENE && !active && cfg.mode === 'auto' && enabled().length && !self) {
          run(() => (active ? Promise.resolve({ ok: true }) : enter({ hold: true }))).catch(() => {});
        } else if (name !== PATRO_SCENE && active && cfg.mode === 'auto' && !self && (name === from || name === lastProgram || name === deps.liveScene())) {
          // o operador voltou pra câmera DIRETO NO OBS: volta um instante pro patrocínio e faz a
          // mesma animação de saída (a arte cresce até o buraco cobrir a tela) antes de ir pra câmera
          run(() => manualExit(name)).catch(() => {});
        } else if (name !== PATRO_SCENE && active && cfg.mode === 'auto') {
          // foi pra outra coisa (replay, intervalo…): não briga com ela
          active = false;
          clearTimers();
          endsAt = 0;
        }
        if (name !== PATRO_SCENE) lastProgram = name;
      });
      obs.on('ConnectionClosed', () => { watching = false; });
      lastProgram = await currentProgramScene();
    } catch {
      watching = false;
    }
  }, 3000);

  /* ── o que já existe no OBS (o painel mostra; não cria nada repetido) ── */
  let scan = { connected: false, program: '', caScene: false, caParts: false, others: [] as string[], at: 0 };
  async function scanObs() {
    if (Date.now() - scan.at < 2500) return scan;
    try {
      const obs = await obsRaw();
      const sl = (await obs.call('GetSceneList')) as unknown as { scenes: Array<{ sceneName: string }>; currentProgramSceneName: string };
      const names = sl.scenes.map((s) => s.sceneName);
      const { inputs } = (await obs.call('GetInputList')) as unknown as { inputs: Array<{ inputName: string }> };
      const inp = new Set(inputs.map((i) => i.inputName));
      scan = {
        connected: true,
        program: sl.currentProgramSceneName,
        caScene: names.includes(PATRO_SCENE),
        caParts: names.includes(INNER) && [BG, ART_A, ART_B].every((n) => inp.has(n)),
        others: names.filter((n) => n !== PATRO_SCENE && n !== INNER && /patroc|sponsor|moldura|apoio/i.test(n)),
        at: Date.now(),
      };
    } catch {
      scan = { ...scan, connected: false, at: Date.now() };
    }
    return scan;
  }

  /* ── PATROCÍNIO NAS PARADAS ──
     Parada aberta = o narrador falou de atendimento/jogo parado (até ele dizer "bola rolando",
     no máx. 4 min) ou o jogo está no intervalo / acabou / ainda não começou.
     Durante a parada a tela ENTRA e SAI (fica "tempo no ar", espera "gap" s, entra de novo).
     'suggest' = só aparece o aviso no painel pra confirmar · 'auto' = vai sozinho · 'off'. */
  type Pause = { reason: string; kind: 'narr' | 'period'; since: number; until: number | null; heard: string };
  let pause: Pause | null = null;
  let lastEnd = 0;
  let dismissed = 0; // "ignorar" vale pra parada atual
  let autoBusy = false;
  const PERIOD_REASON: Record<string, string> = { HT: 'intervalo', FT: 'fim de jogo', PRE: 'antes do jogo' };
  function openPause(reason: string, kind: Pause['kind'], heard: string, maxMs: number | null) {
    const until = maxMs ? Date.now() + maxMs : null;
    if (pause && pause.kind === kind && pause.reason === reason) { pause.until = until; if (heard) pause.heard = heard; return; }
    if (pause?.kind === 'period' && kind === 'narr') return; // intervalo já cobre
    pause = { reason, kind, since: Date.now(), until, heard };
    console.log(`[patrocinio] parada: ${reason}${heard ? ` (“${heard.slice(0, 60)}”)` : ''}`);
  }
  function closePause(why: string) {
    if (!pause) return;
    console.log(`[patrocinio] fim da parada (${why})`);
    pause = null;
    // o jogo voltou: tira a tela (menos o teste "fica até tirar")
    if (active && !hold) run(() => exit()).catch(() => {});
  }
  /** cada frase do narrador */
  /** devolve true se a frase era de parada/volta (aí o Claude não precisa olhar) */
  function heardText(raw: string): boolean {
    const t = norm(raw);
    if (!t) return false;
    onMention(raw).catch(() => {});
    const resume = RE_RESUME.test(t), stop = !resume && RE_PAUSE.test(t);
    if (cfg.auto.mode !== 'off') {
      if (resume) closePause('narrador: jogo voltou');
      else if (stop) openPause('jogo parado / atendimento', 'narr', raw, 4 * 60_000);
    }
    return resume || stop;
  }
  /* ── O NARRADOR FALOU A MARCA ("os temperos Vosale…") → a arte DAQUELA marca ──
     Nome da marca = nome do arquivo da arte ("Moldura - Vosale Temperos.png" → "Vosale Temperos").
     Compara por semelhança (o Whisper erra: "Vossale"), ignora palavras genéricas ("temperos",
     "salgados"…) e nomes que também são de jogador/time. "também chamado de" ajuda nos difíceis. */
  const GENERIC = new Set([
    'moldura', 'tempero', 'temperos', 'panificados', 'panificadora', 'comunicacao', 'atacarejo', 'contabilidade', 'seguranca',
    'sound', 'eventos', 'imports', 'net', 'agronegocios', 'sorvetes', 'sorveteria', 'salgados', 'ticket', 'otica', 'malharia',
    'estruturas', 'prefeitura', 'secretaria', 'esportes', 'esporte', 'lazer', 'capelinha', 'vale', 'cafe', 'minas', 'atual',
    'tia', 'sao', 'municipal', 'loja', 'mercado', 'supermercado', 'auto', 'center', 'clube', 'grupo', 'verificar', 'marca',
    'identificada', 'nao', 'de', 'do', 'da', 'dos', 'das', 'e', 'o', 'a',
  ]);
  /** LOGO do patrocinador da arte (overlay/public/sponsors, pelo nome da marca) — pros botões da aba Patrocínio do app */
  const SP_DIR = path.resolve(process.cwd(), '../overlay/public/sponsors');
  let spMan: Array<{ file: string; name: string; tone?: string }> | null = null;
  function logoOf(artFile: string): { logo?: string; tone?: string; arte?: string } {
    if (!spMan) {
      try { spMan = JSON.parse(fs.readFileSync(path.join(SP_DIR, 'manifest.json'), 'utf8').replace(/^﻿/, '')); } catch { spMan = []; }
      try { for (const f of fs.readdirSync(SP_DIR)) if (/\.png$/i.test(f) && !spMan!.some((m) => m.file === f)) spMan!.push({ file: f, name: f.replace(/\.png$/i, '') }); } catch { /* */ }
    }
    const b = norm(brandOf(artFile)).replace(/\s+/g, '');
    if (!b) return {};
    const key = (m: { file: string; name: string }) => [norm(m.name).replace(/\s+/g, ''), norm(m.file.replace(/\.png$/i, '').replace(/-/g, ' ')).replace(/\s+/g, '')];
    const hit = spMan!.find((m) => key(m).some((k) => k === b)) ?? spMan!.find((m) => key(m).some((k) => k.startsWith(b) || b.startsWith(k.slice(0, Math.max(4, Math.min(k.length, b.length))))));
    // último recurso: palavras em comum ("Secretaria de Esportes e Lazer" ≈ "Secretaria Municipal de Esportes e Lazer")
    const pal = (x: string) => new Set(norm(x).split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
    const bw = pal(brandOf(artFile));
    let best: { m: { file: string; name: string; tone?: string }; n: number } | null = null;
    if (!hit && bw.size) for (const m of spMan!) {
      const n = [...pal(m.name)].filter((w) => bw.has(w)).length;
      if (n >= 2 && n >= bw.size * 0.6 && (!best || n > best.n)) best = { m, n };
    }
    const h = hit ?? best?.m;
    if (!h) return {};
    // a ARTE do card (fundo + logo grande, 4.3:1) — fica bonita e do mesmo tamanho em todos os botões
    const stem = h.file.replace(/\.png$/i, '');
    const arte = fs.existsSync(path.resolve(SP_DIR, '..', 'sponsors-arte', 'rodape', `${stem}.jpg`)) ? `/sponsors-arte/rodape/${encodeURIComponent(stem)}.jpg` : undefined;
    return { logo: `/sponsors/${h.file}`, tone: h.tone ?? 'light', arte };
  }
  const brandOf = (file: string) =>
    file.replace(/\.(png|jpe?g|webp)$/i, '').replace(/\(.*?\)/g, '').replace(/^moldura\s*-\s*/i, '').trim();
  function brandIndex() {
    const st = deps.get();
    const people = new Set<string>();
    for (const p of rosterOf(st)) for (const w of norm(`${p.name} ${p.alias ?? ''}`).split(' ')) if (w.length >= 4) people.add(w);
    for (const s of ['home', 'away'] as const) for (const w of norm(`${st.teams[s].name} ${st.teams[s].city ?? ''}`).split(' ')) people.add(w);
    return cfg.arts.map((a, i) => {
      const name = brandOf(a.file);
      const toks = norm(name).split(' ').filter(Boolean);
      const key = toks.filter((t) => !GENERIC.has(t) && !people.has(t) && (t.length >= 4 || /^[A-Z]{2,4}$/.test(name.split(/\s+/).find((w) => norm(w) === t) ?? '')));
      const aliases = (a.aliases ?? '').split(',').map((x) => norm(x)).filter((x) => x.length >= 3);
      return { i, name, full: toks.join(' '), key, aliases };
    });
  }
  /** qual marca a frase cita (ou -1) */
  function mentioned(raw: string): number {
    const t = norm(raw);
    if (!t) return -1;
    const words = t.split(' ');
    const grams = new Set<string>(words);
    for (let k = 0; k + 1 < words.length; k++) grams.add(words[k] + words[k + 1]); // "vo sale" → "vosale"
    for (const b of brandIndex()) {
      if (!cfg.arts[b.i] || !fs.existsSync(cfg.arts[b.i].out)) continue;
      if (b.aliases.some((al) => ` ${t} `.includes(` ${al} `))) return b.i;
      if (b.full.split(' ').length >= 2 && ` ${t} `.includes(` ${b.full} `)) return b.i; // nome inteiro ("vale ticket")
      for (const k of b.key) {
        if (k.length <= 4 ? grams.has(k) : [...grams].some((g) => g.length >= 4 && sim(g, k) >= (k.length >= 7 ? 0.8 : 0.85))) return b.i;
      }
    }
    return -1;
  }
  let mention: { i: number; name: string; heard: string; at: number } | null = null;
  const lastMention = new Map<number, number>();
  /** põe a arte i no ar por `secs` (se já está no ar, troca pra ela e dá mais tempo; para o rodízio) */
  async function feature(i: number, secs: number) {
    if (active) {
      if (curArt !== i) await showArt(i);
    } else {
      const r = await enter({ art: i });
      if (!r.ok) return r;
    }
    if (rotTimer) { clearInterval(rotTimer); rotTimer = null; }
    if (!hold) {
      if (backTimer) clearTimeout(backTimer);
      endsAt = Date.now() + secs * 1000;
      backTimer = setTimeout(() => run(() => exit()).catch(() => {}), secs * 1000);
    }
    return { ok: true };
  }
  async function onMention(raw: string): Promise<boolean> {
    if (cfg.mention.mode === 'off' || cfg.mode !== 'auto' || work.busy) return false;
    const i = mentioned(raw);
    if (i < 0) return false;
    const name = brandOf(cfg.arts[i].file);
    const again = Date.now() - (lastMention.get(i) ?? 0) < 120_000;
    lastMention.set(i, Date.now());
    console.log(`[patrocinio] narrador falou de ${name} ← “${raw.slice(0, 70)}”`);
    // já no ar com essa marca: só estende o tempo
    if (active && curArt === i) { run(() => feature(i, cfg.mention.seconds)).catch(() => {}); return true; }
    if (cfg.mention.mode === 'suggest') {
      if (!again || !mention || mention.i !== i) mention = { i, name, heard: raw, at: Date.now() };
      return true;
    }
    if (!okProgram(await currentProgramScene()) && !active) return true; // replay/vinheta: não entra por cima
    run(() => feature(i, cfg.mention.seconds)).catch(() => {});
    return true;
  }

  /** a cena no ar pode receber o patrocínio? (não entra em cima de replay/vinheta) */
  const okProgram = (p: string) => !!p && p !== PATRO_SCENE && !/replay|vinheta|studio|est[uú]dio/i.test(p);
  const suggestionOn = () =>
    cfg.auto.mode === 'suggest' && !!pause && !active && dismissed !== pause.since && Date.now() - lastEnd > cfg.auto.gap * 1000 && Date.now() - pause.since > 2000;
  setInterval(async () => {
    try {
      // intervalo / fim / antes do jogo (pelo relógio do placar)
      const pr = PERIOD_REASON[deps.period()] ?? '';
      if (cfg.auto.mode !== 'off' && cfg.auto.periods && pr) openPause(pr, 'period', '', null);
      else if (pause?.kind === 'period') closePause('o jogo começou/voltou');
      if (pause?.until && Date.now() > pause.until) closePause('tempo máximo da parada');
      if (cfg.auto.mode !== 'auto' || !pause || active || autoBusy || work.busy || !enabled().length) return;
      if (Date.now() - lastEnd < cfg.auto.gap * 1000 || Date.now() - pause.since < 3000) return;
      if (!okProgram(await currentProgramScene())) return;
      autoBusy = true;
      await run(() => (active ? Promise.resolve({ ok: true }) : enter())).catch(() => {});
    } finally {
      autoBusy = false;
    }
  }, 1000);

  /* ── rotas ── */
  const view = () => ({
    auto: cfg.auto,
    pause: pause ? { reason: pause.reason, heard: pause.heard, sec: Math.round((Date.now() - pause.since) / 1000) } : null,
    suggest: suggestionOn(),
    mentionCfg: cfg.mention,
    // aviso "o narrador falou da marca X" (vale 25 s)
    mention: mention && !active && Date.now() - mention.at < 25_000 ? { art: mention.i, name: mention.name, heard: mention.heard } : null,
    brands: cfg.arts.map((a) => brandOf(a.file)),
    ok: true,
    mode: cfg.mode,
    oldScene: cfg.oldScene,
    obs: scan,
    onAirNow: scan.program === PATRO_SCENE || (!!cfg.oldScene && scan.program === cfg.oldScene),
    folder: cfg.folder,
    seconds: cfg.seconds,
    slideSeconds: cfg.slideSeconds,
    animMs: cfg.animMs,
    work,
    active,
    hold,
    curArt: active ? curArt : -1,
    leftSec: active && endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) : null,
    canvas: { w: W, h: H },
    arts: cfg.arts.map((a, i) => ({ i, file: a.file, on: a.on, auto: !a.fix, found: !!a.win, game: gameRect(a), aliases: a.aliases ?? '', marca: brandOf(a.file), ...logoOf(a.file) })),
  });
  app.get('/api/patrocinio', async (_req, res) => {
    await scanObs();
    res.json(view());
  });
  /** monta a cena "[CA] Patrocínio" agora (sem pôr no ar) — reaproveita o que já existir */
  app.post('/api/patrocinio/setup', async (_req, res) => {
    try {
      await run(() => ensureScene());
      await run(() => prime()).catch(() => {});
      scan.at = 0;
      await scanObs();
      res.json({ ok: true });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
  /** qual tela usar: a animação do sistema ou uma cena de patrocínio feita antes no OBS */
  app.post('/api/patrocinio/mode', (req, res) => {
    if (active) return res.json({ ok: false, error: 'tire o patrocínio do ar antes de trocar' });
    if (req.body?.mode === 'cena' || req.body?.mode === 'auto') cfg.mode = req.body.mode;
    if (typeof req.body?.scene === 'string') cfg.oldScene = req.body.scene;
    save();
    res.json({ ok: true });
  });
  app.post('/api/patrocinio/auto', (req, res) => {
    const b = req.body ?? {};
    if (['off', 'suggest', 'auto'].includes(b.mode)) cfg.auto.mode = b.mode;
    if (Number.isFinite(Number(b.gap)) && b.gap !== '') cfg.auto.gap = Math.min(600, Math.max(5, Number(b.gap)));
    if (typeof b.periods === 'boolean') cfg.auto.periods = b.periods;
    if (cfg.auto.mode === 'off') pause = null;
    save();
    res.json({ ok: true });
  });
  app.post('/api/patrocinio/mention', (req, res) => {
    const b = req.body ?? {};
    if (['off', 'suggest', 'auto'].includes(b.mode)) cfg.mention.mode = b.mode;
    if (Number.isFinite(Number(b.seconds)) && b.seconds !== '') cfg.mention.seconds = Math.min(120, Math.max(5, Number(b.seconds)));
    save();
    res.json({ ok: true });
  });
  /** aviso da marca: pôr a arte dela / agora não */
  app.post('/api/patrocinio/mention/go', async (_req, res) => {
    const m = mention;
    mention = null;
    if (!m) return res.json({ ok: false, error: 'o aviso já passou' });
    res.json(await run(() => feature(m.i, cfg.mention.seconds)).catch((e) => ({ ok: false, error: String(e?.message ?? e) })));
  });
  app.post('/api/patrocinio/mention/dismiss', (_req, res) => { mention = null; res.json({ ok: true }); });
  /** testar sem microfone: { text } → qual marca reconheceu */
  app.post('/api/patrocinio/mention/test', (req, res) => {
    const i = mentioned(String(req.body?.text ?? ''));
    res.json({ ok: true, art: i, name: i >= 0 ? brandOf(cfg.arts[i].file) : null });
  });

  /** aviso de parada: "ignorar" (não pergunta mais nessa parada) / "o jogo voltou" (fecha a parada) */
  app.post('/api/patrocinio/dismiss', (_req, res) => { if (pause) dismissed = pause.since; res.json({ ok: true }); });
  app.post('/api/patrocinio/resume', (_req, res) => { closePause('operador'); res.json({ ok: true }); });

  /** botão de TESTE: põe no ar e deixa até clicar de novo */
  app.post('/api/patrocinio/test', async (_req, res) => {
    await scanObs();
    const on = active || scan.program === PATRO_SCENE || (!!cfg.oldScene && scan.program === cfg.oldScene);
    const r = await run(() => (on ? exit() : enter({ hold: true }))).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
    scan.at = 0;
    res.json(r);
  });
  app.get('/api/patrocinio/art/:i', (req, res) => {
    const a = cfg.arts[Number(req.params.i)];
    if (!a || !fs.existsSync(a.out)) return res.status(404).end();
    res.sendFile(a.out);
  });
  app.post('/api/patrocinio/on', async (req, res) => res.json(await run(() => enter({ hold: !!req.body?.hold, art: req.body?.art ?? undefined })).catch((e) => ({ ok: false, error: String(e?.message ?? e) }))));
  app.post('/api/patrocinio/off', async (_req, res) => res.json(await run(() => exit()).catch((e) => ({ ok: false, error: String(e?.message ?? e) }))));
  app.post('/api/patrocinio/toggle', async (_req, res) => res.json(await run(() => (active ? exit() : enter())).catch((e) => ({ ok: false, error: String(e?.message ?? e) }))));
  app.post('/api/patrocinio/folder', (req, res) => {
    const folder = String(req.body?.folder ?? '').trim().replace(/^"|"$/g, '');
    if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return res.json({ ok: false, error: 'pasta não encontrada' });
    if (work.busy) return res.json({ ok: false, error: 'já estou preparando as artes' });
    startLoad(folder);
    res.json({ ok: true });
  });
  /** abre a janela do Windows pra escolher a pasta (no PC da transmissão) */
  app.post('/api/patrocinio/pick', async (_req, res) => res.json(await pickFolder('Pasta das artes de patrocínio', cfg.folder || defaultFolder())));
  app.post('/api/patrocinio/opts', (req, res) => {
    const b = req.body ?? {};
    const num = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
    cfg.seconds = num(b.seconds, 3, 600, cfg.seconds);
    cfg.slideSeconds = num(b.slideSeconds, 3, 600, cfg.slideSeconds);
    cfg.animMs = num(b.animMs, 200, 3000, cfg.animMs);
    save();
    res.json(view());
  });
  /** liga/desliga uma arte no rodízio e/ou ajusta onde o jogo fica nela (fix: null = automático) */
  app.post('/api/patrocinio/art/:i', async (req, res) => {
    const i = Number(req.params.i);
    const a = cfg.arts[i];
    if (!a) return res.json({ ok: false, error: 'arte não existe' });
    if (typeof req.body?.on === 'boolean') a.on = req.body.on;
    if (typeof req.body?.aliases === 'string') a.aliases = req.body.aliases.slice(0, 200);
    if (req.body && 'fix' in req.body) {
      const f = req.body.fix;
      a.fix = f && [f.x, f.y, f.w].every((v: unknown) => Number.isFinite(Number(v))) ? { x: Number(f.x), y: Number(f.y), w: Math.max(0.1, Math.min(1.2, Number(f.w))) } : null;
    }
    save();
    // se essa arte está no ar agora, o jogo já muda de tamanho na hora
    if (active && curArt === i)
      await run(async () => {
        const obs = await obsRaw();
        curRect = gameRect(a);
        await obs.callBatch([setTf(ids.game, curRect)] as any);
      }).catch(() => {});
    res.json({ ok: true });
  });

  return {
    /** a marca da arte que está no ar agora ('' = nenhuma) — dá o nome do arquivo da locução */
    atual: () => (active && cfg.arts[curArt] ? brandOf(cfg.arts[curArt].file) : ''),
    /** pronto pra usar (tem arte) — o botão antigo do operador passa a usar este */
    ready: () => (cfg.mode === 'cena' ? !!cfg.oldScene : enabled().length > 0 || work.busy),
    toggle: () => run(() => (active ? exit() : enter())),
    set: (on: boolean) => run(() => (on ? enter() : exit())),
    heard: heardText,
    /** "MONTAR TUDO NO OBS": a tela de patrocínio (plano quando apply=false) */
    setup: async (apply: boolean): Promise<string[]> => {
      try {
        scan.at = 0;
        await scanObs();
        const ok = scan.caScene && scan.caParts;
        if (!apply) return ok ? [] : [`criar a tela de patrocínio "${PATRO_SCENE}"`];
        await run(() => ensureScene());
        await run(() => prime()).catch(() => {});
        scan.at = 0;
        if (!enabled().length) return [`⚠ tela de patrocínio "${PATRO_SCENE}" ${ok ? 'conferida' : 'montada'}, mas SEM ARTES — escolha a pasta das artes no cartão do patrocínio`];
        return ok ? [`tela de patrocínio "${PATRO_SCENE}" conferida (${enabled().length} artes)`] : [`tela de patrocínio "${PATRO_SCENE}" montada (${enabled().length} artes)`];
      } catch (e) {
        return [`⚠ patrocínio: ${String((e as Error)?.message ?? e)}`];
      }
    },
    /** nomes das marcas (dica pro Whisper escrever certo) */
    /** os nomes das marcas (sugestões de tema dos takes do cinegrafista) */
    marcas: () => [...new Set(cfg.arts.map((a) => brandOf(a.file)).filter(Boolean))],
    brands: () => [...new Set(cfg.arts.filter((a) => a.on).flatMap((a) => brandOf(a.file).split(/\s+/).filter((w) => !GENERIC.has(norm(w)) && w.length >= 3)))],
    /** o Claude entendeu parada / volta numa frase que as regras não pegaram */
    pauseFrom: (text: string) => { if (cfg.auto.mode !== 'off') openPause('jogo parado (🤖)', 'narr', text, 4 * 60_000); },
    resumeFrom: (_text: string) => closePause('🤖 jogo voltou'),
  };
}
