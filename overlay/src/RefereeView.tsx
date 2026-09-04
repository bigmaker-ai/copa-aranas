import { useOverlaySocket } from './useOverlaySocket.js';
import { LITE } from './env.js';

const GREEN = '#33E02A';

function Row({ label, name }: { label: string; name: string }) {
  if (!name) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 18, padding: '10px 0' }}>
      <span
        style={{
          fontFamily: 'Roboto Condensed, sans-serif',
          fontWeight: 700,
          fontSize: 22,
          letterSpacing: 2,
          color: GREEN,
          width: 220,
          textAlign: 'right',
          textTransform: 'uppercase',
        }}
      >
        {label}
      </span>
      <span style={{ fontFamily: 'Anton, sans-serif', fontSize: 40, color: '#fff', lineHeight: 1 }}>
        {name}
      </span>
    </div>
  );
}

/** Rota ?view=referee — arbitragem em tela cheia (Browser Source separada no OBS). */
export function RefereeView() {
  const { state, connected } = useOverlaySocket();
  const r = state.referee ?? { visible: false, main: '', assistant1: '', assistant2: '', fourth: '' };
  const show = !!r.visible && !!(r.main || r.assistant1 || r.assistant2 || r.fourth);

  return (
    <>
      <div
        style={{
          position: 'fixed',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: show ? 1 : 0,
          transition: 'opacity 500ms ease',
          pointerEvents: 'none',
        }}
      >
        {/* fundo estádio + escurecimento */}
        <img
          src="/lineup/bg-stadium.png"
          alt=""
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            filter: LITE ? 'brightness(0.4) saturate(0.85)' : 'brightness(0.4) saturate(0.85) blur(2px)',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'radial-gradient(120% 90% at 50% 30%, transparent 20%, rgba(0,0,0,0.8) 100%)',
          }}
        />

        <div
          style={{
            position: 'relative',
            padding: '46px 70px',
            borderRadius: 20,
            background: 'linear-gradient(180deg, rgba(9,17,13,0.95), rgba(4,10,7,0.95))',
            border: `2px solid ${GREEN}`,
            boxShadow: `0 0 40px rgba(51,224,42,0.25), 0 20px 50px rgba(0,0,0,0.6)`,
            transform: show ? 'translateY(0) scale(1)' : 'translateY(30px) scale(0.96)',
            transition: 'transform 560ms cubic-bezier(0.16,1,0.3,1)',
          }}
        >
          <div
            style={{
              fontFamily: 'Anton, sans-serif',
              fontSize: 30,
              letterSpacing: 6,
              color: GREEN,
              marginBottom: 18,
              textAlign: 'center',
            }}
          >
            ARBITRAGEM
          </div>
          <Row label="Árbitro" name={r.main} />
          <Row label="Assistente 1" name={r.assistant1} />
          <Row label="Assistente 2" name={r.assistant2} />
          <Row label="4º Árbitro" name={r.fourth} />
        </div>
      </div>
      {!connected && <div className="conn-badge">arbitragem — sem servidor</div>}
    </>
  );
}
