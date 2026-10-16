import { useEffect, useState } from 'react';
import { AbsoluteFill, continueRender, delayRender, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { Panel, asset, trimLogo } from './broadcast.js';
import { sponsorArt } from '../sponsorArts.js';
import type { GoalStingerProps } from './props.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

/*
 * GOL — card GRANDE no terço de baixo (o placar do canto sai enquanto isso):
 *   explosão de luz → painel abre → escudo gigante do time (sai pra fora do painel) + "GOOOOL!" +
 *   time · placar novo · autor → (com patrocinador) o card encolhe e vira a barra OFERECIMENTO com
 *   a logo bem grande (contraste certo) por 4 s → sai. O placar volta já atualizado.
 */
const GOAL_HOLD = 132; // ~4,4 s de gol
const MORPH = 20;
const BAR_HOLD = 120; // 4 s de patrocinador
const OUT = 16;
export const GOAL_DURATION = GOAL_HOLD + OUT;
export const GOAL_DURATION_SPONSOR = GOAL_HOLD + MORPH + BAR_HOLD + OUT;
export const goalDuration = (sponsor: boolean) => (sponsor ? GOAL_DURATION_SPONSOR : GOAL_DURATION);

const W = 1560;
const H = 330;
const BW = 1440; // barra do patrocinador: grande, logo bem visível
const BH = 330;
const CREST = 400;

const P = (pts: Array<[number, number]>) => pts.map((p) => p.join(',')).join(' ');
const Ball: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 100 100" style={{ display: 'block' }}>
    <circle cx="50" cy="50" r="46" fill="#ffffff" stroke="#0a0f0c" strokeWidth="3" />
    <polygon points={P([[50, 28], [68, 41], [61, 63], [39, 63], [32, 41]])} fill="#0a0f0c" />
    <path d="M50 2 L50 28 M10 39 L32 41 M90 39 L68 41 M28 92 L39 63 M72 92 L61 63" stroke="#0a0f0c" strokeWidth="3" fill="none" />
  </svg>
);

