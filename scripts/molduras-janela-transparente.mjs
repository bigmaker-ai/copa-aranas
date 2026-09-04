/**
 * Deixa a JANELA VERDE das molduras de patrocínio TRANSPARENTE (sem mexer no
 * resto da arte). Assim o jogo entra por baixo e cada arte recorta o jogo na
 * sua própria janela — não precisa padronizar as artes.
 *
 * Flood-fill a partir do centro: pega só o bloco de verde conectado (a janela),
 * não o verde solto do branding.
 *
 * Rode:  node scripts/molduras-janela-transparente.mjs
 * Saída: 00 - Arquivos/02 - Patrocinadores/molduras-patrocinio/<arquivo>.png
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Jimp } from 'jimp';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const SRC = path.join(ROOT, '..', '00 - Arquivos', '02 - Patrocinadores', 'artes lado tela');
const OUT = path.join(ROOT, '..', '00 - Arquivos', '02 - Patrocinadores', 'molduras-patrocinio');

const isGreen = (r, g, b, a) => a > 120 && g > 110 && r < 120 && g - r > 45 && g - b > 20;

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) fs.unlinkSync(path.join(OUT, f));

const files = fs.readdirSync(SRC).filter((f) => /\.png$/i.test(f));
console.log(`${files.length} artes\n`);

for (const f of files) {
  const img = await Jimp.read(path.join(SRC, f));
  const { width: W, height: H, data } = img.bitmap;
  const idx = (x, y) => (y * W + x) * 4;

  // acha uma semente verde perto do centro
  let seed = null;
  outer: for (let ry = 0; ry < 220; ry += 4) {
    for (let rx = 0; rx < 320; rx += 4) {
      for (const [sx, sy] of [
        [Math.floor(W / 2) + rx, Math.floor(H / 2) + ry],
        [Math.floor(W / 2) - rx, Math.floor(H / 2) + ry],
        [Math.floor(W / 2) + rx, Math.floor(H / 2) - ry],
        [Math.floor(W / 2) - rx, Math.floor(H / 2) - ry],
      ]) {
        if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
        const i = idx(sx, sy);
        if (isGreen(data[i], data[i + 1], data[i + 2], data[i + 3])) { seed = [sx, sy]; break outer; }
      }
    }
  }
  if (!seed) { console.log(`⚠ ${f}: sem janela verde — copiei sem mexer`); await img.write(path.join(OUT, f)); continue; }

  // flood fill (BFS) do bloco verde conectado
  const seen = new Uint8Array(W * H);
  const q = [seed];
  let painted = 0;
  while (q.length) {
    const [x, y] = q.pop();
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    const p = y * W + x;
    if (seen[p]) continue;
    seen[p] = 1;
    const i = p * 4;
    if (!isGreen(data[i], data[i + 1], data[i + 2], data[i + 3])) continue;
    data[i + 3] = 0; // transparente
    painted++;
    q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }

  // suaviza a borda: pixels quase-verdes na fronteira ficam semi-transparentes
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = idx(x, y);
      if (data[i + 3] === 0) continue;
      const near =
        data[idx(x + 1, y) + 3] === 0 || data[idx(x - 1, y) + 3] === 0 ||
        data[idx(x, y + 1) + 3] === 0 || data[idx(x, y - 1) + 3] === 0;
      if (near && isGreen(data[i], data[i + 1], data[i + 2], 255)) data[i + 3] = 60;
    }
  }

  await img.write(path.join(OUT, f));
  console.log(`${f.replace('Moldura - ', '').padEnd(40)} janela ~${painted} px -> transparente`);
}

console.log(`\nOK -> ${OUT}`);
