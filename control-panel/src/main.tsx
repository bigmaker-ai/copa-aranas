import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App, { OnlyLineup, OnlyPremios, OnlyPreparar } from './App.js';
import { RunnerView } from './RunnerView.js';
import { PairScreen } from './PairScreen.js';
import { isNative, needsPairing } from './serverAddr.js';
import './styles.css';

type Mode = 'operator' | 'editor';
const MODE_KEY = 'aranas.mode';

function initialMode(): Mode {
  // ?role= na URL sempre manda (link direto no navegador)
  const roleParam = new URLSearchParams(location.search).get('role');
  if (roleParam === 'editor' || roleParam === 'operator') return roleParam;
  // senão: o último modo escolhido no menu, ou o padrão
  try {
    const saved = localStorage.getItem(MODE_KEY);
    if (saved === 'operator' || saved === 'editor') return saved;
  } catch {
    /* ignore */
  }
  return isNative ? 'operator' : 'editor';
}

function Root() {
  const [paired, setPaired] = useState(!needsPairing());
  const [mode, setMode] = useState<Mode>(initialMode);

  const switchMode = (m: Mode) => {
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* ignore */
    }
    setMode(m);
  };

  if (!paired) return <PairScreen onPaired={() => setPaired(true)} />;
  // aberto pela ⚙ da aba Escalação do app da equipe: só o editor de escalação
  const only = new URLSearchParams(location.search).get('only');
  if (only === 'escalacao') return <OnlyLineup />;
  // abas abertas dentro do app da equipe (/movel)
  if (only === 'premios') return <OnlyPremios />;
  if (only === 'preparar') return <OnlyPreparar />;

  return mode === 'operator' ? (
    <RunnerView onSwitchMode={() => switchMode('editor')} />
  ) : (
    <App onSwitchMode={() => switchMode('operator')} />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
