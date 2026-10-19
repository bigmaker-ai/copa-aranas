import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { displayMs, type OverlayState } from '@aranas/shared';
import { obsRaw } from './obs.js';

/**
 * GRAVAÇÃO DO JOGO INTEIRO (backup) — o OBS grava o jogo todo, em PARTES (padrão 5 min). Cada
 * parte pronta aparece no Replay Studio ("🎥 Jogo · parte 3 · 11'–15'") pra rever qualquer lance
 * antigo, mesmo o que não deu replay. "Fechar a parte agora": fecha a gravação e começa outra na
 * hora — o trecho até agora fica disponível já.
 *  - começa sozinha quando a bola rola (1º tempo) e para no fim de jogo (dá pra ligar/desligar à mão)
 *  - divide pelo próprio OBS (SplitRecordFile); se o OBS não deixar, para e recomeça (~1 s de corte)
 */

const CFG_FILE = path.resolve(process.cwd(), 'gravacao.json');
interface Cfg { auto: boolean; partMin: number }
interface Part { n: number; path: string; fromMin: string; toMin: string; at: number }

export function registerGravacao(app: Express, deps: { get: () => OverlayState }) {
  let cfg: Cfg = { auto: true, partMin: 5 };
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) };
  } catch {
    /* padrão */
  }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));

  let recording = false;
  let partStart = 0;
  let partFromMin = '';
  let n = 0;
  let curPath = '';
  let ours = false; // fomos nós que começamos (só paramos o que começamos)
  let stopping = false; // pediu pra parar: a última parte fecha quando o OBS confirmar
  let busy = false;
  let lastError = '';
  let segurando = false; // locução do patrocinador gravando: não divide em partes agora
  const parts: Part[] = [];
  // caminho → rótulo pro Replay Studio (guardado em arquivo: a parte continua na aba JOGO INTEIRO depois de reiniciar)
  const LABELS_FILE = path.resolve(process.cwd(), 'gravacao-partes.json');
  const labels = new Map<string, string>();
  try {
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(LABELS_FILE, 'utf8')) as Record<string, string>)) labels.set(k, v);
  } catch {
    /* nenhuma ainda */
  }

  const minNow = () => {
    const st = deps.get();
    return st.clock.period === 'PRE' ? '0' : `${Math.floor(displayMs(st.clock) / 60000)}`;
  };
  function closePart(file: string) {
    if (!file) return;
    const p: Part = { n, path: file, fromMin: partFromMin, toMin: minNow(), at: Date.now() };
    parts.push(p);
    labels.set(path.resolve(file).toLowerCase(), `🎥 Jogo · parte ${p.n} · ${p.fromMin}'–${p.toMin}'`);
    try {
      // só as últimas 300 (uns 3 jogos de partes)
      fs.writeFileSync(LABELS_FILE, JSON.stringify(Object.fromEntries([...labels].slice(-300)), null, 1));
    } catch {
      /* ignora */
    }
    console.log(`[gravacao] parte ${p.n} pronta: ${path.basename(file)}`);
  }
  function openPart() {
    n++;
    partStart = Date.now();
    partFromMin = minNow();
  }

  let watching = false;
  async function watch() {
    if (watching) return;
    const obs = await obsRaw();
    watching = true;
    obs.on('RecordStateChanged', (ev: any) => {
      if (ev?.outputState === 'OBS_WEBSOCKET_OUTPUT_STARTED') {
        recording = true;
        curPath = String(ev.outputPath ?? '');
        if (!partStart) openPart();
      } else if (ev?.outputState === 'OBS_WEBSOCKET_OUTPUT_STOPPED') {
        recording = false;
        if (ours) closePart(String(ev.outputPath ?? curPath));
        partStart = 0;
        if (stopping) { ours = false; stopping = false; }
      }
    });
    // dividiu pelo OBS: o arquivo anterior está pronto
    obs.on('RecordFileChanged', (ev: any) => {
      if (ours) closePart(curPath);
      curPath = String(ev?.newOutputPath ?? '');
      openPart();
    });
    obs.on('ConnectionClosed', () => { watching = false; recording = false; });
    const st = (await obs.call('GetRecordStatus')) as { outputActive: boolean };
    recording = st.outputActive;
  }

  async function start() {
    await watch();
    const obs = await obsRaw();
    if (recording) return { ok: true };
    ours = true;
    n = parts.length;
    openPart();
    await obs.call('StartRecord');
    return { ok: true };
  }
  async function stop() {
    const obs = await obsRaw();
    if (!recording) return { ok: true };
    stopping = true;
    await obs.call('StopRecord');
    return { ok: true };
  }
  /** fecha a parte atual (fica disponível no Studio) e continua gravando na próxima */
  async function split() {
    if (!recording) return { ok: false, error: 'a gravação do jogo não está ligada' };
    if (busy) return { ok: true };
    busy = true;
    try {
      const obs = await obsRaw();
      try {
        await obs.call('SplitRecordFile');
        return { ok: true };
      } catch {
        // este OBS não divide sozinho (modo "Simples"): para e recomeça na hora
        await obs.call('StopRecord');
        for (let i = 0; i < 40 && recording; i++) await new Promise((r) => setTimeout(r, 100));
        openPart();
        await obs.call('StartRecord');
        return { ok: true };
      }
    } catch (e) {
      lastError = String((e as Error)?.message ?? e);
      return { ok: false, error: lastError };
    } finally {
      busy = false;
    }
  }

  // automático: só na MUDANÇA (a bola começou a rolar / o jogo acabou) — se o operador parar à mão
  // no meio do jogo, não religa sozinho; e um placar que já está em "fim de jogo" não para nada
  let prevKey = '';
  setInterval(async () => {
    try {
      await watch();
      const st = deps.get();
      const p = st.clock.period;
      const rolling = st.clock.running && (p === '1H' || p === '2H' || p === 'ET1' || p === 'ET2');
      const key = `${p}|${rolling}`;
      const changed = key !== prevKey;
      const wasFT = prevKey.startsWith('FT|');
      prevKey = key;
      if (cfg.auto && changed && rolling && !recording) {
        console.log('[gravacao] bola rolando: gravando o jogo inteiro (backup)');
        await start();
      }
      if (cfg.auto && changed && p === 'FT' && !wasFT && recording && ours) {
        console.log('[gravacao] fim de jogo: gravação encerrada');
        await stop();
      }
      if (recording && ours && partStart && !segurando && Date.now() - partStart >= cfg.partMin * 60_000) await split();
    } catch {
      /* OBS fora */
    }
  }, 2000);

  app.get('/api/gravacao', (_req, res) =>
    res.json({
      ok: true,
      ...cfg,
      recording,
      part: recording ? n : 0,
      partSec: recording && partStart ? Math.round((Date.now() - partStart) / 1000) : 0,
      parts: parts.slice(-30).map((p) => ({ n: p.n, file: path.basename(p.path), fromMin: p.fromMin, toMin: p.toMin })),
      lastError,
    }),
  );
  app.post('/api/gravacao/cfg', (req, res) => {
    if (typeof req.body?.auto === 'boolean') cfg.auto = req.body.auto;
    const m = Number(req.body?.partMin);
    if (Number.isFinite(m) && m >= 1 && m <= 60) cfg.partMin = m;
    save();
    res.json({ ok: true });
  });
  app.post('/api/gravacao/start', async (_req, res) => res.json(await start().catch((e) => ({ ok: false, error: String(e?.message ?? e) }))));
  app.post('/api/gravacao/stop', async (_req, res) => res.json(await stop().catch((e) => ({ ok: false, error: String(e?.message ?? e) }))));
  app.post('/api/gravacao/split', async (_req, res) => res.json(await split()));

  return {
    labelOf: (file: string) => labels.get(path.resolve(file).toLowerCase()),
    /** pra locução do patrocinador recortar o trecho certo da gravação */
    estado: () => ({ recording, curPath, partStart }),
    start,
    stop,
    segurar: (on: boolean) => { segurando = on; },
  };
}
