import { useEffect, useRef, useState } from 'react';
import type { OverlayState } from '@aranas/shared';

/**
 * TARJAS da aba Overlays do app: nome de quem aparece na transmissão (com o cargo embaixo), @ do
 * Instagram, ou um texto qualquer. Entra deslizando do canto inferior esquerdo e sai do mesmo jeito.
 */
const GREEN = '#33e02a';
const COND = '"Barlow Condensed", "Bahnschrift", "Arial Narrow", sans-serif';
const CSS = `
@keyframes trj-in { 0% { clip-path: inset(0 100% 0 0); transform: translateX(-30px); } 100% { clip-path: inset(0 0 0 0); transform: none; } }
@keyframes trj-out { 0% { clip-path: inset(0 0 0 0); opacity: 1; } 100% { clip-path: inset(0 100% 0 0); opacity: 0; } }
@keyframes trj-bar { 0% { transform: scaleY(0); } 100% { transform: scaleY(1); } }
@keyframes trj-sub { 0% { opacity: 0; transform: translateY(10px); } 100% { opacity: 1; transform: none; } }
`;

function IconeInsta() {
  return (
    <div style={{ width: 64, height: 64, borderRadius: 18, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'radial-gradient(circle at 30% 107%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285AEB 90%)' }}>
      <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4.2" /><circle cx="17.4" cy="6.6" r="1.2" fill="#fff" stroke="none" /></svg>
    </div>
  );
}

export function TarjaLayer({ state }: { state: OverlayState }) {
  const t = state.tarja;
  // mantém a última na tela enquanto anima a saída
  const [mostrando, setMostrando] = useState<NonNullable<OverlayState['tarja']> | null>(null);
  const [saindo, setSaindo] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (t?.on) { setMostrando(t); setSaindo(false); return; }
    if (!mostrando) return;
    setSaindo(true);
    timer.current = setTimeout(() => { setMostrando(null); setSaindo(false); }, 600);
  }, [t?.on, t?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mostrando) return null;
  const insta = mostrando.tipo === 'instagram';
  const titulo = insta ? `@${mostrando.titulo.replace(/^@/, '')}` : mostrando.titulo;
  return (
    <div key={mostrando.at} style={{ position: 'absolute', left: 70, bottom: 92, display: 'flex', alignItems: 'stretch', pointerEvents: 'none', animation: saindo ? 'trj-out .55s ease-in both' : 'trj-in .7s cubic-bezier(.2,.9,.25,1) both' }}>
      <style>{CSS}</style>
      <div style={{ width: 10, background: GREEN, borderRadius: '6px 0 0 6px', transformOrigin: 'bottom', animation: 'trj-bar .45s ease-out both', boxShadow: `0 0 18px ${GREEN}` }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '14px 30px 14px 22px', background: 'linear-gradient(90deg, rgba(8,14,10,.96), rgba(14,24,17,.92))', borderRadius: '0 14px 14px 0', boxShadow: '0 16px 40px rgba(0,0,0,.55)' }}>
        {insta && <IconeInsta />}
        <div>
          <div style={{ fontFamily: COND, fontWeight: 800, fontSize: 50, color: '#fff', letterSpacing: 1, lineHeight: 1, textTransform: insta ? 'none' : 'uppercase' }}>{titulo}</div>
          {mostrando.sub && <div style={{ fontFamily: COND, fontWeight: 600, fontSize: 28, color: GREEN, letterSpacing: 2, marginTop: 6, textTransform: 'uppercase', animation: 'trj-sub .5s .35s ease-out both' }}>{mostrando.sub}</div>}
        </div>
      </div>
    </div>
  );
}
