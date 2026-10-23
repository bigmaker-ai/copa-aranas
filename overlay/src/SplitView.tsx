import { useEffect, useRef, useState } from 'react';
import { useOverlaySocket } from './useOverlaySocket.js';
import { SponsorCarousel } from './SponsorCarousel.js';

/**
 * TELA DIVIDIDA (cena "[CA] Tela dividida" — duas fontes navegador com esta página):
 *  ?view=split&layer=bg  → fundo animado (fica ATRÁS do jogo e da outra imagem)
 *  ?view=split&layer=top → molduras, títulos, logo da Copa e cards de patrocinador passando (fica NA FRENTE)
 * As janelas são as mesmas do servidor (dividida.ts: SPLIT_L / SPLIT_R).
 */
const L = { x: 50, y: 214, w: 890, h: 501 };
const R = { x: 980, y: 214, w: 890, h: 501 };
const GREEN = '#33E02A';
const DISP = "'Anton', Impact, sans-serif";
const COND = "'Barlow Condensed', 'Oswald', sans-serif";

function Fundo() {
  const bolas = useRef(Array.from({ length: 26 }, () => ({ x: Math.random() * 100, y: Math.random() * 100, s: 40 + Math.random() * 160, d: 14 + Math.random() * 18, o: 0.05 + Math.random() * 0.12, dl: -Math.random() * 20 })));
  return (
    <div style={{ position: 'fixed', inset: 0, overflow: 'hidden', background: 'radial-gradient(ellipse at 50% 40%, #0f2a17 0%, #07130b 55%, #030806 100%)' }}>
      <style>{`
        @keyframes sp-streak { from { transform: translateX(-60%) rotate(-28deg); } to { transform: translateX(160%) rotate(-28deg); } }
        @keyframes sp-float { 0%,100% { transform: translate(0,0); } 50% { transform: translate(30px,-40px); } }
        @keyframes sp-pulse { 0%,100% { opacity: .05; } 50% { opacity: .1; } }
      `}</style>
      {/* listrado diagonal (o mesmo da logo da Copa) */}
      <div style={{ position: 'absolute', inset: 0, background: 'repeating-linear-gradient(135deg, rgba(51,224,42,.035) 0 22px, transparent 22px 60px)' }} />
      {/* luzes desfocadas flutuando */}
      {bolas.current.map((b, i) => (
        <span key={i} style={{ position: 'absolute', left: `${b.x}%`, top: `${b.y}%`, width: b.s, height: b.s, borderRadius: '50%', background: GREEN, opacity: b.o, filter: 'blur(28px)', animation: `sp-float ${b.d}s ${b.dl}s ease-in-out infinite` }} />
      ))}
      {/* faixas de luz passando */}
      {[0, 1, 2].map((i) => (
        <span key={i} style={{ position: 'absolute', top: `${10 + i * 32}%`, left: 0, width: '40%', height: 4, background: `linear-gradient(90deg, transparent, ${GREEN}, transparent)`, opacity: 0.35, filter: 'blur(1px)', animation: `sp-streak ${7 + i * 2.5}s ${-i * 2.2}s linear infinite` }} />
      ))}
      <img src="/competition/copa-aranas.png" alt="" style={{ position: 'absolute', left: '50%', top: '50%', height: 760, transform: 'translate(-50%,-50%)', opacity: 0.06, filter: 'grayscale(1) brightness(2)', animation: 'sp-pulse 6s ease-in-out infinite' }} />
    </div>
  );
}

function Cards({ show, top = 768, width = 640 }: { show: boolean; top?: number; width?: number }) {
  return (
    <div style={{ position: 'absolute', left: '50%', top, transform: `translateX(-50%) translateY(${show ? 0 : 60}px)`, opacity: show ? 1 : 0, transition: 'all 700ms cubic-bezier(.16,1,.3,1) 500ms' }}>
      <SponsorCarousel width={width} />
    </div>
  );
}

