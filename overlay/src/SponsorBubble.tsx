import { useEffect, useMemo, useState } from 'react';
import type { OverlayState } from '@aranas/shared';
import { cardIsLight } from './sponsorPick.js';

const GREEN = '#33E02A';

export interface BubbleSlot { url: string; tone: 'light' | 'dark' }

const clamp = (x: number) => Math.min(1, Math.max(0, x));
/** mola simples (passa um pouco e volta) */
const backOut = (x: number) => { const c = 1.9; const t = clamp(x) - 1; return 1 + (c + 1) * t * t * t + c * t * t; };

/**
 * Desenho da bolinha num instante: `idx` = qual logo, `t` = ms desde que essa logo entrou,
 * `vis` = 0..1 (entrando/saindo), `clock` = ms totais (pro brilho do aro girar).
 * O mesmo desenho serve no ar (SponsorBubble) e na prévia em vídeo (Remotion).
 */
export function BubbleView({ slots, idx, t, every, size, vis, clock }: { slots: BubbleSlot[]; idx: number; t: number; every: number; size: number; vis: number; clock: number }) {
  if (!slots.length) return null;
  const cur = slots[idx % slots.length];
  const light = cardIsLight(cur.tone);
  const flip = backOut(t / 900); // vira como moeda na troca
  const prog = clamp(t / (every * 1000));
  const circ = Math.PI * (size + 4);
  const v = backOut(vis);
  return (
    <div style={{
      position: 'absolute', left: 40, bottom: 40, width: size, height: size, pointerEvents: 'none',
      opacity: clamp(vis * 1.5), transform: `scale(${0.6 + 0.4 * v})`, transformOrigin: '0% 100%',
    }}>
      {/* pré-carrega as logos (troca sem piscar) */}
      <div style={{ display: 'none' }}>{slots.map((s) => <img key={s.url} src={s.url} alt="" />)}</div>
      {/* aro verde com brilho girando */}
      <div style={{
        position: 'absolute', inset: -5, borderRadius: '50%',
        background: `conic-gradient(from ${(clock / 6000) * 360}deg, ${GREEN}, #0d3a0a, ${GREEN}, #0d3a0a, ${GREEN})`,
        boxShadow: `0 0 16px ${GREEN}88, 0 8px 18px rgba(0,0,0,.6)`,
      }} />
      {/* progresso até a próxima logo */}
      {slots.length > 1 && (
        <svg width={size + 10} height={size + 10} style={{ position: 'absolute', left: -5, top: -5, transform: 'rotate(-90deg)' }}>
          <circle cx={(size + 10) / 2} cy={(size + 10) / 2} r={size / 2 + 2} fill="none" stroke="rgba(255,255,255,.85)" strokeWidth={3}
            strokeDasharray={circ} strokeDashoffset={circ * prog} />
        </svg>
      )}
      <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', perspective: 600 }}>
        <div style={{
          position: 'absolute', inset: 0, borderRadius: '50%', overflow: 'hidden', display: 'grid', placeItems: 'center',
          background: light ? 'radial-gradient(circle at 35% 30%, #ffffff, #e4ebe5)' : 'radial-gradient(circle at 35% 30%, #1c2a22, #070c09)',
          transform: `rotateY(${(1 - flip) * 90}deg) scale(${0.8 + 0.2 * flip})`,
        }}>
          <img src={cur.url} alt="" style={{ width: '74%', height: '62%', objectFit: 'contain' }} />
        </div>
      </div>
    </div>
  );
}

/**
 * BOLINHA DOS PATROCINADORES — círculo pequeno no canto inferior esquerdo, com as logos do rodízio
 * (as ligadas na lista de patrocínio) passando em loop, uma a cada `every` s, virando como moeda.
 * Liga/desliga no painel (aba Jogo). Some sozinha quando o canto está ocupado (`hide`).
 */
export function SponsorBubble({ state, hide }: { state: OverlayState; hide: boolean }) {
  const cfg = state.bolha ?? { on: false, every: 6, size: 130 };
  const slots = useMemo(
    () => (state.sponsorRotation?.slots ?? []).filter((s) => s.enabled).map((s) => ({ url: s.url, tone: s.tone })),
    [state.sponsorRotation?.slots],
  );
  const every = Math.max(3, cfg.every || 6);
  const show = cfg.on && !hide && slots.length > 0;

  // relógio próprio (~30 quadros/s) só enquanto ela está na tela ou saindo
  const [now, setNow] = useState(() => performance.now());
  const [start] = useState(() => performance.now());
  const [vis, setVis] = useState(0);
  useEffect(() => {
    if (!show && vis <= 0) return;
    let raf = 0;
    let last = 0;
    const loop = (ts: number) => {
      if (ts - last > 30) {
        last = ts;
        setNow(ts);
        setVis((v) => clamp(v + (show ? 1 : -1) * 0.06));
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [show, vis <= 0]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!slots.length || (vis <= 0 && !show)) return null;
  const el = now - start;
  const idx = Math.floor(el / (every * 1000));
  return <BubbleView slots={slots} idx={idx} t={el - idx * every * 1000} every={every} size={cfg.size || 130} vis={vis} clock={el} />;
}
