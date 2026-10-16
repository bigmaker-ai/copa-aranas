import { staticFile } from 'remotion';
import { FONT_DISPLAY, copa } from './theme.js';

/** peças comuns das animações de jogo (substituição, cartão, telas de período) */

export const asset = (url?: string) => {
  if (!url) return undefined;
  if (/^(https?:|blob:|data:)/.test(url)) return url;
  try {
    return staticFile(url.replace(/^\/+/, ''));
  } catch {
    return url;
  }
};

/** foto com o ROSTO no centro (gerada por scripts/rostos.py; o servidor cai na original se faltar) */
export const rosto = (url?: string) => (url ? url.replace(/^\/?(players|coaches)\//, '/rostos/$1/') : url);

/** polígono facetado (cantos cortados) — mesma linguagem do placar/gol */
export function facet(w: number, h: number, c = 26): string {
  return [[c, 0], [w - c, 0], [w, c], [w, h - c], [w - c, h], [c, h], [0, h - c], [0, c]].map((p) => p.join(',')).join(' ');
}

/** painel escuro com borda verde brilhante */
export const Panel: React.FC<{ w: number; h: number; glow?: string; children?: React.ReactNode; cut?: number }> = ({
  w, h, glow = copa.green, children, cut = 26,
}) => (
  <div style={{ position: 'relative', width: w, height: h }}>
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{
      position: 'absolute', inset: 0, overflow: 'visible',
      filter: `drop-shadow(0 0 8px ${glow}) drop-shadow(0 18px 40px rgba(0,0,0,0.65))`,
    }}>
      <defs>
        <linearGradient id={`pg-${w}-${h}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={copa.panelTop} />
          <stop offset="1" stopColor={copa.panelBottom} />
        </linearGradient>
      </defs>
      <polygon points={facet(w, h, cut)} fill={`url(#pg-${w}-${h})`} />
      <polygon points={facet(w, h, cut)} fill="none" stroke={glow} strokeWidth={3} strokeLinejoin="round" />
    </svg>
    <div style={{ position: 'absolute', inset: 0 }}>{children}</div>
  </div>
);

/** foto redonda do jogador; sem foto → o número grande */
export const Photo: React.FC<{ src?: string; number?: number; size: number; ring: string }> = ({ src, number, size, ring }) => {
  const url = asset(rosto(src));
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%', overflow: 'hidden', flex: 'none',
      border: `4px solid ${ring}`, background: '#0b130d', display: 'grid', placeItems: 'center',
      boxShadow: `0 0 18px ${ring}66`,
    }}>
      {url ? (
        <img src={url} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center' }} />
      ) : (
        <span style={{ fontFamily: FONT_DISPLAY, fontSize: size * 0.48, color: '#fff' }}>{number ?? ''}</span>
      )}
    </div>
  );
};

export const Crest: React.FC<{ src?: string; size: number }> = ({ src, size }) => {
  const url = asset(src);
  return url ? (
    <img src={url} style={{ width: size, height: size, objectFit: 'contain', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.6))' }} />
  ) : (
    <div style={{ width: size, height: size }} />
  );
};

/* ── logo sem a borda transparente: muitos PNG de patrocinador vêm com muito espaço vazio em
   volta e ficam minúsculos no card. Recorta só a parte desenhada (uma vez por logo, no navegador). ── */
const trimCache = new Map<string, string>();
const trimWait = new Map<string, Promise<string>>();
export function trimLogo(url: string): Promise<string> {
  const hit = trimCache.get(url);
  if (hit) return Promise.resolve(hit);
  let p = trimWait.get(url);
  if (p) return p;
  p = new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth, h = img.naturalHeight;
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, w, h).data;
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          if (d[(y * w + x) * 4 + 3] > 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
        if (x1 < 0 || (x0 < 4 && y0 < 4 && x1 > w - 5 && y1 > h - 5)) { trimCache.set(url, url); return resolve(url); }
        const o = document.createElement('canvas');
        o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
        o.getContext('2d')!.drawImage(img, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
        const out = o.toDataURL('image/png');
        trimCache.set(url, out);
        resolve(out);
      } catch {
        trimCache.set(url, url);
        resolve(url);
      }
    };
    img.onerror = () => { trimCache.set(url, url); resolve(url); };
    img.src = url;
  });
  trimWait.set(url, p);
  return p;
}
