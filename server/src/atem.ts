import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { Atem, AtemConnectionStatus } from 'atem-connection';

/**
 * MESA DE CORTE (ATEM Mini Pro e família) pela rede — biblioteca aberta `atem-connection`.
 * O ATEM precisa estar no MESMO roteador, por cabo de rede.
 *
 * Os celulares da equipe (página /movel) usam isto pra "PÔR MINHA CÂMERA NO AR" e ver a luz
 * de no ar (tally). O IP é achado sozinho: placas da Blackmagic têm o prefixo 7C:2E:0D.
 */

const CFG = path.resolve(process.cwd(), 'atem-config.json');

export interface AtemInput {
  id: number;
  name: string;
  short: string;
}
export interface AtemStatus {
  ip: string;
  connected: boolean;
  model: string;
  program: number | null;
  preview: number | null;
  inputs: AtemInput[];
  error: string;
}

/** IPs com cara de Blackmagic na tabela ARP do Windows */
export function findAtemIps(): string[] {
  const r = spawnSync('arp', ['-a'], { encoding: 'utf8' });
  const out: string[] = [];
  for (const line of (r.stdout || '').split('\n')) {
    const m = /(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f-]{17})/i.exec(line);
    if (m && /^7c-2e-0d/i.test(m[2])) out.push(m[1]);
  }
  return [...new Set(out)];
}

export function registerAtem(app: Express, push: (s: AtemStatus) => void) {
  let ip = '';
  try {
    ip = JSON.parse(fs.readFileSync(CFG, 'utf8')).ip ?? '';
  } catch {
    /* sem config */
  }
  const atem = new Atem();
  let error = '';
  let lastKey = '';

  const status = (): AtemStatus => {
    const st = atem.state;
    const me = st?.video.mixEffects[0];
    const inputs = Object.values(st?.inputs ?? {})
      .filter((i): i is NonNullable<typeof i> => !!i)
      // câmeras/entradas de verdade (HDMI 1–4…), sem cores, barras, mídia, etc.
      .filter((i) => i.inputId >= 1 && i.inputId < 1000)
      .map((i) => ({ id: i.inputId, name: i.longName || `Entrada ${i.inputId}`, short: i.shortName || String(i.inputId) }));
    return {
      ip,
      connected: atem.status === AtemConnectionStatus.CONNECTED,
      model: st?.info.productIdentifier ?? '',
      program: me?.programInput ?? null,
      preview: me?.previewInput ?? null,
      inputs,
      error,
    };
  };
  const notify = () => {
    const s = status();
    const key = JSON.stringify([s.connected, s.program, s.preview, s.inputs.length, s.error, s.ip]);
    if (key !== lastKey) {
      lastKey = key;
      push(s);
    }
  };
  atem.on('connected', () => {
    error = '';
    console.log('[atem] conectado em', ip, atem.state?.info.productIdentifier ?? '');
    notify();
  });
  atem.on('disconnected', () => {
    console.log('[atem] desconectado');
    notify();
  });
  atem.on('stateChanged', () => notify());
  atem.on('error', (e) => {
    error = String(e);
    notify();
  });

  async function connectTo(addr: string) {
    ip = addr;
    try {
      fs.writeFileSync(CFG, JSON.stringify({ ip }, null, 1));
    } catch {
      /* ignore */
    }
    error = '';
    try {
      await atem.disconnect().catch(() => {});
      if (ip) await atem.connect(ip);
    } catch (e) {
      error = String((e as Error)?.message ?? e);
    }
    notify();
  }
  if (ip) connectTo(ip).catch(() => {});
  else {
    const found = findAtemIps();
    if (found[0]) {
      console.log('[atem] achei um ATEM na rede:', found[0]);
      connectTo(found[0]).catch(() => {});
    }
  }

  const need = (res: any) => {
    if (atem.status !== AtemConnectionStatus.CONNECTED) {
      res.json({ ok: false, error: ip ? `ATEM (${ip}) não está conectado — confira o cabo de rede` : 'ATEM não configurado (aba Preparar → Celulares da equipe)' });
      return false;
    }
    return true;
  };

  app.get('/api/atem', (_req, res) => res.json({ ok: true, ...status(), found: findAtemIps() }));
  app.post('/api/atem/config', async (req, res) => {
    let addr = String(req.body?.ip ?? '').trim();
    if (!addr) addr = findAtemIps()[0] ?? '';
    if (!addr) return res.json({ ok: false, error: 'não achei nenhum ATEM na rede — digite o IP (aparece no ATEM Software Control)' });
    await connectTo(addr);
    // dá um tempinho pro aperto de mão
    await new Promise((r) => setTimeout(r, 1500));
    res.json({ ok: atem.status === AtemConnectionStatus.CONNECTED, ...status(), error: status().connected ? undefined : `não conectou em ${addr}` });
  });
  /** corte seco: essa entrada vai direto pro ar */
  app.post('/api/atem/program', async (req, res) => {
    if (!need(res)) return;
    try {
      await atem.changeProgramInput(Number(req.body?.input));
      res.json({ ok: true });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
  app.post('/api/atem/preview', async (req, res) => {
    if (!need(res)) return;
    try {
      await atem.changePreviewInput(Number(req.body?.input));
      res.json({ ok: true });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
  /** transição (mix) até a entrada: põe no preview e dá AUTO */
  app.post('/api/atem/auto', async (req, res) => {
    if (!need(res)) return;
    try {
      if (req.body?.input) await atem.changePreviewInput(Number(req.body.input));
      await atem.autoTransition();
      res.json({ ok: true });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  /** corte seco pra uma entrada (usado pelos celulares da equipe) */
  async function program(input: number): Promise<{ ok: boolean; error?: string }> {
    if (atem.status !== AtemConnectionStatus.CONNECTED)
      return { ok: false, error: ip ? `ATEM (${ip}) não está conectado — confira o cabo de rede` : 'ATEM não configurado (aba Preparar → Celulares da equipe)' };
    try {
      await atem.changeProgramInput(input);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  }
  return { status, program };
}
