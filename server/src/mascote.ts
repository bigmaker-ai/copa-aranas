import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import type { OverlayState } from '@aranas/shared';
import { currentProgramScene } from './obs.js';
import { dados } from './dados.js';

/**
 * MASCOTE: as animações de 00 - Arquivos/13 - Mascote/Videos (fundo azul; a folha do capacete é verde) entram por cima do jogo.
 *  - a pasta é VIGIADA: vídeo novo vira uma cópia SEM o fundo (WebM com transparência) + foto + prévia
 *    em "_sem fundo (automático)"; vídeo apagado some do app. Arquivo ainda copiando/baixando = espera.
 *  - aleatório (liga no app): a cada X a Y minutos entra um sorteado — só com o jogo no ar, o
 *    cronômetro andando e sem replay. Cada vídeo pode sair do sorteio (o de GOL já começa fora).
 *  - o overlay toca uma vez e some (state.mascote).
 */

const PASTA = () => dados('13 - Mascote', 'Videos');
const SAIDA = () => dados('13 - Mascote', '_sem fundo (automático)');
const CFG = path.resolve(process.cwd(), 'mascote.json');
const EXT = /\.(mp4|mov|webm|mkv)$/i;

type Cfg = { aleatorio: boolean; minMin: number; maxMin: number; fora: string[]; vistos: string[] };
type Meta = { src: string; size: number; mtime: number; dur: number; foto?: number };
/** versão da foto do app (sobe quando o jeito de fazer a foto muda: refaz só a foto) */
const FOTO_V = 6;
export type Mascote = { id: string; url: string; at: number; dur: number } | null;

const lerCfg = (): Cfg => {
  const pad: Cfg = { aleatorio: false, minMin: 8, maxMin: 15, fora: [], vistos: [] };
  try { return { ...pad, ...JSON.parse(fs.readFileSync(CFG, 'utf8')) }; } catch { return pad; }
};

/** id estável e seguro pra URL a partir do nome do arquivo */
const idDe = (arq: string) => arq.replace(EXT, '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase();

function roda(args: string[], bin = 'ffmpeg'): Promise<{ ok: boolean; out: string }> {
  return new Promise((ok) => {
    const p = spawn(bin, args, { windowsHide: true });
    let out = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => (out += b));
    p.on('exit', (c) => ok({ ok: c === 0, out }));
    p.on('error', (e) => ok({ ok: false, out: String(e) }));
  });
}

