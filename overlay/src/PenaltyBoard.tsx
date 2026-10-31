import { penaltyStatus, type OverlayState, type Side } from '@aranas/shared';

const GREEN = '#33E02A';
const RED = '#ff3b30';
/** tamanho na tela (1 = 1180 px de largura; 0,5 ≈ o tamanho do placar do jogo) */
const ESCALA = 0.5;

/**
 * PLACAR DE PÊNALTIS — embaixo, no centro. Cada time numa linha: escudo, sigla, as cobranças em
 * bolinhas (✓ gol · ✗ perdeu · vazia = falta bater) e o total. Seta piscando em quem bate agora.
 * Decidiu → faixa com o vencedor. O placar normal sai enquanto este está na tela.
 */
export function PenaltyBoard({ state }: { state: OverlayState }) {
  const p = state.penalties;
  const on = !!p?.active;
  const st = penaltyStatus(p);
  const kicks = p?.kicks ?? [];
  const lastIdx = kicks.length - 1;

  // função comum (não componente): um componente criado aqui dentro era RECRIADO a cada atualização da
  // tela, e a animação da cobrança nova recomeçava do zero — ficava presa num pontinho
  const row = (side: Side) => {
    const t = state.teams[side];
    const mine = kicks.map((k, i) => ({ ...k, i })).filter((k) => k.team === side);
    const turn = !st.winner && st.next === side;
    const lost = !!st.winner && st.winner !== side;
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 22, height: 92, opacity: lost ? 0.55 : 1, transition: 'opacity 400ms' }}>
        <span style={{
          width: 0, height: 0, borderTop: '14px solid transparent', borderBottom: '14px solid transparent',
          borderLeft: `20px solid ${GREEN}`, opacity: turn ? 1 : 0, animation: turn ? 'pen-turn 0.9s ease-in-out infinite' : undefined,
          filter: `drop-shadow(0 0 8px ${GREEN})`,
        }} />
        {t.logoUrl ? <img src={t.logoUrl} style={{ width: 70, height: 70, objectFit: 'contain', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.6))' }} /> : <span style={{ width: 70 }} />}
        <span style={{ fontFamily: "'Anton', sans-serif", fontSize: 48, color: '#fff', width: 150, letterSpacing: 2 }}>
          {(t.shortName || t.name).toUpperCase().slice(0, 6)}
        </span>
        <div style={{ display: 'flex', gap: 12, flex: 1 }}>
          {Array.from({ length: st.slots }, (_, k) => {
            const kk = mine[k];
            const fresh = kk && kk.i === lastIdx;
            const col = kk ? (kk.scored ? GREEN : RED) : 'transparent';
            return (
              <span key={k} style={{
                width: 52, height: 52, borderRadius: '50%', display: 'grid', placeItems: 'center',
                border: `3px solid ${kk ? col : 'rgba(255,255,255,.35)'}`, background: kk ? col : 'rgba(255,255,255,.04)',
                boxShadow: kk ? `0 0 16px ${col}99` : undefined,
                fontFamily: "'Anton', sans-serif", fontSize: 30, color: kk?.scored ? '#04140a' : '#fff',
                animation: fresh ? 'pen-pop 520ms cubic-bezier(.2,1.6,.4,1)' : undefined,
              }}>{kk ? (kk.scored ? '✓' : '✕') : ''}</span>
            );
          })}
        </div>
        <span style={{ fontFamily: "'Anton', sans-serif", fontSize: 64, color: '#fff', width: 70, textAlign: 'right' }}>{st.score[side]}</span>
      </div>
    );
  };

  return (
    <>
      <style>{`
        @keyframes pen-pop { 0% { transform: scale(.2); } 60% { transform: scale(1.25); } 100% { transform: scale(1); } }
        @keyframes pen-turn { 0%, 100% { transform: translateX(0); opacity: 1; } 50% { transform: translateX(6px); opacity: .45; } }
        @keyframes pen-win { 0% { transform: scaleX(0); } 100% { transform: scaleX(1); } }
      `}</style>
      <div style={{
        // lá em cima, no lugar do placar do jogo (que sai durante a disputa) e menor — não tampa o campo
        position: 'absolute', left: 52, top: 40, width: 1180, pointerEvents: 'none', transformOrigin: 'top left',
        opacity: on ? 1 : 0, transform: on ? `translateY(0) scale(${ESCALA})` : `translateY(-40px) scale(${ESCALA})`,
        transition: 'opacity 420ms ease, transform 520ms cubic-bezier(0.16,1,0.3,1)',
      }}>
        {/* título */}
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: -4 }}>
          <span style={{
            background: GREEN, color: '#041004', fontFamily: "'Anton', sans-serif", fontSize: 34, letterSpacing: 4, padding: '4px 34px 2px',
            clipPath: 'polygon(14px 0, calc(100% - 14px) 0, 100% 100%, 0 100%)', boxShadow: `0 0 24px ${GREEN}`,
          }}>{st.suddenDeath && !st.winner ? 'PÊNALTIS · MORTE SÚBITA' : 'DISPUTA DE PÊNALTIS'}</span>
        </div>
        <div style={{
          padding: '14px 40px', background: 'linear-gradient(180deg, rgba(14,22,16,.96), rgba(4,8,6,.96))',
          border: `3px solid ${GREEN}`, borderRadius: 14, boxShadow: `0 0 26px ${GREEN}55, 0 18px 40px rgba(0,0,0,.6)`,
        }}>
          {row('home')}
          <div style={{ height: 1, background: `${GREEN}33`, margin: '4px 0' }} />
          {row('away')}
        </div>
        {/* vencedor */}
        {st.winner && (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 10 }}>
            <span style={{
              background: '#fff', color: '#04140a', fontFamily: "'Anton', sans-serif", fontSize: 40, letterSpacing: 3, padding: '6px 40px 4px',
              borderRadius: 8, boxShadow: `0 0 30px ${GREEN}`, animation: 'pen-win 500ms cubic-bezier(0.16,1,0.3,1)', transformOrigin: 'center',
            }}>🏆 {(state.teams[st.winner].name).toUpperCase()} VENCE NOS PÊNALTIS · {st.score.home} × {st.score.away}</span>
          </div>
        )}
      </div>
    </>
  );
}