function Moldura({ r, label, live, show, delay }: { r: typeof L; label?: string; live?: boolean; show: boolean; delay: number }) {
  return (
    <>
      <div style={{
        position: 'absolute', left: r.x - 6, top: r.y - 6, width: r.w + 12, height: r.h + 12, borderRadius: 16,
        border: `4px solid ${GREEN}`, boxShadow: `0 0 26px ${GREEN}99, inset 0 0 18px ${GREEN}55`,
        opacity: show ? 1 : 0, transform: show ? 'scale(1)' : 'scale(.96)', transition: `all 600ms cubic-bezier(.16,1,.3,1) ${show ? delay : 0}ms`,
      }} />
      <div style={{
        position: 'absolute', left: r.x, top: r.y - 64, display: 'flex', alignItems: 'center', gap: 12,
        opacity: show ? 1 : 0, transform: show ? 'translateY(0)' : 'translateY(20px)', transition: `all 600ms cubic-bezier(.16,1,.3,1) ${show ? delay + 150 : 0}ms`,
      }}>
        {live && <span style={{ background: '#ff3b30', color: '#fff', fontFamily: COND, fontWeight: 700, fontSize: 22, letterSpacing: 3, padding: '4px 14px', borderRadius: 8, boxShadow: '0 0 18px rgba(255,59,48,.6)' }}>● AO VIVO</span>}
        {label && <span style={{ fontFamily: DISP, fontSize: 40, color: '#fff', letterSpacing: 1.5, textShadow: '0 3px 10px rgba(0,0,0,.7)' }}>{label}</span>}
      </div>
    </>
  );
}

export function SplitView() {
  const { state } = useOverlaySocket();
  const layer = new URLSearchParams(location.search).get('layer') ?? 'top';
  if (layer === 'bg') return <Fundo />;
  // BATE-PAPO (cena "[CA] Bate-papo", ?modo=bate): 2 ou 3 janelas, as posições vêm do servidor (batepapo.ts)
  if (new URLSearchParams(location.search).get('modo') === 'bate') {
    const b = state.bate;
    const on = !!b?.on || new URLSearchParams(location.search).get('preview') === '1';
    const rects = b?.rects?.length ? b.rects : [L, R];
    return (
      <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}>
        <style>{`@keyframes sp-card { 0% { transform: translateX(110%); opacity: 0; } 12% { transform: translateX(0); opacity: 1; } 88% { transform: translateX(0); opacity: 1; } 100% { transform: translateX(-110%); opacity: 0; } }`}</style>
        <div style={{ position: 'absolute', left: '50%', top: 34, transform: `translateX(-50%) translateY(${on ? 0 : -30}px)`, opacity: on ? 1 : 0, transition: 'all 700ms cubic-bezier(.16,1,.3,1) 400ms' }}>
          <img src="/competition/copa-aranas.png" alt="" style={{ height: 92, filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.6))' }} />
        </div>
        {rects.map((r, i) => <Moldura key={i} r={r} show={on} delay={600 + i * 150} />)}
        <Cards show={on} top={rects.length > 2 ? 892 : 768} width={rects.length > 2 ? 470 : 640} />
      </div>
    );
  }
  const sp = state.split;
  // &preview=1: mostra as molduras pra conferir o visual (sem pôr nada no ar)
  const show = !!sp?.on || new URLSearchParams(location.search).get('preview') === '1';
  return (
    <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}>
      <style>{`@keyframes sp-card { 0% { transform: translateX(110%); opacity: 0; } 12% { transform: translateX(0); opacity: 1; } 88% { transform: translateX(0); opacity: 1; } 100% { transform: translateX(-110%); opacity: 0; } }`}</style>
      {/* topo: logo + campeonato */}
      <div style={{ position: 'absolute', left: '50%', top: 34, transform: `translateX(-50%) translateY(${show ? 0 : -30}px)`, opacity: show ? 1 : 0, transition: 'all 700ms cubic-bezier(.16,1,.3,1) 400ms', display: 'flex', alignItems: 'center', gap: 16 }}>
        <img src="/competition/copa-aranas.png" alt="" style={{ height: 92, filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.6))' }} />
      </div>
      {/* sem texto em cima das telas (pedido): só o selo AO VIVO no jogo */}
      <Moldura r={L} live show={show} delay={650} />
      <Moldura r={R} show={show} delay={800} />
      <Cards show={show} />
    </div>
  );
}
