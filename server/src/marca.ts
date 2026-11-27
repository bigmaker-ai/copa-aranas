import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { OverlayState } from '@aranas/shared';
import { pickFile } from './pasta.js';
import { pastaGeral } from './dados.js';

/**
 * MARCA D'ÁGUA — logo pequena no canto superior direito durante o jogo (o placar fica no esquerdo).
 * Padrão: a logo da Copa. No painel: ligar/desligar, escolher QUALQUER imagem (janela do Windows no PC),
 * tamanho e transparência. A imagem escolhida é copiada pra overlay/public/marca (o overlay serve de lá).
 */
const DIR = path.resolve(process.cwd(), '../overlay/public/marca');
const PADRAO = { on: true, url: '/competition/copa-aranas.png', size: 80, opacity: 0.85 };

/** BOLINHA DOS PATROCINADORES (canto inferior esquerdo, logos do rodízio em loop): liga/desliga, tempo e tamanho */
const BOLHA = { on: false, every: 6, size: 130 };
export function registerBolha(app: Express, deps: { get: () => OverlayState; patch: (p: Partial<OverlayState>) => void }) {
  const cur = () => ({ ...BOLHA, ...(deps.get().bolha ?? {}) });
  app.get('/api/bolha', (_req, res) => res.json({ ok: true, ...cur() }));
  app.post('/api/bolha', (req, res) => {
    const b = req.body ?? {};
    const m: Partial<typeof BOLHA> = {};
    if (typeof b.on === 'boolean') m.on = b.on;
    if (Number.isFinite(Number(b.every))) m.every = Math.min(30, Math.max(3, Math.round(Number(b.every))));
    if (Number.isFinite(Number(b.size))) m.size = Math.min(240, Math.max(80, Math.round(Number(b.size))));
    deps.patch({ bolha: { ...cur(), ...m } } as Partial<OverlayState>);
    res.json({ ok: true, ...cur() });
  });
}

export function registerMarca(app: Express, deps: { get: () => OverlayState; patch: (p: Partial<OverlayState>) => void }) {
  const cur = () => ({ ...PADRAO, ...(deps.get().marca ?? {}) });
  const set = (m: Partial<typeof PADRAO>) => deps.patch({ marca: { ...cur(), ...m } } as Partial<OverlayState>);

  app.get('/api/marca', (_req, res) => res.json({ ok: true, ...cur(), padrao: PADRAO.url }));
  app.post('/api/marca', (req, res) => {
    const b = req.body ?? {};
    const m: Partial<typeof PADRAO> = {};
    if (typeof b.on === 'boolean') m.on = b.on;
    if (Number.isFinite(Number(b.size))) m.size = Math.min(260, Math.max(40, Math.round(Number(b.size))));
    if (Number.isFinite(Number(b.opacity))) m.opacity = Math.min(1, Math.max(0.1, Number(b.opacity)));
    if (b.padrao === true) m.url = PADRAO.url;
    set(m);
    res.json({ ok: true, ...cur() });
  });
  /** escolher a imagem no PC (PNG com fundo transparente fica melhor) */
  app.post('/api/marca/escolher', async (_req, res) => {
    const r = await pickFile("Logo da marca d'água (PNG de preferência)", pastaGeral());
    if (!r.ok || !r.file) return res.json({ ok: false, error: r.error || 'nenhuma imagem escolhida' });
    if (!/\.(png|webp|jpe?g|svg)$/i.test(r.file)) return res.json({ ok: false, error: 'escolha uma imagem (PNG, JPG, WEBP ou SVG)' });
    fs.mkdirSync(DIR, { recursive: true });
    const nome = `marca-${Date.now().toString(36)}${path.extname(r.file).toLowerCase()}`;
    fs.copyFileSync(r.file, path.join(DIR, nome));
    set({ url: `/marca/${nome}`, on: true });
    res.json({ ok: true, ...cur() });
  });
}
