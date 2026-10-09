import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { Crest, Panel, Photo } from './broadcast.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

export const CARD_DURATION = 165; // 5,5 s

export interface CardStingerProps {
  card?: 'yellow' | 'red';
  player?: string;
  number?: number;
  photo?: string;
  teamName?: string;
  teamLogo?: string;
}

const COL = { yellow: '#ffd21f', red: '#ff2b3d' } as const;
const W = 760;
const H = 190;

/* o cartão GIRA entrando (como o juiz levantando) e o painel com o jogador abre do lado */
export const CardStinger: React.FC<CardStingerProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const kind = p.card === 'red' ? 'red' : 'yellow';
  const col = COL[kind];
  const sp = (d: number, dur = 18, cfg = { damping: 14, mass: 0.8 }) =>
    spring({ frame: frame - d, fps, durationInFrames: dur, config: cfg });
  const seg = (a: number, b: number, x: number, y: number) =>
    interpolate(frame, [a, b], [x, y], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const cardIn = sp(0, 20);
  const panelIn = sp(10, 16, { damping: 18, mass: 0.7 });
  const exit = seg(durationInFrames - 14, durationInFrames - 1, 0, 1);
  const flip = interpolate(cardIn, [0, 1], [-180, -8]);
  const lift = interpolate(cardIn, [0, 1], [90, 0]);

  return (
    <AbsoluteFill>
      <div style={{
        position: 'absolute', left: 80, bottom: 96, display: 'flex', alignItems: 'center',
        opacity: 1 - exit, transform: `translateX(${exit * -120}px)`,
      }}>
        {/* o cartão */}
        <div style={{ width: 150, height: H, display: 'grid', placeItems: 'center', perspective: 800, zIndex: 2 }}>
          <div style={{
            width: 104, height: 150, borderRadius: 12, background: `linear-gradient(160deg, ${col}, ${col}cc)`,
            boxShadow: `0 0 28px ${col}aa, 0 14px 30px rgba(0,0,0,.6)`, border: '3px solid rgba(255,255,255,.6)',
            transform: `translateY(${lift}px) rotateY(${flip}deg) rotateZ(${interpolate(cardIn, [0, 1], [-20, 8])}deg)`,
            opacity: Math.min(1, cardIn * 2),
          }} />
        </div>
        {/* jogador */}
        <div style={{
          marginLeft: -36, clipPath: `inset(0 ${(1 - panelIn) * 100}% 0 0)`,
        }}>
          <Panel w={W} h={H} glow={col}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 22, height: '100%', padding: '0 34px 0 56px' }}>
              <Photo src={p.photo} number={p.number} size={120} ring={col} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontFamily: FONT_CONDENSED, fontSize: 22, fontWeight: 700, letterSpacing: 4, color: col }}>
                  {kind === 'red' ? 'CARTÃO VERMELHO' : 'CARTÃO AMARELO'}
                </div>
                <div style={{
                  fontFamily: FONT_DISPLAY, fontSize: 58, lineHeight: 1.05, color: '#fff', whiteSpace: 'nowrap',
                  overflow: 'hidden', textOverflow: 'ellipsis',
                }}>
                  {p.number && p.photo ? <span style={{ color: col, marginRight: 14 }}>{p.number}</span> : null}
                  {p.player || '—'}
                </div>
                <div style={{ fontFamily: FONT_CONDENSED, fontSize: 20, fontWeight: 700, color: copa.inkDim, letterSpacing: 3 }}>
                  {(p.teamName ?? '').toUpperCase()}
                </div>
              </div>
              <Crest src={p.teamLogo} size={84} />
            </div>
          </Panel>
        </div>
      </div>
    </AbsoluteFill>
  );
};
