import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type { OverlayState } from '@aranas/shared';

/**
 * TARJAS (aba Overlays do app): nome de quem aparece na transmissão (+ cargo/time embaixo), @ do
 * Instagram, ou um texto. Ficam SALVAS (tarjas.json) pra usar de novo em outros jogos.
 * Mostrar = entra por N s (padrão 8; 0 = fica até tirar). Uma por vez.
 */

const FILE = path.resolve(process.cwd(), 'tarjas.json');
type Tipo = 'nome' | 'instagram' | 'texto';
type Tarja = { id: string; tipo: Tipo; titulo: string; sub?: string };

export function registerTarjas(app: Express, deps: { get: () => OverlayState; patch: (p: Partial<OverlayState>) => void }) {
  const ler = (): Tarja[] => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } };
  const grava = (l: Tarja[]) => fs.writeFileSync(FILE, JSON.stringify(l, null, 1));
  let timer: ReturnType<typeof setTimeout> | null = null;
  let noAr = '';

  const limpa = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const tipoDe = (t: unknown): Tipo => (t === 'instagram' ? 'instagram' : t === 'texto' ? 'texto' : 'nome');

  function tirar() {
    if (timer) { clearTimeout(timer); timer = null; }
    noAr = '';
    const t = deps.get().tarja;
    if (t?.on) deps.patch({ tarja: { ...t, on: false } } as Partial<OverlayState>);
  }

  app.get('/api/tarjas', (_req, res) => res.json({ ok: true, lista: ler(), noAr: deps.get().tarja?.on ? noAr || 'avulsa' : '' }));
  app.post('/api/tarjas/salvar', (req, res) => {
    const b = req.body ?? {};
    const titulo = limpa(b.titulo, 50);
    if (!titulo) return res.json({ ok: false, error: 'escreva o nome / @ / texto' });
    const l = ler();
    const t: Tarja = { id: String(b.id || `t${Date.now().toString(36)}`), tipo: tipoDe(b.tipo), titulo: tipoDe(b.tipo) === 'instagram' ? titulo.replace(/^@/, '').replace(/\s/g, '') : titulo, sub: limpa(b.sub, 60) || undefined };
    const i = l.findIndex((x) => x.id === t.id);
    if (i >= 0) l[i] = t; else l.unshift(t);
    grava(l);
    res.json({ ok: true, tarja: t });
  });
  app.post('/api/tarjas/apagar', (req, res) => { grava(ler().filter((x) => x.id !== String(req.body?.id ?? ''))); res.json({ ok: true }); });
  /** { id } (salva) ou { tipo, titulo, sub } (avulsa) · { segundos } (0 = fica até tirar) */
  app.post('/api/tarjas/mostrar', (req, res) => {
    const b = req.body ?? {};
    const salva = b.id ? ler().find((x) => x.id === String(b.id)) : undefined;
    const tipo = salva?.tipo ?? tipoDe(b.tipo);
    const titulo = salva?.titulo ?? limpa(b.titulo, 50);
    if (!titulo) return res.json({ ok: false, error: 'tarja vazia' });
    const seg = Number.isFinite(Number(b.segundos)) ? Math.max(0, Math.min(120, Number(b.segundos))) : 8;
    if (timer) { clearTimeout(timer); timer = null; }
    noAr = salva?.id ?? 'avulsa';
    deps.patch({ tarja: { on: true, tipo, titulo, sub: salva?.sub ?? (limpa(b.sub, 60) || undefined), at: Date.now() } } as Partial<OverlayState>);
    if (seg > 0) timer = setTimeout(tirar, seg * 1000);
    res.json({ ok: true });
  });
  app.post('/api/tarjas/tirar', (_req, res) => { tirar(); res.json({ ok: true }); });
}
