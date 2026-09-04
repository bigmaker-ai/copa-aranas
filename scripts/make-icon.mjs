// Gera control-panel/public/icon-192.png e icon-512.png (ícone verde + play branco)
// para o apple-touch-icon (iOS não aceita SVG) e o manifest.
import { Jimp } from 'jimp';
import path from 'node:path';

const OUT = path.resolve(process.cwd(), 'control-panel', 'public');

function make(size) {
  const img = new Jimp({ width: size, height: size, color: 0x0a0d12ff });
  const g1 = { r: 0x2e, g: 0xe0, b: 0x6a };
  const g2 = { r: 0x15, g: 0x80, b: 0x3d };
  const pad = Math.round(size * 0.08);
  const r = Math.round(size * 0.2); // raio do canto
  const inSq = (x, y) => {
    if (x < pad || x > size - pad || y < pad || y > size - pad) return false;
    // cantos arredondados
    const cx = Math.min(Math.max(x, pad + r), size - pad - r);
    const cy = Math.min(Math.max(y, pad + r), size - pad - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r || (x >= pad + r && x <= size - pad - r) || (y >= pad + r && y <= size - pad - r);
  };
  // triângulo de play
  const tri = (x, y) => {
    const ax = size * 0.4,
      ay = size * 0.3,
      bx = size * 0.4,
      by = size * 0.7,
      dx = size * 0.68,
      dy = size * 0.5;
    const s1 = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    const s2 = (dx - bx) * (y - by) - (dy - by) * (x - bx);
    const s3 = (ax - dx) * (y - dy) - (ay - dy) * (x - dx);
    return s1 <= 0 && s2 <= 0 && s3 <= 0;
  };
  img.scan(0, 0, size, size, (x, y, idx) => {
    if (!inSq(x, y)) return;
    const t = y / size;
    let r8 = Math.round(g1.r + (g2.r - g1.r) * t);
    let g8 = Math.round(g1.g + (g2.g - g1.g) * t);
    let b8 = Math.round(g1.b + (g2.b - g1.b) * t);
    if (tri(x, y)) {
      r8 = 0x04;
      g8 = 0x22;
      b8 = 0x0f;
    }
    img.bitmap.data[idx] = r8;
    img.bitmap.data[idx + 1] = g8;
    img.bitmap.data[idx + 2] = b8;
    img.bitmap.data[idx + 3] = 255;
  });
  return img;
}

for (const s of [192, 512, 180]) {
  const img = make(s);
  const name = s === 180 ? 'apple-touch-icon.png' : `icon-${s}.png`;
  await img.write(path.join(OUT, name));
  console.log('gerado', name);
}
