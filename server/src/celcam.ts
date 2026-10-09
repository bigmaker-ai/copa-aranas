import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { OutboundMessage } from '@aranas/shared';
import type { Client, WsHub } from './ws-hub.js';
import { currentProgramScene, obsBackLive, obsCutTo, obsRemovePhoneCam, obsSetupPhoneCam } from './obs.js';

/**
 * CÂMERA DE CELULAR (sem app): o operador escaneia o QR → página /cel no navegador → diz o
 * nome → o sistema cria a cena "[CA] Cel — Nome" no OBS com uma fonte navegador (/cel-view)
 * que RECEBE a imagem do celular por WebRTC na rede local (~0,2 s de atraso, até 1080p).
 *
 * O servidor só repassa a negociação: o celular é "pub" da câmera X, a tela do OBS é "sub".
 */

const FILE = path.resolve(process.cwd(), 'celcams.json');

export interface CelCam {
  id: string;
  name: string;
  scene: string;
  source: string;
  createdAt: number;
}

const slug = (s: string) =>
  String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'cel';

export function registerCelcam(app: Express, deps: { hub: WsHub; port: number; liveScene: () => string }) {
  let cams: CelCam[] = [];
  try {
    cams = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    /* primeira vez */
  }
  const save = () => fs.writeFileSync(FILE, JSON.stringify(cams, null, 1));
  let keySeq = 0;
  const key = (c: Client) => (c.cel ? c.cel.key : `k${(++keySeq).toString(36)}`);

  /** mensagens cel:* do WebSocket */
  function onCel(client: Client, m: any) {
    if (m.type === 'cel:pub' || m.type === 'cel:sub') {
      client.cel = { cam: String(m.cam), role: m.type === 'cel:pub' ? 'pub' : 'sub', key: key(client) };
      const others = deps.hub.list().filter((c) => c.cel?.cam === client.cel!.cam && c !== client);
      if (client.cel.role === 'sub') {
        // tela do OBS chegou: avisa o celular dessa câmera pra mandar a imagem
        for (const pub of others.filter((c) => c.cel!.role === 'pub')) deps.hub.send(pub, { type: 'cel:viewer', viewer: client.cel.key } as OutboundMessage);
      } else {
        // celular chegou: manda a imagem pra todas as telas que já estavam esperando
        for (const sub of others.filter((c) => c.cel!.role === 'sub')) deps.hub.send(client, { type: 'cel:viewer', viewer: sub.cel!.key } as OutboundMessage);
      }
    } else if (m.type === 'cel:signal' && client.cel) {
      const to = deps.hub.list().find((c) => c.cel?.key === m.to);
      if (to) deps.hub.send(to, { type: 'cel:signal', from: client.cel.key, data: m.data } as OutboundMessage);
    }
  }
  const online = (id: string) => deps.hub.list().some((c) => c.cel?.cam === id && c.cel.role === 'pub');
  /** quantas telas (fonte do OBS) estão esperando/recebendo essa câmera */
  const viewers = (id: string) => deps.hub.list().filter((c) => c.cel?.cam === id && c.cel.role === 'sub').length;

  app.get('/cel', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/cel.html')));
  app.get('/cel-view', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/cel-view.html')));

  app.get('/api/celcam', async (_req, res) => {
    const program = await currentProgramScene();
    res.json({ ok: true, cams: cams.map((c) => ({ ...c, online: online(c.id), viewers: viewers(c.id), onAir: program === c.scene })), program });
  });

  /** o celular diz o nome → cria (ou reaproveita) a cena no OBS */
  app.post('/api/celcam/register', async (req, res) => {
    const name = String(req.body?.name ?? '').trim().slice(0, 24);
    if (!name) return res.json({ ok: false, error: 'digite seu nome' });
    const id = String(req.body?.id || '').trim() || slug(name);
    let cam = cams.find((c) => c.id === id);
    const viewUrl = `http://127.0.0.1:${deps.port}/cel-view?cam=${encodeURIComponent(id)}`;
    const r = await obsSetupPhoneCam(name, viewUrl);
    if (!r.ok) return res.json({ ok: false, error: `não consegui criar a cena no OBS (${r.error}) — o OBS está aberto e conectado?` });
    if (cam && cam.scene !== r.scene) {
      // trocou o nome: a cena antiga sai
      await obsRemovePhoneCam(cam.scene, cam.source).catch(() => {});
    }
    cam = { id, name, scene: r.scene!, source: r.source!, createdAt: cam?.createdAt ?? Date.now() };
    cams = [...cams.filter((c) => c.id !== id), cam];
    save();
    res.json({ ok: true, cam, created: r.created });
  });

  app.post('/api/celcam/:id/air', async (req, res) => {
    const c = cams.find((x) => x.id === req.params.id);
    if (!c) return res.json({ ok: false, error: 'câmera não cadastrada' });
    res.json(await obsCutTo(c.scene));
  });
  app.post('/api/celcam/:id/back', async (_req, res) => res.json(await obsBackLive()));
  app.post('/api/celcam/:id/delete', async (req, res) => {
    const c = cams.find((x) => x.id === req.params.id);
    if (!c) return res.json({ ok: true });
    const r = await obsRemovePhoneCam(c.scene, c.source);
    if (!r.ok) return res.json(r);
    cams = cams.filter((x) => x.id !== c.id);
    save();
    res.json({ ok: true });
  });

  return { onCel };
}
