import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import { RunnerView } from './RunnerView.js';
import { PairScreen } from './PairScreen.js';
import { isNative, needsPairing } from './serverAddr.js';
import './styles.css';

type Mode = 'operator' | 'editor';
const MODE_KEY = 'aranas.mode';

function initialMode(): Mode {
  const saved = (() => {
    try {
      return localStorage.getItem(MODE_KEY) as Mode | null;
    } catch {
      return null;
    }
  })();
  if (saved === 'operator' || saved === 'editor') return saved;
  const roleParam = new URLSearchParams(location.search).get('role');
  if (roleParam === 'editor') return 'editor';
  if (roleParam === 'operator') return 'operator';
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
