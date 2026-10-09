import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { Crest, Panel, Photo } from './broadcast.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

export const SUB_DURATION = 210; // 7 s

export interface SubStingerProps {
  teamName?: string;
  teamLogo?: string;
  teamColor?: string;
  playerOut?: string;
  numberOut?: number;
  photoOut?: string;
  playerIn?: string;
  numberIn?: number;
  photoIn?: string;
}

const RED = '#ff3b4e';
const W = 820;
const H = 330;

/* painel no canto de baixo à esquerda:
   cabeçalho (escudo + SUBSTITUIÇÃO) → linha de quem SAI (▼ vermelho) → quem ENTRA (▲ verde);
   quem sai apaga um pouco quando quem entra acende. */
export const SubStinger: React.FC<SubStingerProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const sp = (d: number, dur = 16, cfg = { damping: 16, mass: 0.7 }) =>
    spring({ frame: frame - d, fps, durationInFrames: dur, config: cfg });
  const seg = (a: number, b: number, x: number, y: number) =>
    interpolate(frame, [a, b], [x, y], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const inP = sp(0, 14);
  const exit = seg(durationInFrames - 16, durationInFrames - 1, 0, 1);
  const rowOut = sp(10);
  const rowIn = sp(26);
  const dimOut = seg(40, 56, 1, 0.55);

  const Row: React.FC<{ kind: 'out' | 'in'; t: number }> = ({ kind, t }) => {
    const isIn = kind === 'in';
    const col = isIn ? copa.green : RED;
    const name = (isIn ? p.playerIn : p.playerOut) || '—';
    const num = isIn ? p.numberIn : p.numberOut;
    return (
      <div style={{
        display: 'flex', alignItems: 'center', gap: 22, height: 112, padding: '0 34px',
        transform: `translateX(${(1 - t) * -60}px)`, opacity: t * (isIn ? 1 : dimOut),
      }}>
        <div style={{
          width: 54, height: 54, borderRadius: 12, background: col, display: 'grid', placeItems: 'center',
          fontSize: 34, color: '#071007', fontWeight: 900, transform: `translateY(${(1 - t) * (isIn ? 30 : -30)}px)`,
        }}>{isIn ? '▲' : '▼'}</div>
        <Photo src={isIn ? p.photoIn : p.photoOut} number={num} size={92} ring={col} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: FONT_CONDENSED, fontSize: 20, fontWeight: 700, letterSpacing: 4, color: col }}>
            {isIn ? 'ENTRA' : 'SAI'}
          </div>
          <div style={{
            fontFamily: FONT_DISPLAY, fontSize: 50, lineHeight: 1.05, color: '#fff', whiteSpace: 'nowrap',
            overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 520,
          }}>
            {/* sem foto o número já está no círculo */}
            {num && (isIn ? p.photoIn : p.photoOut) ? <span style={{ color: col, marginRight: 14 }}>{num}</span> : null}
            {name}
          </div>
        </div>
      </div>
    );
  };

  return (
    <AbsoluteFill>
      <div style={{
        position: 'absolute', left: 80, bottom: 96,
        transform: `translateX(${(1 - inP) * -120 - exit * 140}px)`, opacity: Math.min(1, inP * 1.6) * (1 - exit),
      }}>
        <Panel w={W} h={H}>
          {/* cabeçalho */}
          <div style={{
            height: 96, display: 'flex', alignItems: 'center', gap: 18, padding: '0 30px',
            borderBottom: `2px solid ${copa.green}55`,
            background: `linear-gradient(90deg, ${p.teamColor ?? copa.greenSoft}55, transparent 70%)`,
            clipPath: 'polygon(26px 0, calc(100% - 26px) 0, 100% 26px, 100% 100%, 0 100%, 0 26px)',
          }}>
            <Crest src={p.teamLogo} size={64} />
            <div>
              <div style={{ fontFamily: FONT_DISPLAY, fontSize: 44, color: copa.green, letterSpacing: 2, lineHeight: 1 }}>SUBSTITUIÇÃO</div>
              <div style={{ fontFamily: FONT_CONDENSED, fontSize: 20, fontWeight: 700, color: copa.inkDim, letterSpacing: 3 }}>
                {(p.teamName ?? '').toUpperCase()}
              </div>
            </div>
            {/* varredura de luz */}
            <div style={{
              position: 'absolute', top: 0, height: 96, width: 200, left: `${seg(2, 22, -0.3, 1.2) * 100}%`,
              background: 'linear-gradient(90deg, transparent, rgba(89,255,77,0.18), transparent)', transform: 'skewX(-18deg)',
            }} />
          </div>
          <Row kind="out" t={rowOut} />
          <Row kind="in" t={rowIn} />
        </Panel>
      </div>
    </AbsoluteFill>
  );
};
