import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { TableRow } from '@aranas/shared';
import { Crest } from './broadcast.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

/** 10 s: entra (ordem antiga) → em 2 s as linhas deslizam pra ordem nova → segura → sai */
export const TABLE_DURATION = 300;
/** quando o deslize acontece (frame) — o som suave toca aqui */
export const TABLE_MOVE_FRAME = 60;

export interface GroupTableProps {
  title?: string;
  before?: TableRow[];
  after?: TableRow[];
  mover?: number;
}

const W = 700;
const ROW = 42;
/** tamanho na tela: grupo (poucos times) bem legível; a GERAL (todos os times) um pouco menor pra caber */
const SCALE_GRUPO = 1.1;
const SCALE_GERAL = 0.95;
const HEAD = 92;

export const GroupTable: React.FC<GroupTableProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  // título "COPA ARANÃS 2026 · GRUPO B" → o grupo em destaque, o campeonato pequeno
  const [camp, grupo] = (() => { const t = p.title ?? ''; const i = t.lastIndexOf(' · '); return i > 0 ? [t.slice(0, i), t.slice(i + 3)] : [t, '']; })();
  const before = p.before ?? [];
  const after = p.after?.length ? p.after : before;
  if (!after.length) return null;
  const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
  const enter = spring({ frame, fps, durationInFrames: 20, config: { damping: 16, mass: 0.8 } });
  const exit = interpolate(frame, [durationInFrames - 22, durationInFrames - 2], [0, 1], clamp);
  const mv = interpolate(frame, [TABLE_MOVE_FRAME, TABLE_MOVE_FRAME + 28], [0, 1], clamp);
  const ease = mv < 0.5 ? 4 * mv ** 3 : 1 - (-2 * mv + 2) ** 3 / 2;
  const showAfter = frame >= TABLE_MOVE_FRAME + 14; // números novos no meio do deslize
  const posB = new Map(before.map((r, i) => [r.id, i]));
  const posA = new Map(after.map((r, i) => [r.id, i]));
  const anyLive = after.some((r) => r.live);
  const H = HEAD + after.length * ROW + 18;
  const SCALE = after.length > 8 ? SCALE_GERAL : SCALE_GRUPO;
  const hl = p.mover != null ? interpolate(frame, [TABLE_MOVE_FRAME - 6, TABLE_MOVE_FRAME + 6, durationInFrames - 40, durationInFrames - 20], [0, 1, 1, 0], clamp) : 0;
  const blink = Math.floor(frame / 15) % 2 === 0;

  const cell = (w: number, align: 'left' | 'center' | 'right' = 'center'): React.CSSProperties => ({ width: w, textAlign: align, flexShrink: 0 });
  const num: React.CSSProperties = { fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 24, color: '#d9efe0' };

  return (
    <AbsoluteFill>
      <div style={{
        // canto INFERIOR DIREITO (como o Craque do Jogo) e menor — não tampa lance nem o placar
        position: 'absolute', right: 56, bottom: 56, width: W, height: H, transformOrigin: 'bottom right',
        transform: `translateX(${(1 - enter) * 120 + exit * 120}px) scale(${SCALE})`, opacity: Math.min(1, enter * 1.4) * (1 - exit),
        background: `linear-gradient(180deg, ${copa.panelTop}, ${copa.panelBottom})`,
        border: `3px solid ${copa.green}`, borderRadius: 18, boxShadow: `0 0 26px ${copa.green}88, 0 24px 60px rgba(0,0,0,.6)`, overflow: 'hidden',
      }}>
        {/* cabeçalho */}
        <div style={{ height: HEAD - 34, display: 'flex', alignItems: 'center', gap: 14, padding: '0 22px', borderBottom: `1px solid ${copa.green}44` }}>
          <div style={{ fontFamily: FONT_DISPLAY, fontSize: 34, color: '#fff', letterSpacing: 2, whiteSpace: 'nowrap' }}>
            CLASSIFICAÇÃO{grupo ? <span style={{ color: copa.green }}> · {grupo}</span> : null}
          </div>
          {anyLive && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#3a0d0b', border: '1px solid #ff3b30', borderRadius: 999, padding: '3px 12px' }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#ff3b30', opacity: blink ? 1 : 0.25 }} />
              <span style={{ fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 18, color: '#ffb3ad', letterSpacing: 3 }}>AO VIVO</span>
            </div>
          )}
          <div style={{ marginLeft: 'auto', fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 16, color: `${copa.green}cc`, letterSpacing: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 260 }}>{camp}</div>
        </div>
        {/* nomes das colunas */}
        <div style={{ height: 34, display: 'flex', alignItems: 'center', padding: '0 18px', fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 16, letterSpacing: 2, color: copa.inkDim }}>
          <span style={cell(44)}>#</span><span style={{ ...cell(48) }} /><span style={{ flex: 1 }}>TIME</span>
          <span style={cell(54)}>J</span><span style={cell(54)}>V</span><span style={cell(64)}>SG</span><span style={cell(74)}>PTS</span>
        </div>
        {/* linhas */}
        <div style={{ position: 'relative', height: after.length * ROW, margin: '0 10px' }}>
          {after.map((r) => {
            const a = posA.get(r.id)!;
            const b = posB.get(r.id) ?? a;
            const y = (b + (a - b) * ease) * ROW;
            const src = showAfter ? r : (before[b] ?? r);
            const isMover = r.id === p.mover;
            const pos = showAfter ? a + 1 : b + 1;
            const rowIn = interpolate(frame, [6 + Math.min(b, 14) * 1.2, 16 + Math.min(b, 14) * 1.2], [0, 1], clamp);
            return (
              <div key={r.id} style={{
                position: 'absolute', left: 0, right: 0, top: y, height: ROW - 4, display: 'flex', alignItems: 'center', padding: '0 8px',
                borderRadius: 10, opacity: rowIn, zIndex: isMover ? 2 : 1,
                background: isMover ? `rgba(51,224,42,${0.12 + 0.22 * hl})` : pos <= 8 ? 'rgba(255,255,255,0.035)' : 'transparent',
                boxShadow: isMover ? `0 0 ${18 * hl}px ${copa.green}` : 'none',
                transform: `scale(${1 + (isMover ? 0.035 * Math.sin(Math.PI * mv) : 0)})`,
                borderLeft: `4px solid ${pos <= 8 ? copa.green : '#3a4a40'}`,
              }}>
                <span style={{ ...cell(44), ...num, fontSize: 24, color: pos <= 8 ? copa.green : '#9fb3a6' }}>{pos}</span>
                <span style={{ ...cell(48), display: 'flex', justifyContent: 'center' }}><Crest src={r.logo} size={32} /></span>
                <span style={{ flex: 1, fontFamily: FONT_DISPLAY, fontSize: 25, color: '#fff', letterSpacing: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', paddingLeft: 6 }}>
                  {r.name.toUpperCase()}
                  {r.live && <span style={{ marginLeft: 10, fontFamily: FONT_CONDENSED, fontSize: 14, color: '#ff8077', letterSpacing: 2, verticalAlign: 'middle' }}>● AO VIVO</span>}
                </span>
                <span style={{ ...cell(54), ...num }}>{src.j}</span>
                <span style={{ ...cell(54), ...num }}>{src.v}</span>
                <span style={{ ...cell(64), ...num }}>{src.sg > 0 ? `+${src.sg}` : src.sg}</span>
                <span style={{ ...cell(74), ...num, fontFamily: FONT_DISPLAY, fontSize: 28, color: '#fff' }}>{src.pts}</span>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
