import { useEffect, useRef, useState } from 'react';
import type { CraqueCand, OverlayState } from '@aranas/shared';
import { sponsorArt } from './sponsorArts.js';

const GREEN = '#33E02A';
const GOLD = '#ffd45a';
const DISP = "'Anton', Impact, sans-serif";
const COND = "'Barlow Condensed', 'Oswald', sans-serif";
/** foto com o rosto no centro (scripts/rostos.py; o servidor cai na original se faltar) */
const rosto = (u?: string) => (u ? u.replace(/^\/?(players|coaches)\//, '/rostos/$1/') : u);

/** troféu dourado (SVG) — taça, alças, haste e base */
function Trofeu({ size, glow }: { size: number; glow?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" style={{ filter: glow ? `drop-shadow(0 0 ${size / 6}px ${GOLD})` : 'drop-shadow(0 4px 8px rgba(0,0,0,.6))', overflow: 'visible' }}>
      <defs>
        <linearGradient id="tg" x1="0" x2="1">
          <stop offset="0" stopColor="#9a6a12" /><stop offset=".35" stopColor="#ffe9a3" /><stop offset=".55" stopColor="#f5c12e" /><stop offset="1" stopColor="#8a5a0c" />
        </linearGradient>
        <linearGradient id="tb" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#2a2f2c" /><stop offset="1" stopColor="#0b0e0c" /></linearGradient>
      </defs>
      <path d="M22 18 C10 18 8 40 30 46" fill="none" stroke="url(#tg)" strokeWidth="6" strokeLinecap="round" />
      <path d="M78 18 C90 18 92 40 70 46" fill="none" stroke="url(#tg)" strokeWidth="6" strokeLinecap="round" />
      <path d="M24 10 H76 V26 C76 46 64 58 50 58 C36 58 24 46 24 26 Z" fill="url(#tg)" />
      <path d="M33 14 V26 C33 38 39 46 46 49" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="3" strokeLinecap="round" />
      <rect x="45" y="57" width="10" height="13" fill="url(#tg)" />
      <path d="M34 70 H66 L70 78 H30 Z" fill="url(#tg)" />
      <rect x="26" y="78" width="48" height="12" rx="2" fill="url(#tb)" stroke="url(#tg)" strokeWidth="2" />
    </svg>
  );
}

/** rodízio pequeno de patrocinadores (as artes dos cards), troca a cada 4 s com fade */
function SponsorSlide({ state, h }: { state: OverlayState; h: number }) {
  const arts = (state.sponsorRotation?.slots ?? []).filter((s) => s.enabled).map((s) => sponsorArt(s.url)).filter(Boolean) as string[];
  const [i, setI] = useState(0);
  useEffect(() => {
    if (arts.length < 2) return;
    const t = setInterval(() => setI((x) => x + 1), 4000);
    return () => clearInterval(t);
  }, [arts.length]);
  if (!arts.length) return null;
  const w = Math.round(h * 4.3);
  return (
    <div style={{ position: 'relative', width: w, height: h, borderRadius: 14, overflow: 'hidden', border: `2px solid ${GREEN}88`, boxShadow: '0 10px 30px rgba(0,0,0,.55)', background: '#0c1512' }}>
      {arts.map((u, k) => (
        <img key={u} src={u} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: k === i % arts.length ? 1 : 0, transition: 'opacity 700ms ease' }} />
      ))}
    </div>
  );
}

