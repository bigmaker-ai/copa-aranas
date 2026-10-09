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
  const url = asset(src);
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%', overflow: 'hidden', flex: 'none',
      border: `4px solid ${ring}`, background: '#0b130d', display: 'grid', placeItems: 'center',
      boxShadow: `0 0 18px ${ring}66`,
    }}>
      {url ? (
        <img src={url} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />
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
