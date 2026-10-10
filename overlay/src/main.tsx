import { createRoot } from 'react-dom/client';
import { OverlayApp } from './OverlayApp.js';
import { LineupView } from './LineupView.js';
import { RefereeView } from './RefereeView.js';
import { BreakView } from './BreakView.js';
import './styles.css';

// ?view=lineup   -> gráfico de escalação em tela cheia (Browser Source separada)
// ?view=referee  -> arbitragem em tela cheia
// ?view=all      -> placar + escalação + arbitragem juntos (usado na prévia do celular)
// ?view=intervalo / ?view=inicio -> telas de pausa (cenas [CA] Intervalo / Começaremos em instantes)
// (padrão)       -> overlay do jogo (placar, gol, lower third...)
const view = new URLSearchParams(location.search).get('view');

// Sem StrictMode: evita o duplo-mount de efeitos interferir no controle dos <Player>.
createRoot(document.getElementById('root')!).render(
  view === 'intervalo' || view === 'inicio' ? (
    <BreakView kind={view} />
  ) : view === 'lineup' ? (
    <LineupView />
  ) : view === 'referee' ? (
    <RefereeView />
  ) : view === 'all' ? (
    <>
      <OverlayApp />
      <LineupView />
      <RefereeView />
    </>
  ) : (
    <OverlayApp />
  ),
);
