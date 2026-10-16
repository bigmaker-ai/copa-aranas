import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import type { IntercomPeer, OutboundMessage } from '@aranas/shared';
import type { Client, WsHub } from './ws-hub.js';
import { currentProgramScene, obsBackLive, obsCutTo, obsSetupWireless } from './obs.js';

/**
 * CELULARES DA EQUIPE (página /movel).
 *
 * POSTO = o lugar de cada operador: uma câmera com cabo no ATEM (entrada N) ou uma câmera
 * SEM FIO (celular com o app Larix → SRT → fonte no OBS). No celular: "PÔR MINHA CÂMERA NO
 * AR", "VOLTAR", luz de no ar, intercom e "marcar lance".
 *
 * INTERCOM: WebRTC de áudio entre os celulares (rede local, sem internet). O servidor só
 * repassa a negociação (ic:signal). Sem limite fixo de pessoas (malha: cada um fala com todos).
 */

const CFG = path.resolve(process.cwd(), 'equipe-config.json');

export interface Posto {
  id: string;
  name: string;
  /** atem = câmera com cabo no ATEM · sem-fio = celular com Larix (vai pro OBS) · nenhum = só intercom */
  kind: 'atem' | 'sem-fio' | 'nenhum';
  /** kind=atem: entrada do ATEM */
  atemInput?: number;
  /** kind=sem-fio: porta SRT no PC (9001, 9002…) e a cena criada no OBS */
  srtPort?: number;
  obsScene?: string;
}
interface Cfg {
  postos: Posto[];
  /** entrada do ATEM da câmera principal (o "VOLTAR" das câmeras com cabo) */
  atemMain: number;
}

function load(): Cfg {
  try {
    return { postos: [], atemMain: 1, ...JSON.parse(fs.readFileSync(CFG, 'utf8')) };
  } catch {
    return { postos: [], atemMain: 1 };
  }
}
function save(c: Cfg) {
  fs.writeFileSync(CFG, JSON.stringify(c, null, 1));
}

export function lanIps(): string[] {
  const ips: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list ?? []) if (ni.family === 'IPv4' && !ni.internal) ips.push(ni.address);
  }
  const priv = (ip: string) => /^192\.168\./.test(ip) || /^10\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
  return [...ips.filter(priv), ...ips.filter((x) => !priv(x))];
}

/** link que abre o Larix já configurado (Larix "Grove") */
export function larixLink(ip: string, p: Posto): string {
  const url = `srt://${ip}:${p.srtPort}`;
  const q = [
    ['conn[][url]', url],
    ['conn[][name]', `Copa Aranãs — ${p.name}`],
    ['conn[][overwrite]', 'on'],
    ['conn[][srtlatency]', '300'],
    ['enc[vid][res]', '1920x1080'],
    ['enc[vid][fps]', '30'],
    ['enc[vid][bitrate]', '6000'],
  ];
  return `larix://set/v1?${q.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`;
}

