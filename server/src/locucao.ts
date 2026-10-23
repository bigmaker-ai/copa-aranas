import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { dados } from './dados.js';

/**
 * LOCUÇÃO DO PATROCINADOR: o locutor aperta ⏺ GRAVAR (botão flutuante na aba Patrocínio do app),
 * toca na logo da empresa (a tela animada do patrocinador entra), fala, e aperta ⏹. O trecho do PROGRAMA
 * (o que foi ao ar: a tela do patrocinador + a voz da mesa) é recortado da gravação do OBS e salvo em
 * "11 - Locuções patrocinadores/<Patrocinador>/<Patrocinador> - <data hora>.mp4".
 *  - se o OBS não estava gravando, liga a gravação e (fora do jogo) desliga no fim
 *  - durante a locução a gravação do jogo NÃO é dividida em partes (o trecho sai inteiro)
 */

export interface GravacaoCtl {
  estado: () => { recording: boolean; curPath: string; partStart: number };
  start: () => Promise<unknown>;
  stop: () => Promise<unknown>;
  segurar: (on: boolean) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const limpa = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const carimbo = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}h${p(d.getMinutes())}m${p(d.getSeconds())}`; };

function ffmpeg(args: string[]): Promise<{ code: number; err: string }> {
  return new Promise((ok) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...args], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (b) => { err = (err + b).slice(-800); });
    p.on('exit', (c) => ok({ code: c ?? 1, err }));
    p.on('error', (e) => ok({ code: 1, err: String(e) }));
  });
}

export function registerLocucao(app: Express, deps: { gravacao: GravacaoCtl; patrocinador: () => string; jogoRolando: () => boolean }) {
  let rec: { t0: number; liguei: boolean; marca: string; file: string; start: number } | null = null;
  let ultimo: { marca: string; file: string; estado: 'salvando' | 'pronto' | 'erro'; erro?: string; secs: number } | null = null;
  let marcaT: ReturnType<typeof setInterval> | null = null;

  app.get('/api/locucao', (_req, res) => {
    res.json({ ok: true, gravando: !!rec, secs: rec ? Math.round((Date.now() - rec.t0) / 1000) : 0, marca: rec?.marca ?? '', ultimo });
  });

  app.post('/api/locucao/inicio', async (_req, res) => {
    if (rec) return res.json({ ok: false, error: 'já está gravando uma locução' });
    const g = deps.gravacao;
    let liguei = false;
    if (!g.estado().recording) {
      try { await g.start(); } catch (e) { return res.json({ ok: false, error: `não consegui ligar a gravação do OBS: ${(e as Error).message}` }); }
      liguei = true;
      for (let i = 0; i < 50 && !g.estado().recording; i++) await sleep(100);
      if (!g.estado().recording) return res.json({ ok: false, error: 'o OBS não começou a gravar — ele está aberto?' });
    }
    g.segurar(true);
    const e = g.estado();
    rec = { t0: Date.now(), liguei, marca: deps.patrocinador(), file: e.curPath, start: e.partStart };
    // qual patrocinador foi pro ar durante a locução (o último que apareceu dá o nome do arquivo)
    marcaT = setInterval(() => {
      const m = deps.patrocinador();
      if (m && rec) rec.marca = m;
      // ninguém apertou ⏹ (celular travou/fechou o app): depois de 10 min solta a gravação do jogo —
      // senão ela nunca mais se dividia em partes e a próxima locução dizia "já está gravando"
      if (rec && Date.now() - rec.t0 > 10 * 60_000) {
        console.log('[locucao] 10 min sem ⏹ — locução descartada, gravação do jogo liberada');
        if (rec.liguei && !deps.jogoRolando()) void deps.gravacao.stop().catch(() => {});
        rec = null;
        deps.gravacao.segurar(false);
        if (marcaT) { clearInterval(marcaT); marcaT = null; }
      }
    }, 700);
    console.log('[locucao] gravando');
    res.json({ ok: true });
  });

  app.post('/api/locucao/fim', async (_req, res) => {
    if (!rec) return res.json({ ok: false, error: 'não estava gravando' });
    const r = rec;
    rec = null;
    if (marcaT) { clearInterval(marcaT); marcaT = null; }
    const t1 = Date.now();
    const marca = limpa(r.marca || deps.patrocinador() || 'Patrocinador');
    const dir = dados('11 - Locuções patrocinadores', marca);
    const out = path.join(dir, `${marca} - ${carimbo(r.t0)}.mp4`);
    ultimo = { marca, file: out, estado: 'salvando', secs: Math.round((t1 - r.t0) / 1000) };
    res.json({ ok: true, marca, file: out });
    // recorta em segundo plano (o app acompanha pelo GET)
    void (async () => {
      const g = deps.gravacao;
      try {
        await sleep(1500); // o OBS termina de escrever o trecho
        let file = g.estado().curPath || r.file;
        const start = r.start || g.estado().partStart;
        if (r.liguei && !deps.jogoRolando()) {
          await g.stop();
          for (let i = 0; i < 100 && g.estado().recording; i++) await sleep(100);
          await sleep(800);
        }
        g.segurar(false);
        if (!file || !fs.existsSync(file)) throw new Error('não achei o arquivo da gravação do OBS');
        if (!start) throw new Error('não sei a hora em que a gravação começou');
        fs.mkdirSync(dir, { recursive: true });
        const ss = Math.max(0, (r.t0 - start) / 1000 - 0.5);
        const dur = (t1 - r.t0) / 1000 + 1;
        const x = await ffmpeg(['-ss', ss.toFixed(2), '-i', file, '-t', dur.toFixed(2), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out]);
        if (x.code !== 0 || !fs.existsSync(out)) throw new Error(`ffmpeg: ${x.err.split('\n').filter(Boolean).pop() ?? x.code}`);
        if (ultimo?.file === out) ultimo.estado = 'pronto';
        console.log('[locucao] salva:', out);
      } catch (e) {
        g.segurar(false);
        if (ultimo?.file === out) { ultimo.estado = 'erro'; ultimo.erro = (e as Error).message; }
        console.log('[locucao] falhou:', (e as Error).message);
      }
    })();
  });
}
