import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { BracketFase, BracketJogo, BracketTeam } from '@aranas/shared';
import { Crest } from './broadcast.js';
import { FONT_CONDENSED, FONT_DISPLAY, copa } from './theme.js';

/**
 * MATA-MATA: o chaveamento (quartas → semi → final) embaixo, no centro. Cada fase entra em sequência;
 * quem passou fica aceso em verde, quem caiu apagado; jogo que não aconteceu mostra dia e hora.
 */
export const BRACKET_DURATION = 360; // 12 s

export interface BracketCardProps { title?: string; fases?: BracketFase[] }

const COL_W = 330;
const GAP = 64;
const BOX_H = 104;
const HEAD = 70;
const AREA_H = 4 * BOX_H + 3 * 22; // altura da 1ª coluna (4 jogos)

const nomeCurto = (t: BracketTeam) => (t.short || t.name).toUpperCase();

function Caixa({ j, aparece }: { j: BracketJogo; aparece: number }) {
  const linha = (t: BracketTeam, outro: BracketTeam) => {
    const definido = t.name !== 'A DEFINIR';
    const perdeu = j.fim && !t.win && (outro.win ?? false);
    return (
      <div style={{ height: 44, display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px', opacity: perdeu ? 0.42 : 1, background: t.win ? `${copa.green}26` : 'transparent', borderLeft: `4px solid ${t.win ? copa.green : 'transparent'}` }}>
        {definido ? <Crest src={t.logo} size={30} /> : <div style={{ width: 30, height: 30, borderRadius: 15, border: `2px dashed ${copa.inkDim}66` }} />}
        <span style={{ flex: 1, fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 24, color: definido ? copa.ink : copa.inkDim, letterSpacing: 0.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{definido ? nomeCurto(t) : 'A DEFINIR'}</span>
        {t.score != null && <span style={{ fontFamily: FONT_DISPLAY, fontSize: 28, color: t.win ? copa.greenGlow : copa.ink, minWidth: 26, textAlign: 'right' }}>{t.score}</span>}
      </div>
    );
  };
  const rodape = j.aoVivo ? '● AO VIVO' : j.penaltis ? 'PÊNALTIS' : j.quando ?? (j.fim ? 'ENCERRADO' : '');
  return (
    <div style={{
      height: BOX_H, borderRadius: 12, overflow: 'hidden', border: `2px solid ${j.aoVivo ? '#ff3b30' : `${copa.green}66`}`,
      background: 'linear-gradient(180deg, rgba(18,25,15,.96), rgba(5,8,5,.96))',
      opacity: aparece, transform: `translateY(${(1 - aparece) * 24}px)`,
    }}>
      {linha(j.home, j.away)}
      {linha(j.away, j.home)}
      <div style={{ height: BOX_H - 88 - 4, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 12, letterSpacing: 1.5, color: j.aoVivo ? '#ff6b61' : copa.inkDim }}>{rodape}</div>
    </div>
  );
}

export const BracketCard: React.FC<BracketCardProps> = (p) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const fases = (p.fases ?? []).filter((f) => f.jogos.length);
  if (!fases.length) return null;
  const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
  const enter = spring({ frame, fps, durationInFrames: 22, config: { damping: 16, mass: 0.8 } });
  const exit = interpolate(frame, [durationInFrames - 22, durationInFrames - 2], [0, 1], clamp);
  const W = fases.length * COL_W + (fases.length - 1) * GAP + 56;
  const H = HEAD + AREA_H + 40;
  // título "COPA ARANÃS 2026 · MATA-MATA"
  const t = p.title ?? '';
  const i = t.lastIndexOf(' · ');
  const [camp, sub] = i > 0 ? [t.slice(0, i), t.slice(i + 3)] : [t, ''];

  return (
    <AbsoluteFill>
      <div style={{
        position: 'absolute', left: '50%', bottom: 44, width: W, height: H, transformOrigin: 'bottom center',
        transform: `translateX(-50%) translateY(${(1 - enter) * 80 + exit * 80}px) scale(0.86)`, opacity: Math.min(1, enter * 1.4) * (1 - exit),
        background: `linear-gradient(180deg, ${copa.panelTop}, ${copa.panelBottom})`,
        border: `3px solid ${copa.green}`, borderRadius: 20, boxShadow: `0 0 26px ${copa.green}88, 0 24px 60px rgba(0,0,0,.6)`, overflow: 'hidden',
      }}>
        <div style={{ height: HEAD, display: 'flex', alignItems: 'center', gap: 16, padding: '0 28px', borderBottom: `1px solid ${copa.green}44` }}>
          <span style={{ fontFamily: FONT_DISPLAY, fontSize: 40, color: copa.green, letterSpacing: 1 }}>{sub || 'MATA-MATA'}</span>
          <span style={{ fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 20, color: copa.inkDim, letterSpacing: 2 }}>{camp}</span>
        </div>
        <div style={{ position: 'relative', display: 'flex', gap: GAP, padding: '20px 28px' }}>
          {fases.map((f, c) => {
            // cada fase entra depois da anterior
            const ap = interpolate(frame, [14 + c * 16, 34 + c * 16], [0, 1], clamp);
            const n = f.jogos.length;
            const passo = AREA_H / n;
            return (
              <div key={f.nome} style={{ width: COL_W, position: 'relative', height: AREA_H }}>
                <div style={{ position: 'absolute', top: -2, left: 0, right: 0, textAlign: 'center', fontFamily: FONT_CONDENSED, fontWeight: 700, fontSize: 15, letterSpacing: 3, color: copa.green, opacity: ap }}>{f.nome}</div>
                {f.jogos.map((j, k) => {
                  const top = passo * k + passo / 2 - BOX_H / 2 + 10;
                  return (
                    <div key={k} style={{ position: 'absolute', left: 0, right: 0, top }}>
                      <Caixa j={j} aparece={interpolate(frame, [14 + c * 16 + k * 3, 30 + c * 16 + k * 3], [0, 1], clamp)} />
                      {/* ligação até o jogo da próxima fase */}
                      {c < fases.length - 1 && (
                        <div style={{ position: 'absolute', left: COL_W, top: BOX_H / 2, width: GAP / 2, height: 2, background: `${copa.green}88`, opacity: ap }} />
                      )}
                      {c > 0 && <div style={{ position: 'absolute', left: -GAP / 2, top: BOX_H / 2, width: GAP / 2, height: 2, background: `${copa.green}88`, opacity: ap }} />}
                    </div>
                  );
                })}
                {/* traço vertical juntando cada par de jogos */}
                {c < fases.length - 1 && Array.from({ length: Math.floor(n / 2) }, (_, k) => (
                  <div key={k} style={{ position: 'absolute', left: COL_W + GAP / 2 - 1, top: passo * 2 * k + passo / 2 + 10, width: 2, height: passo, background: `${copa.green}88`, opacity: ap }} />
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
