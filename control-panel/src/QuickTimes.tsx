import { useEffect, useState } from 'react';
import { httpBase } from './serverAddr.js';

/** escolha rápida de tempo (segundos) ao lado dos botões — grava no servidor na hora */
function TimeSelect({ label, value, options, onPick, after }: { label: string; value: number; options: number[]; onPick: (s: number) => void; after?: string }) {
  const opts = options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
  return (
    <label className="check" style={{ gap: 8 }}>
      {label}
      <select value={value} onChange={(e) => onPick(Number(e.target.value))}>
        {opts.map((s) => <option key={s} value={s}>{s} segundos</option>)}
      </select>
      {after}
    </label>
  );
}

const post = (p: string, body: unknown) =>
  fetch(`${httpBase()}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);

/** ▶ REPLAY: quantos segundos do fim do GRAVAR vão pro ar */
export function ReplayTailSelect() {
  const [v, setV] = useState<number | null>(null);
  useEffect(() => {
    fetch(`${httpBase()}/api/lances`).then((r) => r.json()).then((d) => setV(d?.tailSec ?? 12)).catch(() => setV(12));
  }, []);
  if (v == null) return null;
  return (
    <TimeSelect label="▶ replay mostra os últimos" value={v} options={[6, 8, 10, 12, 15, 20, 25, 30]}
      onPick={(s) => { setV(s); post('/api/replay/tail', { seconds: s }); }}
      after="antes do GRAVAR" />
  );
}

/** quanto tempo a tela de patrocínio fica no ar antes de voltar sozinha */
export function PatroTimeSelect({ value, onSaved }: { value: number; onSaved?: () => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <TimeSelect label="fica no ar" value={v} options={[5, 8, 10, 15, 20, 30, 45, 60, 90, 120]}
      onPick={async (s) => { setV(s); await post('/api/patrocinio/opts', { seconds: s }); onSaved?.(); }}
      after="e volta sozinha" />
  );
}
