import type { Express } from 'express';
import { currentProgramScene, obsRaw } from './obs.js';

/**
 * PRÉVIA DA TRANSMISSÃO no app: uma foto pequena (640×360, JPEG) do que está NO AR, várias vezes
 * por segundo. Leve de propósito (~0,3–0,6 Mbps por celular, só no Wi-Fi local, não usa internet):
 *  - o PC tira UMA foto e entrega a mesma pra todos os celulares (mais gente olhando não pesa no OBS)
 *  - só tira foto enquanto alguém está com a aba aberta (o celular pede a próxima depois de receber a anterior)
 *  - "fluida" = até ~2 fotos/s; "econômica" = 1 a cada 2 s
 */

const INTERVALO = { fluida: 500, economica: 2000 } as const;
type Modo = keyof typeof INTERVALO;

export function registerPrevia(app: Express) {
  let foto: { buf: Buffer; at: number; cena: string } | null = null;
  let tirando: Promise<void> | null = null;
  let falhas = 0;

  async function tira() {
    try {
      const cena = await currentProgramScene();
      if (!cena) throw new Error('sem cena');
      const obs = await obsRaw();
      const r = (await obs.call('GetSourceScreenshot', { sourceName: cena, imageFormat: 'jpg', imageWidth: 640, imageHeight: 360, imageCompressionQuality: 60 } as any)) as { imageData?: string };
      const d = r.imageData ?? '';
      const b64 = d.includes(',') ? d.slice(d.indexOf(',') + 1) : d;
      if (!b64) throw new Error('foto vazia');
      foto = { buf: Buffer.from(b64, 'base64'), at: Date.now(), cena };
      falhas = 0;
    } catch {
      falhas++;
    }
  }

  app.get('/api/previa.jpg', async (req, res) => {
    const modo: Modo = req.query.modo === 'economica' ? 'economica' : 'fluida';
    // OBS fechado / dando erro: não insiste a cada pedido (espera um pouco)
    const velha = !foto || Date.now() - foto.at >= INTERVALO[modo] - 50;
    if (velha && !(falhas > 3 && foto && Date.now() - foto.at < 5000)) {
      tirando ??= tira().finally(() => { tirando = null; });
      await tirando;
    }
    res.set('Cache-Control', 'no-store');
    if (!foto) return res.status(503).json({ ok: false, error: 'o OBS não respondeu (está aberto?)' });
    res.set('X-Cena', encodeURIComponent(foto.cena));
    res.set('X-Idade', String(Date.now() - foto.at));
    res.type('jpg').send(foto.buf);
  });
}
