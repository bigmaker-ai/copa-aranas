import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import { RunnerView } from './RunnerView.js';
import { PairScreen } from './PairScreen.js';
import { isNative, needsPairing } from './serverAddr.js';
import './styles.css';

// ?role=operator  -> visão "rodar animação" (celular)
// app nativo       -> sempre operador
// (padrão)         -> painel de edição completo
const roleParam = new URLSearchParams(location.search).get('role');
const role = isNative ? 'operator' : roleParam;

function Root() {
  const [paired, setPaired] = useState(!needsPairing());

  if (!paired) return <PairScreen onPaired={() => setPaired(true)} />;
  return role === 'operator' ? <RunnerView /> : <App />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
