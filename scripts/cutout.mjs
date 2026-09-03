/**
 * Remove o fundo (branco/cinza de estúdio) das fotos dos jogadores por flood-fill
 * a partir das bordas — gera PNG com fundo transparente, sem escurecer o jogador.
 * Usado pelo build-rosters.mjs.
 */
import { Jimp } from 'jimp';

/** distância de cor rápida (0..~441) */
const dist = (r1, g1, b1, r2, g2, b2) =>
  Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);

/**
 * @param srcFile caminho da foto original
 * @returns Buffer PNG recortado
 */
export async function cutoutToPng(srcFile) {
  const img = await Jimp.read(srcFile);
  // não precisa de 1000px pra um card de ~150px — reduz p/ acelerar e deixar o arquivo leve
  if (img.bitmap.width > 520) img.resize({ w: 520 });
  const w = img.bitmap.width;
  const h = img.bitmap.height;
  const data = img.bitmap.data; // RGBA

  const idx = (x, y) => (y * w + x) * 4;

  // cor de fundo = média dos 4 cantos
  let br = 0;
  let bg = 0;
  let bb = 0;
  for (const [x, y] of [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
  ]) {
    const i = idx(x, y);
    br += data[i];
    bg += data[i + 1];
    bb += data[i + 2];
  }
  br /= 4;
  bg /= 4;
  bb /= 4;

  // se o "fundo" não for claro (>200), provavelmente já é recorte -> devolve como está
  if ((br + bg + bb) / 3 < 195) {
    return img.getBuffer('image/png');
  }

  const TOL = 58; // dentro disso = fundo
  const SOFT = 40; // banda de transição (alpha parcial)
  const visited = new Uint8Array(w * h);
  const stack = [];

  // semeia por toda a borda
  for (let x = 0; x < w; x++) {
    stack.push([x, 0], [x, h - 1]);
  }
  for (let y = 0; y < h; y++) {
    stack.push([0, y], [w - 1, y]);
  }

  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const p = y * w + x;
    if (visited[p]) continue;
    visited[p] = 1;
    const i = p * 4;
    const d = dist(data[i], data[i + 1], data[i + 2], br, bg, bb);
    if (d > TOL + SOFT) continue; // faz parte do jogador -> para
    if (d <= TOL) data[i + 3] = 0;
    else data[i + 3] = Math.round((255 * (d - TOL)) / SOFT); // feather
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }

  // corta o excesso transparente em volta (bounding box do que sobrou opaco)
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX > minX && maxY > minY) {
    const pad = 6;
    const cx = Math.max(0, minX - pad);
    const cy = Math.max(0, minY - pad);
    img.crop({
      x: cx,
      y: cy,
      w: Math.min(maxX + pad, w) - cx,
      h: Math.min(maxY + pad, h) - cy,
    });
  }

  return img.getBuffer('image/png');
}
