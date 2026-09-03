import { createRoot } from 'react-dom/client';
import { OverlayApp } from './OverlayApp.js';
import { LineupView } from './LineupView.js';
import './styles.css';

// ?view=lineup  -> gráfico de escalação em tela cheia (Browser Source separada)
// ?view=all     -> placar + escalação juntos (usado na prévia do celular)
// (padrão)      -> overlay do jogo (placar, gol, lower third...)
const view = new URLSearchParams(location.search).get('view');

// Sem StrictMode: evita o duplo-mount de efeitos interferir no controle dos <Player>.
createRoot(document.getElementById('root')!).render(
  view === 'lineup' ? (
    <LineupView />
  ) : view === 'all' ? (
    <>
      <OverlayApp />
      <LineupView />
    </>
  ) : (
    <OverlayApp />
  ),
);
