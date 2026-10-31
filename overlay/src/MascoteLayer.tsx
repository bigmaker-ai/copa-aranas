import { useEffect, useState } from 'react';
import type { OverlayState } from '@aranas/shared';

/**
 * MASCOTE: toca a animação sem fundo (WebM com transparência, já com o mascote no canto certo
 * da tela 1920×1080) uma vez por cima do jogo e some. Reconectou no meio? Só toca se ainda está no tempo.
 */
export function MascoteLayer({ state }: { state: OverlayState }) {
  const m = state.mascote;
  const [atual, setAtual] = useState<number | null>(null);

  useEffect(() => {
    if (!m) { setAtual(null); return; }
    if (Date.now() - m.at > m.dur * 1000) return; // velho (reconectou depois que acabou)
    setAtual(m.at);
    // garantia: some mesmo se o vídeo travar
    const t = setTimeout(() => setAtual((a) => (a === m.at ? null : a)), m.dur * 1000 + 1500);
    return () => clearTimeout(t);
  }, [m?.at, m === null]);

  if (!m || atual !== m.at) return null;
  return (
    <video
      key={m.at}
      src={`http://${location.hostname}:4000${m.url}`}
      autoPlay
      muted
      playsInline
      onEnded={() => setAtual(null)}
      onError={() => setAtual(null)}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }}
    />
  );
}
