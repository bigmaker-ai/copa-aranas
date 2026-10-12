import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { Crest } from './broadcast.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

/** 9 s: a bolinha cai embaixo (com o som) → vira a barra com o placar do outro jogo → sai */
export const OTHER_GOAL_DURATION = 270;

export interface OtherGoalProps {
  home?: string;
  away?: string;
  homeShort?: string;
  awayShort?: string;
  homeLogo?: string;
  awayLogo?: string;
  homeScore?: number;
  awayScore?: number;
  side?: 'home' | 'away';
}

const BW = 1060;
const BH = 118;

export const OtherGoal: React.FC<OtherGoalProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
  if (!p.home) return null;
  // bolinha: cai e quica
  const drop = spring({ frame, fps, durationInFrames: 22, config: { damping: 7, mass: 0.6, stiffness: 160 } });
  const ballY = (1 - drop) * -260;
  const ring = interpolate(frame, [4, 26], [0, 1], clamp);
  // barra abre a partir da bolinha
  const open = spring({ frame: frame - 24, fps, durationInFrames: 20, config: { damping: 15, mass: 0.8 } });
  const content = interpolate(frame, [34, 46], [0, 1], clamp);
  const exit = interpolate(frame, [durationInFrames - 24, durationInFrames - 4], [0, 1], clamp);
  const pulse = 1 + 0.12 * Math.max(0, Math.sin((frame - 46) / 5)) * (frame > 46 && frame < 110 ? 1 : 0);
  const w = 118 + (BW - 118) * open;

  const Team: React.FC<{ s: 'home' | 'away' }> = ({ s }) => {
    const name = (s === 'home' ? p.homeShort || p.home : p.awayShort || p.away) ?? '';
    const logo = s === 'home' ? p.homeLogo : p.awayLogo;
    const scored = p.side === s;
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexDirection: s === 'home' ? 'row' : 'row-reverse', flex: 1, justifyContent: 'flex-end' }}>
        <div style={{ fontFamily: FONT_DISPLAY, fontSize: 40, color: scored ? copa.green : '#fff', letterSpacing: 1, whiteSpace: 'nowrap', maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', textShadow: scored ? `0 0 18px ${copa.green}` : 'none' }}>
          {name.toUpperCase()}
        </div>
        <Crest src={logo} size={70} />
      </div>
    );
  };

  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: (1920 - w) / 2, bottom: 70, width: w, height: BH, opacity: 1 - exit, transform: `translateY(${exit * 40}px)` }}>
        {/* barra */}
        <div style={{
          position: 'absolute', inset: 0, borderRadius: BH / 2,
          background: `linear-gradient(180deg, ${copa.panelTop}, ${copa.panelBottom})`,
          border: `3px solid ${copa.green}`, boxShadow: `0 0 26px ${copa.green}99, 0 18px 40px rgba(0,0,0,.6)`,
          opacity: open > 0.02 ? 1 : 0, overflow: 'hidden',
        }}>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', padding: '0 40px 0 130px', gap: 22, opacity: content }}>
            <Team s="home" />
            <div style={{ fontFamily: FONT_DISPLAY, fontSize: 64, color: '#fff', letterSpacing: 4, whiteSpace: 'nowrap', transform: `scale(${pulse})` }}>
              <span style={{ color: p.side === 'home' ? copa.green : '#fff' }}>{p.homeScore ?? 0}</span>
              <span style={{ color: copa.green, margin: '0 14px' }}>×</span>
              <span style={{ color: p.side === 'away' ? copa.green : '#fff' }}>{p.awayScore ?? 0}</span>
            </div>
            <Team s="away" />
          </div>
          <div style={{ position: 'absolute', top: 6, left: 130, right: 0, textAlign: 'center', fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 16, letterSpacing: 6, color: `${copa.green}`, opacity: content }}>
            GOL EM OUTRO JOGO
          </div>
        </div>
        {/* bolinha (fica na ponta esquerda da barra) */}
        <div style={{ position: 'absolute', left: 0, top: 0, width: BH, height: BH, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `translateY(${ballY}px)` }}>
          <div style={{ position: 'absolute', width: BH * (0.9 + ring * 1.4), height: BH * (0.9 + ring * 1.4), borderRadius: '50%', border: `4px solid ${copa.green}`, opacity: (1 - ring) * 0.9 }} />
          <div style={{ width: BH - 18, height: BH - 18, borderRadius: '50%', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 82, lineHeight: 1, boxShadow: `0 0 24px ${copa.green}` }}>⚽</div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
