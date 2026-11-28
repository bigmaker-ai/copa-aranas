import { useState } from 'react';
import { httpBase } from './serverAddr.js';

/** botão manual "CONSERTAR O OBS" (barra de cima do painel): pra quando nada aparece no OBS (placar,
 *  animações) porque um OBS fechado travou escondido — ver server/src/obssaude.ts. Fecha todos os OBS e
 *  abre um limpo. O servidor recusa se estiver transmitindo ou gravando. */
export function ObsFixButton() {
  const [busy, setBusy] = useState(false);
  const consertar = async () => {
    if (!confirm('CONSERTAR O OBS\n\nFecha todos os OBS (inclusive algum travado escondido) e abre de novo.\nUse só sem nada no ar. Continuar?')) return;
    setBusy(true);
    try {
      const r = (await (await fetch(`${httpBase()}/api/obs/consertar`, { method: 'POST' })).json()) as { ok: boolean; nota?: string; error?: string };
      alert(r.ok ? `✔ ${r.nota}` : `⚠ ${r.error ?? 'reinicie o servidor do sistema para usar este botão'}`);
    } catch {
      alert('⚠ sem conexão com o servidor');
    }
    setBusy(false);
  };
  return (
    <button className="mode-switch" disabled={busy} title="Fecha todos os OBS (inclusive um travado escondido) e abre de novo" onClick={consertar}>
      {busy ? '🛠 consertando…' : '🛠 Consertar OBS'}
    </button>
  );
}
