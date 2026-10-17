import { useEffect, useState } from 'react';
import { SPONSOR_ARTS } from './sponsorArts.js';

const GREEN = '#33E02A';
const COND = "'Barlow Condensed', 'Oswald', sans-serif";

/**
 * CARDS DOS PATROCINADORES PASSANDO EM LOOP (entra pela direita, fica, sai pela esquerda) — um a cada
 * `every` segundos, em ordem aleatória. Usado na tela dividida e no "Começaremos em instantes".
 */
export function SponsorCarousel({ width, every = 5, label = true, show = true, style }: { width: number; every?: number; label?: boolean; show?: boolean; style?: React.CSSProperties }) {
  const [lista] = useState(() => [...SPONSOR_ARTS].map((s) => `/sponsors-arte/card-png/${encodeURIComponent(s)}.png`).sort(() => Math.random() - 0.5));
  const [i, setI] = useState(0);
  useEffect(() => {
    if (lista.length < 2) return;
    const t = setInterval(() => setI((x) => x + 1), every * 1000);
    return () => clearInterval(t);
  }, [lista.length, every]);
  if (!lista.length) return null;
  const cur = lista[i % lista.length];
  const h = Math.round(width * (289 / 1056)); // proporção do card-png (com a margem da sombra)
  return (
    <div style={{ textAlign: 'center', opacity: show ? 1 : 0, transition: 'opacity 600ms ease', ...style }}>
      <style>{`@keyframes spc-card { 0% { transform: translateX(110%); opacity: 0; } 10% { transform: translateX(0); opacity: 1; } 90% { transform: translateX(0); opacity: 1; } 100% { transform: translateX(-110%); opacity: 0; } }`}</style>
      {label && <div style={{ fontFamily: COND, fontWeight: 700, fontSize: Math.round(width / 34), letterSpacing: 6, color: GREEN, marginBottom: 2, textShadow: '0 2px 6px rgba(0,0,0,.8)' }}>OFERECIMENTO</div>}
      {/* pré-carrega todos (a troca fica instantânea) */}
      <div style={{ display: 'none' }}>{lista.map((u) => <img key={u} src={u} alt="" />)}</div>
      <div style={{ position: 'relative', width, height: h, overflow: 'hidden' }}>
        <img key={cur + i} src={cur} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', animation: `spc-card ${every}s ease both` }} />
      </div>
    </div>
  );
}
