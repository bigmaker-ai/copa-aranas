import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { Crest, Panel } from './broadcast.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

export const PERIOD_DURATION = 240; // 8 s

export interface PeriodCardProps {
  kind?: 'kickoff' | 'halftime' | 'second_half' | 'fulltime';
  competition?: string;
  homeName?: string;
  awayName?: string;
  homeLogo?: string;
  awayLogo?: string;
  homeColor?: string;
  awayColor?: string;
  homeScore?: number;
  awayScore?: number;
  /** gols de cada time ("VILARINO 23'") — embaixo, no intervalo e no fim */
  homeGoals?: string[];
  awayGoals?: string[];
}

const TITLE = {
  kickoff: 'COMEÇA O JOGO',
  halftime: 'INTERVALO',
  second_half: '2º TEMPO',
  fulltime: 'FIM DE JOGO',
} as const;
const SUB = {
  kickoff: 'BOLA ROLANDO',
  halftime: 'FIM DO 1º TEMPO',
  second_half: 'BOLA ROLANDO',
  fulltime: 'PLACAR FINAL',
} as const;

const W = 1240;
const H = 300;

/* tela de período no terço de baixo: título grande + os dois times + placar.
   No começo do jogo e do 2º tempo o placar entra junto (no canto), então esta tela é curta. */
export const PeriodCard: React.FC<PeriodCardProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const kind = p.kind ?? 'halftime';
  const sp = (d: number, dur = 18, cfg = { damping: 16, mass: 0.8 }) =>
    spring({ frame: frame - d, fps, durationInFrames: dur, config: cfg });
  const seg = (a: number, b: number, x: number, y: number) =>
    interpolate(frame, [a, b], [x, y], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const open = sp(0, 16);
  const tag = sp(8);
  const teams = sp(16);
  const score = sp(26, 20, { damping: 11, mass: 0.9 });
  // começo de jogo/2º tempo: tela curta (o placar já entra no canto); intervalo/fim: 8 s
  const end = kind === 'kickoff' || kind === 'second_half' ? 135 : durationInFrames;
  const exit = seg(end - 18, end - 1, 0, 1);
  const final = kind === 'fulltime';
  // intervalo / fim: lista dos gols embaixo de cada time (a tela cresce pra caber)
  const showGoals = kind === 'halftime' || kind === 'fulltime';
  const hg = showGoals ? (p.homeGoals ?? []) : [];
  const ag = showGoals ? (p.awayGoals ?? []) : [];
  const rows = Math.min(5, Math.max(hg.length, ag.length));
  const PH = H + (rows ? 26 + rows * 40 : 0);
  const goalsIn = sp(40, 18);

  const Team: React.FC<{ side: 'home' | 'away' }> = ({ side }) => {
    const name = side === 'home' ? p.homeName : p.awayName;
    const logo = side === 'home' ? p.homeLogo : p.awayLogo;
    const color = side === 'home' ? p.homeColor : p.awayColor;
    const dir = side === 'home' ? -1 : 1;
    return (
      <div style={{
        flex: 1, display: 'flex', alignItems: 'center', gap: 22,
        flexDirection: side === 'home' ? 'row' : 'row-reverse',
        transform: `translateX(${(1 - teams) * dir * 70}px)`, opacity: teams,
      }}>
        <Crest src={logo} size={118} />
        <div style={{
          fontFamily: FONT_DISPLAY, fontSize: 52, color: '#fff', lineHeight: 1, textAlign: side === 'home' ? 'left' : 'right',
          borderBottom: `5px solid ${color ?? copa.green}`, paddingBottom: 6, maxWidth: 330,
        }}>{(name ?? '').toUpperCase()}</div>
      </div>
    );
  };

  return (
    <AbsoluteFill>
      <div style={{
        position: 'absolute', left: (1920 - W) / 2, bottom: 90,
        transform: `translateY(${exit * 40}px) scale(${0.92 + 0.08 * open})`, opacity: Math.min(1, open * 1.5) * (1 - exit),
        // recorte negativo em cima: o título fica pra fora do painel
        clipPath: `inset(-90px ${(1 - open) * 50}% -30px ${(1 - open) * 50}%)`,
      }}>
        <Panel w={W} h={PH} cut={34}>
          {/* título */}
          <div style={{
            position: 'absolute', left: '50%', top: -34, transform: `translateX(-50%) translateY(${(1 - tag) * 30}px)`,
            opacity: tag, background: copa.green, color: '#041004', padding: '6px 44px 4px',
            fontFamily: FONT_DISPLAY, fontSize: 50, letterSpacing: 4, whiteSpace: 'nowrap',
            clipPath: 'polygon(18px 0, calc(100% - 18px) 0, 100% 50%, calc(100% - 18px) 100%, 18px 100%, 0 50%)',
            boxShadow: `0 0 30px ${copa.green}`,
          }}>{TITLE[kind]}</div>
          <div style={{ display: 'flex', alignItems: 'center', height: H, padding: '26px 56px 0' }}>
            <Team side="home" />
            <div style={{
              width: 300, textAlign: 'center', transform: `scale(${0.6 + 0.4 * score})`, opacity: score,
            }}>
              <div style={{ fontFamily: FONT_DISPLAY, fontSize: 118, color: '#fff', lineHeight: 1, letterSpacing: 4,
                textShadow: final ? `0 0 24px ${copa.green}` : 'none' }}>
                {p.homeScore ?? 0}<span style={{ color: copa.green, margin: '0 18px' }}>-</span>{p.awayScore ?? 0}
              </div>
              <div style={{ fontFamily: FONT_CONDENSED, fontSize: 20, fontWeight: 700, letterSpacing: 5, color: copa.inkDim, marginTop: 6 }}>
                {SUB[kind]}
              </div>
            </div>
            <Team side="away" />
          </div>
          {rows > 0 && (
            <div style={{
              position: 'absolute', top: H - 34, left: 56, right: 56, display: 'flex', gap: 300,
              opacity: goalsIn, transform: `translateY(${(1 - goalsIn) * 16}px)`,
              borderTop: `1px solid ${copa.green}44`, paddingTop: 12,
            }}>
              {[hg, ag].map((list, k) => (
                <div key={k} style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4, alignItems: k ? 'flex-end' : 'flex-start' }}>
                  {list.slice(0, 5).map((g, j) => (
                    <div key={j} style={{ fontFamily: FONT_CONDENSED, fontSize: 30, fontWeight: 700, color: '#fff', letterSpacing: 1.5, whiteSpace: 'nowrap' }}>
                      <span style={{ marginRight: 10 }}>⚽</span>{g}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
          <div style={{
            position: 'absolute', bottom: 14, left: 0, right: 0, textAlign: 'center',
            fontFamily: FONT_CONDENSED, fontSize: 18, fontWeight: 700, letterSpacing: 6, color: `${copa.green}cc`,
          }}>{(p.competition ?? '').toUpperCase()}</div>
          {/* varredura */}
          <div style={{
            position: 'absolute', top: 0, bottom: 0, width: 260, left: `${seg(10, 34, -0.25, 1.15) * 100}%`,
            background: 'linear-gradient(90deg, transparent, rgba(89,255,77,0.14), transparent)', transform: 'skewX(-18deg)',
          }} />
        </Panel>
      </div>
    </AbsoluteFill>
  );
};
