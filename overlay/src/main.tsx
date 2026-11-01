import { createRoot } from 'react-dom/client';
import { OverlayApp } from './OverlayApp.js';
import { LineupView } from './LineupView.js';
import { RefereeView } from './RefereeView.js';
import { BreakView } from './BreakView.js';
import { SplitView } from './SplitView.js';
import { ChatView } from './ChatLayer.js';
import './styles.css';

// ?view=lineup   -> gráfico de escalação em tela cheia (Browser Source separada)
// ?view=referee  -> arbitragem em tela cheia
// ?view=all      -> placar + escalação + arbitragem juntos (usado na prévia do celular)
// ?view=split&layer=bg|top -> tela dividida (jogo + drone/celular)
// ?view=intervalo / ?view=inicio -> telas de pausa (cenas [CA] Intervalo / Começaremos em instantes)
// (padrão)       -> overlay do jogo (placar, gol, lower third...)
const view = new URLSearchParams(location.search).get('view');

// saiu versão nova do overlay (npm run build:app) → a fonte do OBS se recarrega sozinha
// (sem isso o OBS continua com as animações antigas até ser reaberto)
{
  // (em dev o script é /src/main.tsx — não casa, fica desligado)
  const mine = document.querySelector<HTMLScriptElement>('script[src*="/assets/index-"]')?.getAttribute('src');
  if (mine) {
    setInterval(async () => {
      try {
        const html = await (await fetch(`${location.pathname}?v=${Date.now()}`, { cache: 'no-store' })).text();
        const now = /src="([^"]*\/assets\/index-[^"]+\.js)"/.exec(html)?.[1];
        if (now && now !== mine) location.reload();
      } catch {
        /* servidor fora */
      }
    }, 30_000);
  }
}

// Sem StrictMode: evita o duplo-mount de efeitos interferir no controle dos <Player>.
createRoot(document.getElementById('root')!).render(
  view === 'intervalo' || view === 'inicio' ? (
    <BreakView kind={view} />
  ) : view === 'split' ? (
    <SplitView />
  ) : view === 'chat' ? (
    <ChatView />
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
