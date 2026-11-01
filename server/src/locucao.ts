import type { Express } from 'express';
import { dados } from './dados.js';
import { carimbo, limpaNome, recortar, type Trecho } from './cortes.js';

/**
 * GRAVAÇÃO AUTOMÁTICA DO PATROCINADOR: toda vez que a tela de um patrocinador entra no ar (tocou na
 * logo no app, ou entrou sozinha), o trecho do PROGRAMA (a tela do patrocinador + a voz da mesa) é
 * salvo — sem botão. Trocou de patrocinador = fecha um e começa o outro; saiu = fecha.
 *   11 - Locuções patrocinadores/<Patrocinador>/Horizontal/<Patrocinador> - <data hora>.mp4
 *   11 - Locuções patrocinadores/<Patrocinador>/Vertical/…  (pra stories/reels, fundo da Copa)
 *  - se o OBS não estava gravando, liga a gravação e (fora do jogo) desliga no fim
 */

export interface GravacaoCtl {
  estado: () => { recording: boolean; curPath: string; partStart: number };
  start: () => Promise<unknown>;
  stop: () => Promise<unknown>;
  segurar: (on: boolean) => void;
  trechos: (t0: number, t1: number) => Trecho[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** no máximo (patrocinador esquecido no ar): fecha o arquivo e começa outro */
const MAX_MS = 10 * 60_000;

export function registerLocucao(app: Express, deps: { gravacao: GravacaoCtl; patrocinador: () => string; jogoRolando: () => boolean }) {
  let rec: { t0: number; marca: string } | null = null;
  let ultimo: { marca: string; file: string; estado: 'salvando' | 'pronto' | 'erro'; erro?: string; secs: number } | null = null;
  let ligando = false;
  let liguei = false; // fomos nós que ligamos a gravação do OBS (desliga quando não tiver mais patrocinador)

  async function comeca(marca: string) {
    const g = deps.gravacao;
    if (!g.estado().recording) {
      ligando = true;
      try {
        await g.start();
        for (let i = 0; i < 50 && !g.estado().recording; i++) await sleep(100);
        liguei = g.estado().recording;
      } catch (e) {
        console.log('[patrocinio-gravacao] não liguei a gravação do OBS:', (e as Error).message);
      } finally { ligando = false; }
      if (!g.estado().recording) return;
    }
    rec = { t0: Date.now(), marca };
    console.log(`[patrocinio-gravacao] gravando ${marca}`);
  }

  function fecha() {
    if (!rec) return;
    const r = rec;
    rec = null;
    const t1 = Date.now();
    const marca = limpaNome(r.marca || 'Patrocinador');
    const nome = `${marca} - ${carimbo(r.t0)}`;
    const meu: NonNullable<typeof ultimo> = { marca, file: nome, estado: 'salvando', secs: Math.round((t1 - r.t0) / 1000) };
    ultimo = meu;
    void (async () => {
      try {
        await sleep(2500); // o OBS termina de escrever o trecho
        const out = await recortar(deps.gravacao.trechos(r.t0 - 500, t1 + 500), r.t0 - 500, t1 + 500, dados('11 - Locuções patrocinadores', marca), nome);
        meu.file = out.horizontal;
        meu.estado = 'pronto';
        console.log('[patrocinio-gravacao] salvo:', out.horizontal);
      } catch (e) {
        meu.estado = 'erro';
        meu.erro = (e as Error).message;
        console.log('[patrocinio-gravacao] falhou:', meu.erro);
      } finally {
        // ligamos só pra isso e o jogo não está rolando: desliga
        if (liguei && !rec && !deps.jogoRolando()) { liguei = false; void deps.gravacao.stop().catch(() => {}); }
      }
    })();
  }

  setInterval(() => {
    if (ligando) return;
    const m = deps.patrocinador();
    if (rec && (m !== rec.marca || Date.now() - rec.t0 > MAX_MS)) fecha();
    if (m && !rec) void comeca(m);
  }, 500);

  app.get('/api/locucao', (_req, res) => {
    res.json({ ok: true, auto: true, gravando: !!rec, secs: rec ? Math.round((Date.now() - rec.t0) / 1000) : 0, marca: rec?.marca ?? '', ultimo });
  });
  // o botão antigo do app: agora é automático
  app.post('/api/locucao/inicio', (_req, res) => res.json({ ok: false, error: 'agora é automático: é só colocar o patrocinador no ar' }));
  app.post('/api/locucao/fim', (_req, res) => res.json({ ok: false, error: 'agora é automático: tire o patrocinador do ar' }));
}
