import { useCallback, useEffect, useState } from 'react';
import { VinhetasHL } from './VinhetasHL.js';
import { httpBase } from './serverAddr.js';

/**
 * LANCES E MELHORES MOMENTOS — os lances que o sistema marcou sozinho (gol, cartão, frases de
 * lance do narrador), o replay automático do gol e os vídeos de melhores momentos.
 */

interface Lance {
  id: string;
  at: number;
  kind: 'goal' | 'chance' | 'card' | 'manual';
  label: string;
  half: string;
  minute: string;
  clip?: { path: string; endAt: number };
}
interface HL {
  status: 'idle' | 'building' | 'ready' | 'error';
  progress: number;
  seconds?: number;
  count?: number;
  error?: string;
  builtAt?: number;
}
interface Data {
  ok: boolean;
  lances: Lance[];
  autoGoal: boolean;
  hl: Record<'1T' | 'jogo', HL>;
}

const HALF: Record<string, string> = { '1H': '1ºT', '2H': '2ºT', HT: 'INT', PRE: 'PRÉ', FT: 'FIM', ET1: 'PRO', ET2: 'PRO', PEN: 'PÊN' };

async function post(path: string, body?: unknown) {
  try {
    const r = await fetch(`${httpBase()}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    return (await r.json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
}

export function LancesCard() {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const [mmOnAir, setMmOnAir] = useState(false);
  const [mmLoaded, setMmLoaded] = useState('');
  const load = useCallback(async () => {
    try {
      setD(await (await fetch(`${httpBase()}/api/lances`)).json());
      const mm = await (await fetch(`${httpBase()}/api/melhores`)).json();
      setMmOnAir(!!mm?.onAir);
      setMmLoaded(String(mm?.loaded ?? ''));
    } catch {
      /* servidor fora */
    }
  }, []);
  useEffect(() => {
    load();
    const i = setInterval(load, 2000);
    return () => clearInterval(i);
  }, [load]);
  const act = async (path: string, body?: unknown) => {
    const r = await post(path, body);
    setMsg(r.ok ? '' : r.error ?? 'não deu certo');
    load();
  };

  const HLRow = ({ which, title }: { which: '1T' | 'jogo'; title: string }) => {
    const h = d?.hl[which] ?? { status: 'idle', progress: 0 };
    return (
      <div className="hl-row">
        <div style={{ flex: 1, minWidth: 0 }}>
          <b>{title}</b>
          <div className="hint" style={{ margin: 0 }}>
            {h.status === 'idle' && (which === '1T' ? 'fica pronto sozinho no INTERVALO' : 'fica pronto sozinho no FIM DE JOGO')}
            {h.status === 'building' && `montando… ${Math.round(h.progress * 100)}%`}
            {h.status === 'ready' && `✅ pronto · ${h.count} lance(s) · ${Math.round(h.seconds ?? 0)} s`}
            {h.status === 'error' && <span style={{ color: '#ff9b8f' }}>{h.error}</span>}
          </div>
          {h.status === 'building' && <div className="hl-bar"><i style={{ width: `${Math.round(h.progress * 100)}%` }} /></div>}
        </div>
        <button className="ghost" disabled={h.status === 'building'} onClick={() => act('/api/highlights/build', { which })}>
          {h.status === 'ready' ? 'refazer' : 'gerar agora'}
        </button>
        <button className="primary" disabled={h.status !== 'ready' || mmOnAir} onClick={() => act('/api/melhores/air', { which })}>▶ NO AR</button>
      </div>
    );
  };

  const lances = [...(d?.lances ?? [])].reverse();
  const MMBar = () =>
    mmOnAir ? (
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <span className="pill"><span className="dot on" /> 🔴 melhores momentos no ar — volta sozinho no fim</span>
        <button className="ghost" onClick={() => act('/api/melhores/back')}>⏹ VOLTAR AO VIVO</button>
      </div>
    ) : (
      <p className="hint" style={{ margin: 0 }}>
        {mmLoaded ? <>✅ <b>{mmLoaded}</b> já está carregado na cena <b>"[CA] Melhores Momentos"</b> — dá pra só transicionar pra ela no OBS. </> : null}
        ▶ NO AR (ou a transição no OBS): vinheta na entrada e na saída, selo no canto; acaba o vídeo, volta sozinho.
      </p>
    );
  return (
    <section className="card">
      <h2>🎞 Lances e melhores momentos</h2>
      <label className="check" style={{ fontSize: 15 }}>
        <input type="checkbox" checked={!!d?.autoGoal} onChange={(e) => act('/api/lances/auto', { autoGoal: e.target.checked })} />
        <b>Replay automático no gol</b>
      </label>
      <p className="hint">
        Gol confirmado → depois da vinheta, o replay entra sozinho (lance em velocidade normal, gol em câmera lenta) e volta ao vivo.
        Gol, cartão e as frases de lance do narrador ("na trave", "que chance"…) viram lances marcados sozinhos — o replay é salvo sem
        ninguém precisar apertar nada.
      </p>
      <div className="row">
        <button className="ghost" onClick={() => act('/api/lances/mark', { label: '⚑ Lance marcado' })}>⚑ marcar um lance agora (opcional)</button>
      </div>

      <span className="field">melhores momentos</span>
      <HLRow which="1T" title="1º tempo" />
      <HLRow which="jogo" title="Jogo inteiro" />
      <MMBar />

      <span className="field">vinhetas dos melhores momentos</span>
      <VinhetasHL />

      <span className="field">lances ({lances.length})</span>
      {!lances.length && <p className="hint">Nenhum lance ainda.</p>}
      <div className="lances">
        {lances.map((l) => (
          <div key={l.id} className={`lance k-${l.kind}`}>
            <span className="lance-min">{HALF[l.half] ?? l.half} {l.minute}</span>
            <span className="lance-lbl">{l.label}</span>
            <span className="lance-st">{l.clip ? '✔' : 'salvando…'}</span>
            <button className="ghost" disabled={!l.clip} title="replay deste lance no ar" onClick={() => act(`/api/lances/${l.id}/air`)}>▶</button>
            <button className="ghost" title="tirar da lista (não entra nos melhores momentos)" onClick={() => act(`/api/lances/${l.id}/delete`)}>✕</button>
          </div>
        ))}
      </div>
      {msg && <p className="hint" style={{ color: '#ff9b8f' }}>{msg}</p>}
    </section>
  );
}