export function registerMascote(app: Express, deps: {
  get: () => OverlayState;
  patch: (p: Partial<OverlayState>) => void;
  liveScene: () => string;
  /** motivo da tela estar ocupada (null = livre) — o sorteado não entra em cima de outra coisa */
  ocupada?: () => Promise<string | null>;
}) {
  let cfg = lerCfg();
  const salva = () => fs.writeFileSync(CFG, JSON.stringify(cfg, null, 1));
  let convertendo: string | null = null;
  let proximo = 0; // quando entra o próximo sorteado (ms)
  const tamanhoAntes = new Map<string, number>();
  try { fs.mkdirSync(SAIDA(), { recursive: true }); } catch { /* */ }
  app.use('/mascote', express.static(SAIDA(), { maxAge: '1h' }));

  const metaDe = (id: string): Meta | null => { try { return JSON.parse(fs.readFileSync(path.join(SAIDA(), `${id}.json`), 'utf8')); } catch { return null; } };

  function lista() {
    let arqs: string[] = [];
    try { arqs = fs.readdirSync(PASTA()).filter((a) => EXT.test(a)).sort((a, b) => a.localeCompare(b, 'pt')); } catch { /* pasta não existe */ }
    return arqs.map((a) => {
      const id = idDe(a);
      const m = metaDe(id);
      return { id, arquivo: a, nome: a.replace(EXT, '').replace(/^mascote\s*-\s*/i, ''), pronto: !!m && fs.existsSync(path.join(SAIDA(), `${id}.webm`)), dur: m?.dur ?? 0, sorteio: !cfg.fora.includes(id) };
    });
  }

  /** a cor do fundo = o canto de cima do 1º quadro (azul nos vídeos novos; os antigos vêm num verde um pouco diferente cada) */
  async function corFundo(src: string): Promise<{ cor: string; azul: boolean }> {
    const r = await new Promise<Buffer>((ok) => {
      const p = spawn('ffmpeg', ['-v', 'error', '-i', src, '-frames:v', '1', '-vf', 'crop=8:8:4:4,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true });
      const bufs: Buffer[] = [];
      p.stdout.on('data', (b) => bufs.push(b));
      p.on('exit', () => ok(Buffer.concat(bufs)));
      p.on('error', () => ok(Buffer.alloc(0)));
    });
    const hex = () => '0x' + [...r.subarray(0, 3)].map((x) => x.toString(16).padStart(2, '0')).join('');
    if (r.length >= 3 && r[2] >= 150 && r[0] <= 120 && r[1] <= 120) return { cor: hex(), azul: true };
    // não parece verde nem azul: usa o verde padrão
    if (r.length < 3 || r[1] < 150 || r[0] > 120 || r[2] > 120) return { cor: '0x00FF00', azul: false };
    return { cor: hex(), azul: false };
  }

  /** foto do app: um quadro do meio, RECORTADO onde o mascote está (no vídeo ele fica pequeno no canto) */
  async function foto(id: string, dur: number) {
    const webm = path.join(SAIDA(), `${id}.webm`);
    // onde tem mascote = onde a transparência não é zero (o decodificador libvpx é o que lê a transparência)
    // decodifica do começo e corta no tempo: pulando direto (-ss) a transparência vem errada nos 1ºs quadros
    const cortaEm = (t: number) => `trim=start=${t},setpts=PTS-STARTPTS`;
    let corta = cortaEm(dur * 0.5);
    let x0 = 192, y0 = 108, x1 = -1, y1 = -1;
    // o quadro do MEIO do vídeo; se o mascote não estiver na tela nesse ponto, os pontos mais perto do meio
    for (const k of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      corta = cortaEm(dur * k);
      // a transparência em 192×108 (1 px = 10 px da tela); a caixa = onde ela passa de 25%
      const alfa = await new Promise<Buffer>((ok) => {
        const p = spawn('ffmpeg', ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', webm, '-vf', `${corta},alphaextract,scale=192:108:flags=neighbor`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { windowsHide: true });
        const bufs: Buffer[] = [];
        p.stdout.on('data', (b) => bufs.push(b));
        p.on('exit', () => ok(Buffer.concat(bufs)));
        p.on('error', () => ok(Buffer.alloc(0)));
      });
      if (alfa.length >= 192 * 108) for (let j = 0; j < 108; j++) for (let i = 0; i < 192; i++) if (alfa[j * 192 + i] > 64) { x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j); }
      if (x1 >= 0) break;
    }
    let [w, h, x, y] = x1 >= 0 ? [(x1 - x0 + 1) * 10, (y1 - y0 + 1) * 10, x0 * 10, y0 * 10] : [1920, 1080, 0, 0];
    const cx = x + w / 2, cy = y + h / 2;
    // folga em volta e formato 16:9 (o cartão do app), sem sair da tela
    w *= 1.25; h *= 1.25;
    if (w / h > 16 / 9) h = (w * 9) / 16; else w = (h * 16) / 9;
    w = Math.min(1920, Math.round(w)); h = Math.min(1080, Math.round(h));
    x = Math.round(Math.max(0, Math.min(1920 - w, cx - w / 2)));
    y = Math.round(Math.max(0, Math.min(1080 - h, cy - h / 2)));
    await roda(['-v', 'error', '-y', '-c:v', 'libvpx-vp9', '-i', webm, '-f', 'lavfi', '-i', 'color=c=0x1c2530:s=1920x1080',
      // o 1º quadro da mistura sai antes do vídeo chegar (vazio): gera alguns e fica com o último
      '-filter_complex', `[0]${corta}[m];[1][m]overlay=shortest=1:eof_action=pass:repeatlast=0,crop=${w}:${h}:${x}:${y},scale=480:-2`, '-frames:v', '5', '-update', '1', '-q:v', '4', path.join(SAIDA(), `${id}.jpg`)]);
  }

  async function converte(arq: string): Promise<void> {
    const src = path.join(PASTA(), arq);
    const id = idDe(arq);
    const st = fs.statSync(src);
    const dur = Number((await roda(['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src], 'ffprobe')).out.trim()) || 0;
    if (!dur) return; // ainda incompleto
    convertendo = arq;
    console.log(`[mascote] tirando o fundo: ${arq}`);
    try {
      const { cor, azul } = await corFundo(src);
      // azul: o despill deixaria a placa branca lilás; no lugar dele, 1 px a menos na borda tira o contorno azul
      const key = azul
        ? `chromakey=${cor}:0.14:0.06,split[c][a];[a]alphaextract,erosion[e];[c][e]alphamerge`
        : `chromakey=${cor}:0.14:0.06,despill=type=green:mix=0.6:expand=0.2`;
      const tmp = path.join(SAIDA(), `${id}.tmp.webm`);
      const r = await roda(['-v', 'error', '-y', '-i', src, '-vf', `${key},format=yuva420p`, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '3M',
        '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-an', '-f', 'webm', tmp]);
      if (!r.ok) { console.log('[mascote] falhou:', r.out.slice(-300)); fs.rmSync(tmp, { force: true }); return; }
      fs.renameSync(tmp, path.join(SAIDA(), `${id}.webm`));
      // foto e prévia pro app: o mascote sobre um fundo escuro (o celular não toca vídeo transparente em todo aparelho)
      const fundo = `color=c=0x1c2530:s=1920x1080:d=${dur}`;
      const previa = path.join(SAIDA(), `${id}-previa.mp4`);
      await roda(['-v', 'error', '-y', '-i', src, '-f', 'lavfi', '-i', fundo, '-filter_complex', `[0]${key}[m];[1][m]overlay=shortest=1,scale=640:-2`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', previa]);
      await foto(id, dur);
      fs.writeFileSync(path.join(SAIDA(), `${id}.json`), JSON.stringify({ src: arq, size: st.size, mtime: st.mtimeMs, dur, foto: FOTO_V } satisfies Meta));
      // o de GOL não entra no sorteio (é pra hora do gol); os outros entram
      if (!cfg.vistos.includes(id)) { cfg.vistos.push(id); if (/\bgo+l+\b/i.test(arq) && !cfg.fora.includes(id)) cfg.fora.push(id); salva(); }
      console.log(`[mascote] pronto: ${arq}`);
    } finally { convertendo = null; }
  }

  /** compara a pasta com o que já foi convertido: converte o novo/alterado, apaga o que saiu */
  async function sincroniza() {
    if (convertendo) return;
    let arqs: string[] = [];
    try { arqs = fs.readdirSync(PASTA()).filter((a) => EXT.test(a)); } catch { return; }
    const ids = new Set(arqs.map(idDe));
    // saiu da pasta: some do app
    try {
      for (const f of fs.readdirSync(SAIDA())) {
        const id = f.replace(/(-previa)?\.(webm|jpg|mp4|json)$/, '').replace(/\.tmp$/, '');
        if (!ids.has(id)) fs.rmSync(path.join(SAIDA(), f), { force: true });
      }
    } catch { /* */ }
    for (const a of arqs) {
      // apagado/renomeado enquanto a pasta era lida: ignora nesta volta
      let st: fs.Stats;
      try { st = fs.statSync(path.join(PASTA(), a)); } catch { continue; }
      const m = metaDe(idDe(a));
      if (m && m.size === st.size && Math.abs(m.mtime - st.mtimeMs) < 2000) {
        if ((m.foto ?? 1) < FOTO_V) {
          await foto(idDe(a), m.dur).catch(() => {});
          fs.writeFileSync(path.join(SAIDA(), `${idDe(a)}.json`), JSON.stringify({ ...m, foto: FOTO_V }));
        }
        continue;
      }
      // ainda copiando/baixando: só converte quando o tamanho parar de mudar
      if (tamanhoAntes.get(a) !== st.size) { tamanhoAntes.set(a, st.size); continue; }
      await converte(a).catch((e) => { console.log('[mascote]', (e as Error)?.message); convertendo = null; });
      return; // um por vez
    }
  }
  const vigia = () => void sincroniza().catch((e) => { console.log('[mascote] pasta:', (e as Error)?.message); convertendo = null; });
  vigia();
  setInterval(vigia, 5000);

  function tocar(id: string): { ok: boolean; error?: string } {
    const v = lista().find((x) => x.id === id);
    if (!v) return { ok: false, error: 'vídeo não encontrado' };
    if (!v.pronto) return { ok: false, error: 'ainda tirando o fundo desse vídeo — um instante' };
    deps.patch({ mascote: { id, url: `/mascote/${id}.webm?v=${metaDe(id)?.mtime ?? 0}`, at: Date.now(), dur: v.dur } } as Partial<OverlayState>);
    return { ok: true };
  }
  const tocando = () => { const m = (deps.get() as any).mascote as Mascote; return !!m && Date.now() - m.at < m.dur * 1000 + 500; };

  const sorteiaProximo = () => {
    const a = Math.max(1, Math.min(cfg.minMin, cfg.maxMin)), b = Math.max(a, cfg.maxMin);
    proximo = Date.now() + (a + Math.random() * (b - a)) * 60_000;
  };
  if (cfg.aleatorio) sorteiaProximo();
  let ultimo = '';
  setInterval(async () => {
    if (!cfg.aleatorio || !proximo || Date.now() < proximo) return;
    const s = deps.get();
    const prog = await currentProgramScene().catch(() => '');
    // só com o jogo rolando na tela: senão tenta de novo em 30 s
    const ocup = deps.ocupada ? await deps.ocupada().catch(() => 'erro') : null;
    if (prog !== deps.liveScene() || !s.clock?.running || s.replay?.active || tocando() || ocup) { proximo = Date.now() + 30_000; return; }
    const opc = lista().filter((v) => v.pronto && v.sorteio);
    if (!opc.length) { sorteiaProximo(); return; }
    // não repete o último se tiver outro
    const pool = opc.length > 1 ? opc.filter((v) => v.id !== ultimo) : opc;
    const v = pool[Math.floor(Math.random() * pool.length)];
    ultimo = v.id;
    tocar(v.id);
    console.log(`[mascote] sorteado: ${v.nome}`);
    sorteiaProximo();
  }, 5000);

  app.get('/api/mascote', (_req, res) => {
    res.json({ ok: true, videos: lista(), aleatorio: cfg.aleatorio, minMin: cfg.minMin, maxMin: cfg.maxMin, proximoEm: cfg.aleatorio && proximo ? Math.max(0, proximo - Date.now()) : null, convertendo, tocando: tocando() ? ((deps.get() as any).mascote as Mascote)?.id : null });
  });
  app.post('/api/mascote/tocar', (req, res) => res.json(tocar(String(req.body?.id ?? ''))));
  /** botão 🔄 do app: confere a pasta agora (sem esperar a próxima volta da vigia) */
  app.post('/api/mascote/atualizar', (_req, res) => {
    vigia();
    const v = lista();
    res.json({ ok: true, total: v.length, novos: v.filter((x) => !x.pronto).map((x) => x.nome) });
  });
  app.post('/api/mascote/parar', (_req, res) => { deps.patch({ mascote: null } as Partial<OverlayState>); res.json({ ok: true }); });
  app.post('/api/mascote/config', (req, res) => {
    const b = req.body ?? {};
    if (typeof b.aleatorio === 'boolean') cfg.aleatorio = b.aleatorio;
    if (Number(b.minMin) > 0) cfg.minMin = Math.min(120, Number(b.minMin));
    if (Number(b.maxMin) > 0) cfg.maxMin = Math.min(120, Number(b.maxMin));
    if (cfg.maxMin < cfg.minMin) cfg.maxMin = cfg.minMin;
    salva();
    if (cfg.aleatorio) sorteiaProximo(); else proximo = 0;
    res.json({ ok: true });
  });
  app.post('/api/mascote/sorteio', (req, res) => {
    const id = String(req.body?.id ?? '');
    cfg.fora = cfg.fora.filter((x) => x !== id);
    if (!req.body?.on) cfg.fora.push(id);
    salva();
    res.json({ ok: true });
  });
}