export function registerEquipe(
  app: Express,
  deps: {
    /** replay / melhores momentos no ar → nenhuma câmera entra por cima (devolve o motivo) */
    airLock?: () => Promise<string | null>;
    hub: WsHub;
    port: number;
    httpsPort: number;
    atemProgram: (input: number) => Promise<{ ok: boolean; error?: string }>;
    liveScene: () => string;
  },
) {
  let cfg = load();
  let icSeq = 0;

  /* ── intercom ── */
  const peers = (): IntercomPeer[] => deps.hub.list().filter((c) => c.ic).map((c) => ({ ...c.ic! }));
  const pushPeers = () => deps.hub.broadcast({ type: 'ic:peers', peers: peers() }, (c) => !!c.ic);

  /** mensagens ic:* do WebSocket (chamado pelo index.ts) */
  function onIc(client: Client, m: any) {
    if (m.type === 'ic:join') {
      client.ic = { id: client.ic?.id ?? `p${(++icSeq).toString(36)}`, name: String(m.name || 'Operador').slice(0, 30), posto: m.posto, talking: false };
      deps.hub.send(client, { type: 'ic:hello', id: client.ic.id });
      pushPeers();
    } else if (m.type === 'ic:leave') {
      client.ic = undefined;
      pushPeers();
    } else if (m.type === 'ic:talk' && client.ic) {
      client.ic.talking = !!m.on;
      client.ic.to = m.on && typeof m.to === 'string' ? m.to : undefined;
      pushPeers();
    } else if (m.type === 'ic:signal' && client.ic) {
      const to = deps.hub.list().find((c) => c.ic?.id === m.to);
      if (to) deps.hub.send(to, { type: 'ic:signal', from: client.ic.id, data: m.data } as OutboundMessage);
    }
  }
  function onClose(client: Client) {
    if (client.ic) {
      client.ic = undefined;
      pushPeers();
    }
  }

  /* ── quem já entrou no app (o celular que abrir por outro endereço — ex.: o fixo copa-aranas.local —
     não lembra quem é: mostra esses nomes pra tocar e entrar direto) ── */
  const KNOWN_FILE = path.resolve(process.cwd(), 'equipe-pessoas.json');
  let known: Array<{ name: string; posto: string; atemInput?: number; lastAt: number }> = [];
  try { known = JSON.parse(fs.readFileSync(KNOWN_FILE, 'utf8')); } catch { /* ninguém ainda */ }
  app.post('/api/equipe/eu', (req, res) => {
    const name = String(req.body?.name ?? '').trim().slice(0, 30);
    if (!name) return res.json({ ok: false });
    const item = { name, posto: String(req.body?.posto ?? ''), atemInput: Number(req.body?.atemInput) || undefined, lastAt: Date.now() };
    known = [item, ...known.filter((k) => k.name.toLowerCase() !== name.toLowerCase())].slice(0, 30);
    try { fs.writeFileSync(KNOWN_FILE, JSON.stringify(known, null, 1)); } catch { /* */ }
    res.json({ ok: true });
  });

  /* ── rotas ── */
  app.get('/api/equipe', (_req, res) => {
    const ips = lanIps();
    const ip = ips[0] ?? '127.0.0.1';
    res.json({
      ok: true,
      ...cfg,
      ips,
      // https: o celular só libera o microfone (intercom) em conexão segura
      url: `https://${ip}:${deps.httpsPort}/movel`,
      urlHttp: `http://${ip}:${deps.port}/movel`,
      // QR: página de entrada que escolhe sozinha o endereço fixo (copa-aranas.local) ou o número
      qrTeam: `http://${ip}:${deps.port}/entrar`,
      qrCam: `http://${ip}:${deps.port}/entrar?para=cel`,
      larix: Object.fromEntries(cfg.postos.filter((p) => p.kind === 'sem-fio').map((p) => [p.id, { link: larixLink(ip, p), srt: `srt://${ip}:${p.srtPort}` }])),
      peers: peers(),
      known: known.slice(0, 12),
    });
  });

  app.post('/api/equipe/config', async (req, res) => {
    const b = req.body ?? {};
    const postos: Posto[] = (Array.isArray(b.postos) ? b.postos : []).map((p: any, i: number) => ({
      id: String(p.id || `c${Date.now().toString(36)}${i}`),
      name: String(p.name || `Câmera ${i + 1}`).slice(0, 30),
      kind: ['atem', 'sem-fio', 'nenhum'].includes(p.kind) ? p.kind : 'atem',
      atemInput: p.kind === 'atem' ? Number(p.atemInput) || 1 : undefined,
      srtPort: p.kind === 'sem-fio' ? Number(p.srtPort) || 0 : undefined,
      obsScene: p.kind === 'sem-fio' ? p.obsScene : undefined,
    }));
    // câmera sem fio nova: porta livre + cena no OBS com a fonte SRT esperando o celular
    const used = new Set(postos.map((p) => p.srtPort).filter(Boolean));
    const notes: string[] = [];
    for (const p of postos) {
      if (p.kind !== 'sem-fio') continue;
      if (!p.srtPort) {
        let port = 9001;
        while (used.has(port)) port++;
        p.srtPort = port;
        used.add(port);
      }
      const r = await obsSetupWireless(p.name, p.srtPort!);
      if (r.ok) p.obsScene = r.scene;
      if (r.note) notes.push(r.note);
      if (!r.ok) notes.push(`⚠ ${p.name}: ${r.error}`);
    }
    cfg = { postos, atemMain: Number(b.atemMain) || cfg.atemMain || 1 };
    save(cfg);
    res.json({ ok: true, ...cfg, notes });
  });

  /** luz de no ar das câmeras sem fio (a cena do OBS que está no programa) */
  app.get('/api/equipe/tally', async (_req, res) => res.json({ ok: true, obsProgram: await currentProgramScene() }));

  /** "PÔR MINHA CÂMERA NO AR" */
  app.post('/api/equipe/air', async (req, res) => {
    // HIERARQUIA: replay no ar ganha do cinegrafista — o botão não corta o replay
    const lock = await deps.airLock?.().catch(() => null);
    if (lock) return res.json({ ok: false, blocked: true, error: lock });
    // câmera na ATEM com a entrada escolhida no próprio celular
    const input = Number(req.body?.input);
    if (input >= 1 && input <= 20) return res.json(await deps.atemProgram(input));
    const p = cfg.postos.find((x) => x.id === req.body?.posto);
    if (!p) return res.json({ ok: false, error: 'posto não encontrado' });
    if (p.kind === 'atem') return res.json(await deps.atemProgram(p.atemInput ?? 1));
    if (p.kind === 'sem-fio' && p.obsScene) return res.json(await obsCutTo(p.obsScene));
    res.json({ ok: false, error: 'esse posto não tem câmera' });
  });
  /** "VOLTAR": câmera principal (ATEM) ou a cena ao vivo (OBS) */
  app.post('/api/equipe/back', async (req, res) => {
    const p = cfg.postos.find((x) => x.id === req.body?.posto);
    if (p?.kind === 'sem-fio') return res.json(await obsBackLive());
    res.json(await deps.atemProgram(cfg.atemMain));
  });

  return { onIc, onClose, config: () => cfg };
}