export const GoalStinger: React.FC<GoalStingerProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const sp = (d: number, dur = 18, cfg: { damping: number; mass?: number } = { damping: 14, mass: 0.8 }) =>
    spring({ frame: frame - d, fps, durationInFrames: dur, config: cfg });
  const seg = (a: number, b: number, x: number, y: number) =>
    interpolate(frame, [a, b], [x, y], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const team = p.team;
  const color = team.color || copa.green;
  const sponsor = p.sponsor?.url ? p.sponsor : undefined;
  const side = p.side ?? 'home';
  // logo do patrocinador sem a borda transparente (fica bem grande no card)
  const art = asset(sponsorArt(sponsor?.url));
  const rawLogo = sponsor && !art ? asset(sponsor.url) : undefined;
  const [logo, setLogo] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!rawLogo) return;
    const h = delayRender('logo do patrocinador');
    trimLogo(rawLogo).then((u) => { setLogo(u); continueRender(h); });
  }, [rawLogo]);

  /* tempos */
  const open = sp(3, 16, { damping: 15, mass: 0.7 });
  const crestIn = sp(6, 22, { damping: 9, mass: 1 });
  const textIn = sp(16, 16);
  const morph = sponsor ? seg(GOAL_HOLD, GOAL_HOLD + MORPH, 0, 1) : 0;
  const mE = morph < 0.5 ? 2 * morph * morph : 1 - (-2 * morph + 2) ** 2 / 2;
  const content = sponsor ? 1 - seg(GOAL_HOLD, GOAL_HOLD + MORPH / 2, 0, 1) : 1;
  const barIn = sponsor ? sp(GOAL_HOLD + MORPH - 4, 16, { damping: 14, mass: 0.7 }) : 0;
  const outAt = sponsor ? GOAL_HOLD + MORPH + BAR_HOLD : GOAL_HOLD;
  const exit = seg(outAt, outAt + OUT - 1, 0, 1);

  const PW = Math.round(W + (BW - W) * mE);
  const PH = Math.round(H + (BH - H) * mE);

  /* explosão de luz no começo (tela toda, bem leve) */
  const flash = seg(0, 5, 0, 1) * (1 - seg(5, 22, 0, 1));
  const ring = seg(8, 34, 0, 1);

  const letters = 'GOOOOL!'.split('');
  const crestSrc = asset(team.logoUrl);
  const hs = p.homeScore ?? 0;
  const as = p.awayScore ?? 0;
  const numPop = sp(30, 16, { damping: 8, mass: 0.7 });

  const balls = [
    { d: 10, x: 420, y: -230, s: 92, r: 460 },
    { d: 14, x: 760, y: -190, s: 70, r: -520 },
    { d: 18, x: 1080, y: -250, s: 104, r: 380 },
    { d: 22, x: 1380, y: -170, s: 78, r: -600 },
  ];

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {/* luz da explosão (cor do time) */}
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 78%, ${color}aa 0%, ${color}33 32%, transparent 62%)`, opacity: flash * 0.9 }} />

      <div style={{
        position: 'absolute', left: (1920 - PW) / 2, bottom: 84, width: PW, height: PH,
        transform: `translateY(${exit * 50}px) scale(${0.9 + 0.1 * open})`,
        transformOrigin: '50% 100%',
        opacity: Math.min(1, open * 1.4) * (1 - exit),
      }}>
        {/* onda de choque atrás do card */}
        <div style={{
          position: 'absolute', left: '50%', top: '50%', width: 900, height: 900, marginLeft: -450, marginTop: -450, borderRadius: '50%',
          border: `10px solid ${color}`, transform: `scale(${0.2 + ring * 1.6})`, opacity: (1 - ring) * 0.6 * content,
        }} />

        <div style={{ position: 'absolute', inset: 0, clipPath: `inset(-400px ${(1 - open) * 50}% -60px ${(1 - open) * 50}%)` }}>
          <Panel w={PW} h={PH} glow={sponsor && morph > 0.5 ? copa.green : color} cut={Math.round(36 - 10 * mE)}>
            {/* faixa da cor do time na base */}
            <div style={{ position: 'absolute', left: 30, right: 30, bottom: 0, height: 10, background: color, opacity: content, boxShadow: `0 0 24px ${color}` }} />
            {/* varredura de luz */}
            <div style={{
              position: 'absolute', top: 0, bottom: 0, width: 300, left: `${(frame < 30 ? seg(8, 30, -0.25, 1.15) : -0.25 + (((frame - 30) % 54) / 54) * 1.4) * 100}%`,
              background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.14), transparent)', transform: 'skewX(-18deg)',
            }} />

            {/* ── conteúdo do GOL ── */}
            <div style={{ position: 'absolute', inset: 0, opacity: content, display: content > 0.01 ? 'block' : 'none' }}>
              {/* textos à direita do escudo */}
              <div style={{ position: 'absolute', left: CREST + 30, right: 40, top: 14, bottom: 24, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'flex-end', height: 200 }}>
                  {letters.map((ch, i) => {
                    const s = sp(10 + i * 2, 14, { damping: 9, mass: 0.7 });
                    return (
                      <span key={i} style={{
                        fontFamily: FONT_DISPLAY, fontSize: 236, lineHeight: 0.85, color: '#fff', display: 'inline-block',
                        transform: `translateY(${(1 - s) * 90}px) scale(${0.4 + 0.6 * s}) rotate(${(1 - s) * -16}deg)`, opacity: Math.min(1, s * 2),
                        WebkitTextStroke: `4px ${color}`,
                        textShadow: `0 0 16px ${color}cc, 0 6px 12px rgba(0,0,0,0.75)`,
                      }}>{ch}</span>
                    );
                  })}
                </div>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 28, marginTop: 10,
                  transform: `translateY(${(1 - textIn) * 30}px)`, opacity: textIn,
                }}>
                  <span style={{
                    fontFamily: FONT_DISPLAY, fontSize: 68, color: '#fff', letterSpacing: 2, whiteSpace: 'nowrap', lineHeight: 1,
                    borderBottom: `6px solid ${color}`, paddingBottom: 4, maxWidth: 520, overflow: 'hidden', textOverflow: 'ellipsis',
                  }}>{team.name.toUpperCase()}</span>
                  {/* placar novo: o número de quem fez o gol pula */}
                  <span style={{
                    fontFamily: FONT_DISPLAY, fontSize: 70, lineHeight: 1, whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 14,
                    background: '#05110a', border: `3px solid ${copa.green}`, borderRadius: 16, padding: '6px 22px 8px', color: '#fff',
                    boxShadow: `0 0 22px ${copa.green}66`,
                  }}>
                    <span style={{ fontSize: 40, color: copa.inkDim }}>{p.homeShort ?? ''}</span>
                    <span style={{ color: side === 'home' ? copa.green : '#fff', display: 'inline-block', transform: `scale(${side === 'home' ? 1 + (1 - numPop) * 0.8 : 1})` }}>{hs}</span>
                    <span style={{ fontSize: 44, color: copa.inkDim }}>×</span>
                    <span style={{ color: side === 'away' ? copa.green : '#fff', display: 'inline-block', transform: `scale(${side === 'away' ? 1 + (1 - numPop) * 0.8 : 1})` }}>{as}</span>
                    <span style={{ fontSize: 40, color: copa.inkDim }}>{p.awayShort ?? ''}</span>
                  </span>
                  {p.player && (
                    <span style={{
                      display: 'flex', alignItems: 'center', gap: 12, fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 56, color: '#fff',
                      whiteSpace: 'nowrap', letterSpacing: 1, opacity: sp(26, 14), transform: `translateX(${(1 - sp(26, 14)) * 40}px)`,
                    }}><Ball size={46} />{p.player.toUpperCase()}</span>
                  )}
                </div>
              </div>
            </div>

            {/* ── barra do patrocinador ── */}
            {sponsor && morph > 0 && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: barIn, transform: `scale(${0.9 + 0.1 * barIn})` }}>
                <div style={{
                  position: 'absolute', left: '50%', top: -36, transform: 'translateX(-50%)',
                  background: copa.green, color: '#041004', padding: '6px 46px 4px',
                  fontFamily: FONT_DISPLAY, fontSize: 46, letterSpacing: 4, whiteSpace: 'nowrap',
                  clipPath: 'polygon(18px 0, calc(100% - 18px) 0, 100% 50%, calc(100% - 18px) 100%, 18px 100%, 0 50%)',
                  boxShadow: `0 0 30px ${copa.green}`,
                }}>OFERECIMENTO</div>
                {art ? (
                  // arte do patrocinador (fundo + logo) recortada dentro do card
                  <div style={{ width: BW - 70, height: BH - 50, marginTop: 18, borderRadius: 20, overflow: 'hidden', boxSizing: 'border-box', border: '3px solid rgba(51,224,42,0.55)', background: '#0c1512' }}>
                    <img src={art} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  </div>
                ) : (
                <div style={{
                  width: BW - 70, height: BH - 50, marginTop: 18, borderRadius: 20, boxSizing: 'border-box', padding: '30px 30px 12px',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  // contraste: tone = brilho da logo → logo escura em card claro, logo clara em card escuro
                  background: sponsor.tone === 'dark' ? '#f4f7f4' : '#0c1512',
                  border: `3px solid ${sponsor.tone === 'dark' ? 'rgba(0,0,0,0.12)' : 'rgba(51,224,42,0.55)'}`,
                }}>
                  <img src={logo ?? rawLogo} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                </div>
                )}
              </div>
            )}
          </Panel>
        </div>

        {/* escudo gigante (sai pra fora do painel, por cima) */}
        <div style={{
          position: 'absolute', left: 30, bottom: 6, width: CREST, height: CREST, display: 'grid', placeItems: 'center',
          opacity: Math.min(1, crestIn * 2) * content,
          transform: `translateY(${(1 - crestIn) * 160 + Math.sin(frame / 11) * 6 * crestIn}px) scale(${0.5 + 0.5 * crestIn}) rotate(${(1 - crestIn) * -25 + Math.sin(frame / 17) * 2 * crestIn}deg)`,
          transformOrigin: '50% 80%',
        }}>
          <div style={{ position: 'absolute', width: '86%', height: '86%', borderRadius: '50%', background: `radial-gradient(circle, ${color}88 0%, ${color}22 55%, transparent 72%)` }} />
          {crestSrc ? (
            <img src={crestSrc} alt="" style={{
              width: '100%', height: '100%', objectFit: 'contain',
              filter: `drop-shadow(0 0 22px ${color}) drop-shadow(0 14px 22px rgba(0,0,0,0.7))`,
            }} />
          ) : (
            <span style={{ fontFamily: FONT_DISPLAY, fontSize: 150, color: '#fff' }}>{team.name.slice(0, 3)}</span>
          )}
        </div>

        {/* bolas saindo do escudo */}
        {balls.map((b, i) => {
          const e = sp(b.d, 18, { damping: 12, mass: 0.8 });
          const x0 = 30 + CREST / 2, y0 = PH - CREST / 2;
          const x = x0 + (b.x - x0) * e;
          const rise = Math.max(0, frame - b.d - 14) * 9;
          const y = y0 + (b.y - y0) * e - rise;
          return (
            <div key={i} style={{
              position: 'absolute', left: x - b.s / 2, top: y - b.s / 2,
              transform: `rotate(${e * b.r + rise * 2}deg)`,
              opacity: Math.min(1, e * 3) * (1 - seg(b.d + 26, b.d + 44, 0, 1)) * content, filter: 'drop-shadow(0 10px 14px rgba(0,0,0,0.5))',
            }}><Ball size={b.s} /></div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