function Card({ c, state, leader, fresh, seq }: { c: CraqueCand; state: OverlayState; leader: boolean; fresh: boolean; seq: number }) {
  const t = state.teams[c.team];
  return (
    <div style={{
      width: 168, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '14px 8px 10px', borderRadius: 18,
      background: leader ? 'linear-gradient(180deg, rgba(51,224,42,.20), rgba(51,224,42,.04))' : 'rgba(255,255,255,.04)',
      border: `2px solid ${leader ? GREEN : 'rgba(255,255,255,.12)'}`, position: 'relative',
      animation: 'cq-in 520ms cubic-bezier(.2,1.4,.4,1) both', transition: 'background 400ms, border-color 400ms',
    }}>
      <div style={{ position: 'relative', width: 112, height: 112 }}>
        <div style={{
          width: 112, height: 112, borderRadius: '50%', border: `4px solid ${t.color || GREEN}`, overflow: 'hidden', background: '#16201b',
          display: 'grid', placeItems: 'center', boxShadow: leader ? `0 0 22px ${GREEN}88` : undefined,
        }}>
          {c.photo ? <img src={rosto(c.photo)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : <span style={{ fontFamily: DISP, fontSize: 52, color: '#fff' }}>{c.number ?? '?'}</span>}
        </div>
        {t.logoUrl && <img src={t.logoUrl} alt="" style={{ position: 'absolute', right: -8, bottom: -6, width: 42, height: 42, objectFit: 'contain', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,.8))' }} />}
        {fresh && <span key={seq} style={{
          position: 'absolute', top: -10, right: -14, background: GREEN, color: '#041004', fontFamily: DISP, fontSize: 26, padding: '2px 10px', borderRadius: 14,
          animation: 'cq-plus 1600ms ease-out both', boxShadow: `0 0 16px ${GREEN}`,
        }}>+1</span>}
      </div>
      <div style={{ fontFamily: DISP, fontSize: 24, color: '#fff', letterSpacing: .5, textAlign: 'center', lineHeight: 1.05, maxWidth: 150, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {c.number != null && !c.name.includes(String(c.number)) ? <span style={{ color: GREEN }}>{c.number} </span> : null}{c.name.toUpperCase()}
      </div>
      <div key={`${c.id}-${c.votes}`} style={{ fontFamily: DISP, fontSize: 54, lineHeight: 1, color: leader ? GREEN : '#fff', animation: fresh ? 'cq-pop 520ms cubic-bezier(.2,1.6,.4,1)' : undefined }}>{c.votes}</div>
      <div style={{ fontFamily: COND, fontWeight: 700, fontSize: 15, letterSpacing: 3, color: 'rgba(255,255,255,.6)', marginTop: -4 }}>{c.votes === 1 ? 'VOTO' : 'VOTOS'}</div>
    </div>
  );
}

/** confete dourado/verde caindo (só na revelação) */
function Confete() {
  const bits = useRef(Array.from({ length: 70 }, (_, i) => ({
    x: Math.random() * 100, d: 2.2 + Math.random() * 2.2, delay: Math.random() * 1.2, r: Math.random() * 360,
    c: [GOLD, GREEN, '#fff', '#f5c12e'][i % 4], w: 8 + Math.random() * 8,
  })));
  return (
    <div style={{ position: 'absolute', inset: '-40px 0 0', overflow: 'hidden', pointerEvents: 'none' }}>
      {bits.current.map((b, i) => (
        <span key={i} style={{ position: 'absolute', left: `${b.x}%`, top: -20, width: b.w, height: b.w * 0.45, background: b.c, transform: `rotate(${b.r}deg)`, animation: `cq-fall ${b.d}s ${b.delay}s linear infinite` }} />
      ))}
    </div>
  );
}

/**
 * CRAQUE DO JOGO — canto inferior esquerdo. Selo (troféu + "CRAQUE DO JOGO" + Copa Aranãs), os
 * jogadores votados (foto + votos, o líder em verde, "+1" no último voto) e, do lado, um rodízio
 * pequeno de patrocinadores. REVELAR: o vencedor cresce, troféu desce, raios dourados e confete.
 */
export function CraqueLayer({ state }: { state: OverlayState }) {
  const cq = state.craque;
  const on = !!cq?.on;
  // mantém o último conteúdo pra animar a saída
  const last = useRef(cq);
  if (cq?.on) last.current = cq;
  const c = cq?.on ? cq : last.current;
  const [mounted, setMounted] = useState(on);
  useEffect(() => {
    if (on) { setMounted(true); return; }
    const t = setTimeout(() => setMounted(false), 600);
    return () => clearTimeout(t);
  }, [on]);
  if (!mounted || !c) return null;

  const cands = [...c.cands].sort((a, b) => b.votes - a.votes);
  const max = cands[0]?.votes ?? 0;
  const winner = c.phase === 'vencedor' ? c.cands.find((x) => x.id === c.winnerId) : undefined;

  return (
    <div style={{ position: 'absolute', left: 56, bottom: 56, display: 'flex', alignItems: 'flex-end', gap: 22, animation: on ? 'cq-panel-in 600ms cubic-bezier(.16,1,.3,1) both' : 'cq-panel-out 500ms ease-in both' }}>
      <style>{`
        @keyframes cq-panel-in { from { transform: translateY(60px); opacity: 0; } to { transform: none; opacity: 1; } }
        @keyframes cq-panel-out { to { transform: translateY(60px); opacity: 0; } }
        @keyframes cq-in { from { transform: scale(.6) translateY(20px); opacity: 0; } to { transform: none; opacity: 1; } }
        @keyframes cq-pop { 0% { transform: scale(.4); } 60% { transform: scale(1.3); } 100% { transform: scale(1); } }
        @keyframes cq-plus { 0% { transform: scale(.3); opacity: 0; } 20% { transform: scale(1.15); opacity: 1; } 75% { opacity: 1; } 100% { transform: translateY(-26px); opacity: 0; } }
        @keyframes cq-rays { to { transform: translate(-50%, -50%) rotate(360deg); } }
        @keyframes cq-drop { 0% { transform: translateY(-260px) scale(.6) rotate(-14deg); opacity: 0; } 55% { transform: translateY(14px) scale(1.08) rotate(4deg); opacity: 1; } 75% { transform: translateY(-6px) scale(.98); } 100% { transform: none; } }
        @keyframes cq-grow { 0% { transform: scale(.5); opacity: 0; } 60% { transform: scale(1.08); opacity: 1; } 100% { transform: scale(1); } }
        @keyframes cq-fall { from { transform: translateY(0) rotate(0); } to { transform: translateY(560px) rotate(540deg); } }
        @keyframes cq-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
      `}</style>

      <div style={{
        position: 'relative', minWidth: 420, padding: '18px 22px 20px', borderRadius: 24,
        background: 'linear-gradient(180deg, rgba(12,21,18,.96), rgba(5,10,8,.96))',
        border: `2px solid ${winner ? GOLD : GREEN}`, boxShadow: `0 18px 50px rgba(0,0,0,.6), 0 0 30px ${winner ? GOLD : GREEN}55`,
        transition: 'border-color 600ms, box-shadow 600ms', overflow: 'hidden',
      }}>
        {winner && <Confete />}
        {/* selo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, position: 'relative' }}>
          <div style={{ animation: 'cq-float 2.4s ease-in-out infinite' }}><Trofeu size={64} glow={!!winner} /></div>
          <div style={{ flex: 1 }}>
            {winner ? (
              // revelação: o texto vai pro lugar do título (sem a barra de brilho)
              <div style={{ fontFamily: DISP, fontSize: 46, lineHeight: 1, letterSpacing: 1.5, color: GOLD, textShadow: `0 0 18px ${GOLD}88, 0 3px 8px rgba(0,0,0,.6)` }}>
                É O CRAQUE! <span style={{ color: '#fff', fontSize: 30 }}>· COPA ARANÃS</span>
              </div>
            ) : (
              <>
                <div style={{ fontFamily: DISP, fontSize: 46, lineHeight: 1, letterSpacing: 1.5, color: '#fff', textShadow: '0 3px 8px rgba(0,0,0,.6)' }}>
                  CRAQUE <span style={{ color: GREEN }}>DO JOGO</span>
                </div>
                <div style={{ fontFamily: COND, fontWeight: 700, fontSize: 18, letterSpacing: 5, color: GREEN, marginTop: 4 }}>
                  {cands.length ? 'VOTAÇÃO DOS COMENTARISTAS' : 'COPA ARANÃS'}
                </div>
              </>
            )}
          </div>
          <img src="/competition/copa-aranas.png" alt="" style={{ height: 66, filter: 'drop-shadow(0 3px 6px rgba(0,0,0,.6))' }} />
        </div>

        {/* votação */}
        {!winner && cands.length > 0 && (
          <div style={{ display: 'flex', gap: 12, marginTop: 16 }}>
            {cands.slice(0, 5).map((x) => (
              <Card key={x.id} c={x} state={state} leader={x.votes === max && cands.filter((y) => y.votes === max).length === 1} fresh={x.id === c.lastId} seq={c.seq} />
            ))}
          </div>
        )}

        {/* vencedor */}
        {winner && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 26, margin: '18px 0 10px', position: 'relative' }}>
            <div style={{ position: 'relative', width: 210, height: 210, animation: 'cq-grow 800ms cubic-bezier(.2,1.4,.4,1) both' }}>
              <div style={{
                position: 'absolute', left: '50%', top: '50%', width: 420, height: 420,
                background: `repeating-conic-gradient(${GOLD}55 0deg 8deg, transparent 8deg 22deg)`, borderRadius: '50%',
                maskImage: 'radial-gradient(circle, #000 25%, transparent 70%)', WebkitMaskImage: 'radial-gradient(circle, #000 25%, transparent 70%)',
                animation: 'cq-rays 12s linear infinite', transform: 'translate(-50%, -50%)',
              }} />
              <div style={{
                position: 'relative', width: 210, height: 210, borderRadius: '50%', overflow: 'hidden', border: `6px solid ${GOLD}`,
                boxShadow: `0 0 40px ${GOLD}, inset 0 0 20px rgba(0,0,0,.5)`, background: '#16201b', display: 'grid', placeItems: 'center',
              }}>
                {winner.photo ? <img src={rosto(winner.photo)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : <span style={{ fontFamily: DISP, fontSize: 96, color: '#fff' }}>{winner.number ?? '?'}</span>}
              </div>
              <div style={{ position: 'absolute', right: -34, bottom: -20, animation: 'cq-drop 1100ms 500ms cubic-bezier(.3,1.2,.4,1) both' }}>
                <Trofeu size={110} glow />
              </div>
            </div>
            <div style={{ animation: 'cq-in 700ms 300ms cubic-bezier(.2,1.4,.4,1) both' }}>
              <div style={{ fontFamily: DISP, fontSize: 64, lineHeight: 1, color: '#fff', letterSpacing: 1, textShadow: '0 4px 14px rgba(0,0,0,.6)' }}>
                {winner.number != null && !winner.name.includes(String(winner.number)) && <span style={{ color: GOLD }}>{winner.number} </span>}{winner.name.toUpperCase()}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
                {state.teams[winner.team].logoUrl && <img src={state.teams[winner.team].logoUrl} alt="" style={{ width: 46, height: 46, objectFit: 'contain' }} />}
                <span style={{ fontFamily: COND, fontWeight: 700, fontSize: 26, letterSpacing: 3, color: 'rgba(255,255,255,.8)' }}>{state.teams[winner.team].name.toUpperCase()}</span>
              </div>
              <div style={{ fontFamily: DISP, fontSize: 30, color: GOLD, marginTop: 10, letterSpacing: 1 }}>{winner.votes} {winner.votes === 1 ? 'VOTO' : 'VOTOS'}</div>
            </div>
          </div>
        )}
      </div>

      {/* patrocinadores ao lado (o tempo todo) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ fontFamily: COND, fontWeight: 700, fontSize: 15, letterSpacing: 4, color: GREEN }}>OFERECIMENTO</span>
        <SponsorSlide state={state} h={84} />
      </div>
    </div>
  );
}
