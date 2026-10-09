import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { Crest, Panel, Photo } from './broadcast.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

export const SCORER_DURATION = 240; // 8 s

export interface ScorerCardProps {
  player?: string;
  number?: number;
  photo?: string;
  /** achou o jogador no cadastro (foto, nome certo) → versão caprichada */
  found?: boolean;
  minute?: string;
  teamName?: string;
  teamLogo?: string;
  teamColor?: string;
  score?: string;
}

/**
 * AUTOR DO GOL — entra no canto (embaixo, à esquerda) uns minutos depois do gol, fora do replay.
 *  - jogador do cadastro: foto grande "saltando", faixas diagonais na cor do time, brilho passando
 *  - nome só do narrador: faixa simples com o nome (e o número, se ele falou)
 */
export const ScorerCard: React.FC<ScorerCardProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const sp = (d: number, dur = 18, cfg = { damping: 15, mass: 0.8 }) => spring({ frame: frame - d, fps, durationInFrames: dur, config: cfg });
  const seg = (a: number, b: number, x: number, y: number) =>
    interpolate(frame, [a, b], [x, y], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const team = p.teamColor && /^#[0-9a-f]{6}$/i.test(p.teamColor) ? p.teamColor : copa.green;
  // número legível: cor do time escura demais (ex.: vinho) → verde da Copa
  const lum = (h: string) => { const n = parseInt(h.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  const numColor = lum(team) < 0.35 || team.toLowerCase() === '#ffffff' ? copa.green : team;
  const exit = seg(durationInFrames - 16, durationInFrames - 1, 0, 1);
  const name = (p.player || '').toUpperCase();
  const rich = !!p.found;

  /* faixas diagonais que cruzam antes do painel abrir */
  const bars = [team, copa.green, '#ffffff', team].map((c, i) => {
    const t = seg(i * 2, i * 2 + 14, 0, 1);
    return (
      <div key={i} style={{
        position: 'absolute', left: -260, bottom: (rich ? 70 : 60) + i * 26, width: 1500, height: i === 2 ? 6 : 16,
        background: c, opacity: (1 - seg(16 + i * 2, 30 + i * 2, 0, 1)) * (i === 2 ? 0.9 : 0.85),
        transform: `translateX(${interpolate(t, [0, 1], [-1700, 900])}px) skewX(-28deg)`,
        boxShadow: `0 0 18px ${c}`,
      }} />
    );
  });

  const panelIn = sp(8, 18, { damping: 18, mass: 0.7 });
  const photoIn = sp(14, 22, { damping: 9, mass: 0.9 });
  const textIn = sp(18, 16);
  const sheen = seg(30, 52, -0.3, 1.3);
  const chipPulse = 1 + Math.max(0, Math.sin((frame - 20) / 5)) * 0.04 * seg(20, 60, 1, 0);

  const W = rich ? 980 : 760;
  const H = rich ? 220 : 150;

  return (
    <AbsoluteFill>
      {bars}
      <div style={{
        position: 'absolute', left: 80, bottom: 90, opacity: 1 - exit,
        transform: `translateX(${exit * -140}px)`,
      }}>
        <div style={{ clipPath: `inset(0 ${(1 - panelIn) * 100}% 0 0)`, position: 'relative' }}>
          <Panel w={W} h={H} glow={team}>
            {/* brilho passando */}
            <div style={{
              position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none',
              clipPath: 'polygon(26px 0, 100% 0, 100% calc(100% - 26px), calc(100% - 26px) 100%, 0 100%, 0 26px)',
            }}>
              <div style={{
                position: 'absolute', top: -40, bottom: -40, width: 120, left: `${sheen * 100}%`,
                background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.16), transparent)', transform: 'skewX(-20deg)',
              }} />
            </div>
            <div style={{
              display: 'flex', alignItems: 'center', gap: rich ? 30 : 22, height: '100%',
              padding: rich ? '0 40px 0 38px' : '0 34px 0 34px',
            }}>
              {rich && (
                <div style={{ transform: `scale(${interpolate(photoIn, [0, 1], [0.3, 1])}) rotate(${interpolate(photoIn, [0, 1], [-14, 0])}deg)`, opacity: Math.min(1, photoIn * 2) }}>
                  <Photo src={p.photo} number={p.number} size={168} ring={team} />
                </div>
              )}
              <div style={{ minWidth: 0, flex: 1, opacity: textIn, transform: `translateX(${(1 - textIn) * 30}px)` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <span style={{
                    fontFamily: FONT_DISPLAY, fontSize: rich ? 30 : 26, letterSpacing: 3, color: '#04140a', background: copa.green,
                    padding: '2px 14px 3px', borderRadius: 6, transform: `scale(${chipPulse})`, boxShadow: `0 0 16px ${copa.green}88`,
                  }}>⚽ GOL</span>
                  {p.minute && <span style={{ fontFamily: FONT_CONDENSED, fontSize: rich ? 26 : 22, fontWeight: 700, color: copa.inkDim, letterSpacing: 2 }}>{p.minute}</span>}
                  {rich && p.score && <span style={{ fontFamily: FONT_CONDENSED, fontSize: 26, fontWeight: 700, color: '#fff', letterSpacing: 2 }}>· {p.score}</span>}
                </div>
                <div style={{
                  fontFamily: FONT_DISPLAY, fontSize: rich ? 76 : 58, lineHeight: 1.08, color: '#fff', whiteSpace: 'nowrap',
                  overflow: 'hidden', textOverflow: 'ellipsis', marginTop: 4,
                }}>
                  {p.number ? <span style={{ color: numColor, marginRight: 16 }}>{p.number}</span> : null}
                  {name || '—'}
                </div>
                <div style={{ fontFamily: FONT_CONDENSED, fontSize: rich ? 24 : 20, fontWeight: 700, color: copa.inkDim, letterSpacing: 4 }}>
                  {(p.teamName ?? '').toUpperCase()}
                </div>
              </div>
              <Crest src={p.teamLogo} size={rich ? 104 : 74} />
            </div>
          </Panel>
        </div>
      </div>
    </AbsoluteFill>
  );
};
