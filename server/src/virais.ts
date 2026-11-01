import type { Express } from 'express';
import { displayMs, PERIOD_SHORT, type OverlayState } from '@aranas/shared';
import { dados } from './dados.js';
import { carimbo, recortar } from './cortes.js';
import type { GravacaoCtl } from './locucao.js';

/**
 * VIRAIS: lances que podem viralizar, recortados da gravação do PROGRAMA (o que foi ao ar).
 *  - ⏺ GRAVAR AGORA: marca o começo; tocar de novo fecha e salva
 *  - JÁ ACONTECEU: salva os últimos 20 s / 40 s / 1 / 2 / 3 min (ninguém apertou na hora)
 *   14 - Virais/Horizontal/Viral - <data hora> - <placar> <minuto>.mp4
 *   14 - Virais/Vertical/…  (pra stories/reels/TikTok, fundo da Copa com a logo em cima)
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ANTES = [20, 40, 60, 120, 180];
/** gravação esquecida ligada: fecha sozinha */
const MAX_MS = 10 * 60_000;

type Item = { id: string; nome: string; secs: number; estado: 'salvando' | 'pronto' | 'erro'; erro?: string; horizontal?: string; vertical?: string; at: number };

export function registerVirais(app: Express, deps: { gravacao: GravacaoCtl; get: () => OverlayState }) {
  let rec: { t0: number; liguei: boolean } | null = null;
  const lista: Item[] = [];

  /** "TDG 1x0 ARA 23' 1ºT" pro nome do arquivo */
  function legenda() {
    const s = deps.get();
    const sig = (side: 'home' | 'away') => (s.teams?.[side]?.shortName || s.teams?.[side]?.name || '').toString().slice(0, 12);
    const placar = `${sig('home')} ${s.score?.home ?? 0}x${s.score?.away ?? 0} ${sig('away')}`.trim();
    const min = s.clock?.period && s.clock.period !== 'PRE' ? ` ${Math.floor(displayMs(s.clock) / 60000) + 1}' ${PERIOD_SHORT[s.clock.period] ?? ''}`.trimEnd() : '';
    return `${placar}${min}`;
  }

  function salvar(t0: number, t1: number, desligar = false) {
    const it: Item = { id: `v${Date.now().toString(36)}`, nome: `Viral - ${carimbo(t0)} - ${legenda()}`, secs: Math.round((t1 - t0) / 1000), estado: 'salvando', at: Date.now() };
    lista.unshift(it);
    lista.splice(12);
    void (async () => {
      try {
        await sleep(2500); // o OBS termina de escrever o trecho
        const out = await recortar(deps.gravacao.trechos(t0, t1), t0, t1, dados('14 - Virais'), it.nome);
        Object.assign(it, { estado: 'pronto', horizontal: out.horizontal, vertical: out.vertical });
        console.log('[virais] salvo:', out.horizontal);
      } catch (e) {
        Object.assign(it, { estado: 'erro', erro: (e as Error).message });
        console.log('[virais] falhou:', (e as Error).message);
      } finally {
        if (desligar) void deps.gravacao.stop().catch(() => {});
      }
    })();
    return it;
  }

  async function garanteGravando(): Promise<{ ok: boolean; liguei: boolean; error?: string }> {
    const g = deps.gravacao;
    if (g.estado().recording) return { ok: true, liguei: false };
    try { await g.start(); } catch (e) { return { ok: false, liguei: false, error: `não consegui ligar a gravação do OBS: ${(e as Error).message}` }; }
    for (let i = 0; i < 50 && !g.estado().recording; i++) await sleep(100);
    return g.estado().recording ? { ok: true, liguei: true } : { ok: false, liguei: false, error: 'o OBS não começou a gravar — ele está aberto?' };
  }

  const jogoRolando = () => { const c = deps.get().clock; return c.running && ['1H', '2H', 'ET1', 'ET2'].includes(c.period); };
  function fechar() {
    if (!rec) return null;
    const r = rec;
    rec = null;
    return salvar(r.t0, Date.now(), r.liguei && !jogoRolando());
  }
  setInterval(() => { if (rec && Date.now() - rec.t0 > MAX_MS) fechar(); }, 2000);

  app.get('/api/virais', (_req, res) => {
    const g = deps.gravacao.estado();
    res.json({
      ok: true, gravando: !!rec, secs: rec ? Math.round((Date.now() - rec.t0) / 1000) : 0,
      // até quanto tempo pra trás dá pra salvar (a gravação do OBS precisa estar ligada)
      gravacaoLigada: g.recording, desdeSeg: g.recording ? Math.round((Date.now() - (deps.gravacao.trechos(0, Date.now())[0]?.start ?? Date.now())) / 1000) : 0,
      antes: ANTES,
      lista: lista.map(({ id, nome, secs, estado, erro, at }) => ({ id, nome, secs, estado, erro, at })),
    });
  });
  app.post('/api/virais/agora', async (_req, res) => {
    if (rec) { const it = fechar(); return res.json({ ok: true, gravando: false, item: it }); }
    const g = await garanteGravando();
    if (!g.ok) return res.json({ ok: false, error: g.error });
    rec = { t0: Date.now(), liguei: g.liguei };
    res.json({ ok: true, gravando: true });
  });
  app.post('/api/virais/antes', (req, res) => {
    const seg = Number(req.body?.seg);
    if (!ANTES.includes(seg)) return res.json({ ok: false, error: 'tempo inválido' });
    const g = deps.gravacao.estado();
    if (!g.recording) return res.json({ ok: false, error: 'a gravação do jogo não está ligada — ela liga sozinha quando a bola rola (ou ligue no painel). Use ⏺ GRAVAR AGORA.' });
    const agora = Date.now();
    const inicio = deps.gravacao.trechos(0, agora)[0]?.start ?? agora;
    const t0 = Math.max(inicio, agora - seg * 1000);
    if (agora - t0 < 3000) return res.json({ ok: false, error: 'a gravação acabou de começar — ainda não tem esse trecho' });
    const it = salvar(t0, agora);
    res.json({ ok: true, item: it, curto: agora - t0 < seg * 1000 - 1500 ? Math.round((agora - t0) / 1000) : 0 });
  });
}
