/**
 * Gera o MOLDE que o designer usa pra padronizar as 25 molduras de patrocínio.
 * PNG 1920x1080: retângulo verde marcando a janela do jogo (igual em todas as artes).
 *
 * Rode:  node scripts/molde-patrocinio.mjs
 * Saída: 00 - Arquivos/02 - Patrocinadores/MOLDE - janela do jogo.png
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Jimp } from 'jimp';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const OUT = path.join(ROOT, '..', '00 - Arquivos', '02 - Patrocinadores', 'MOLDE - janela do jogo.png');

// janela padrão do jogo (16:9) — MESMA em todas as artes
const WIN = { x: 150, y: 145, w: 1360, h: 765 };
const GREEN = 0x00b84aff; // verde de chroma

const img = new Jimp({ width: 1920, height: 1080, color: 0x101418ff });

// preenche a janela de verde
img.scan(WIN.x, WIN.y, WIN.w, WIN.h, function (x, y, i) {
  const d = this.bitmap.data;
  d[i] = 0x00; d[i + 1] = 0xb8; d[i + 2] = 0x4a; d[i + 3] = 0xff;
});

// borda branca de 4px na janela
const border = (bx, by, bw, bh, t) => {
  img.scan(bx, by, bw, t, (x, y, i) => { const d = img.bitmap.data; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = 255; });
  img.scan(bx, by + bh - t, bw, t, (x, y, i) => { const d = img.bitmap.data; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = 255; });
  img.scan(bx, by, t, bh, (x, y, i) => { const d = img.bitmap.data; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = 255; });
  img.scan(bx + bw - t, by, t, bh, (x, y, i) => { const d = img.bitmap.data; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = 255; });
};
border(WIN.x, WIN.y, WIN.w, WIN.h, 4);

await img.write(OUT);
console.log('MOLDE ->', OUT);
console.log(`Janela do jogo: x=${WIN.x} y=${WIN.y} ${WIN.w}x${WIN.h}  (16:9)`);
console.log('Bordas livres p/ o patrocinador: esquerda 150 | topo 145 | direita 410 | baixo 170');
