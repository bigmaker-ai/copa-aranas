import { useCallback, useEffect, useState } from 'react';
import type { MatchInfo } from '@aranas/shared';
import { httpBase } from './serverAddr.js';

/**
 * "JOGO DE HOJE" — puxa o calendário do campeonato (iFut) e configura o jogo com um toque:
 * times, escudos, cores, elencos, rodada, estádio, placar/relógio zerados.
 */

interface G {
  id: number;
  date: string | null;
  round: string;
  field: string;
  home: { name: string; slug: string | null; id: number | null };
  away: { name: string; slug: string | null; id: number | null };
  finished: boolean;
}
interface Resp {
  ok: boolean;
  error?: string;
  warning?: string;
  stale?: boolean;
  champName?: string;
  today: G[];
  upcoming: G[];
  current: MatchInfo | null;
}

const DRAFT_KEY = 'aranas.lineupDraft.v2'; // mesmo da aba Escalação
const when = (iso: string | null) => {
  if (!iso) return 'sem data';
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }) + ' ' +
    d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
};

export function MatchPicker({ gameRunning }: { gameRunning: boolean }) {
  const [r, setR] = useState<Resp | null>(null);
  const [busy, setBusy] = useState<number | 'refresh' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [showMore, setShowMore] = useState(false);

  const load = useCallback(async (force = false) => {
    if (force) setBusy('refresh');
    try {
      setR(await (await fetch(`${httpBase()}/api/ifut/games${force ? '?force=1' : ''}`)).json());
    } catch {
      setR({ ok: false, error: 'sem conexão com o servidor', today: [], upcoming: [], current: null });
    }
    setBusy(null);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const pick = async (g: G) => {
    if (gameRunning && confirmId !== g.id) {
      setConfirmId(g.id);
      return;
    }
    setConfirmId(null);
    setBusy(g.id);
    setMsg(null);
    try {
      const res = await (await fetch(`${httpBase()}/api/ifut/setup`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: g.id }),
      })).json();
      if (res.ok) {
        // a aba Escalação já abre com o time certo de cada lado (só falta marcar os titulares)
        for (const [side, t] of [['home', g.home], ['away', g.away]] as const) {
          if (!t.slug) continue;
          try {
            localStorage.setItem(`${DRAFT_KEY}.${side}`, JSON.stringify({
              teamSlug: t.slug, formation: '4-2-3-1', starters: Array(11).fill(null), reserves: [], coach: '', autoBench: true, pending: null,
            }));
          } catch { /* ignore */ }
        }
        setMsg({ ok: true, text: `✔ ${g.home.name} x ${g.away.name} configurado. Falta só marcar os titulares na aba Escalação.${res.notes?.length ? ' ⚠ ' + res.notes.join(' · ') : ''}` });
      } else setMsg({ ok: false, text: res.error ?? 'não deu certo' });
    } catch {
      setMsg({ ok: false, text: 'sem conexão com o servidor' });
    }
    setBusy(null);
    load();
  };

  const isCurrent = (g: G) => r?.current?.ifutId === g.id;
  const Btn = ({ g, big }: { g: G; big?: boolean }) => (
    <button className={`match-btn ${big ? 'big' : ''} ${isCurrent(g) ? 'cur' : ''}`} disabled={busy !== null} onClick={() => pick(g)}>
      <span className="match-teams">{g.home.name} <i>x</i> {g.away.name}</span>
      <span className="match-meta">{when(g.date)} · {g.round} · {g.field.trim()}</span>
      {isCurrent(g) && <span className="match-cur">✅ configurado</span>}
      {confirmId === g.id && <span className="match-warn">tem jogo em andamento — toque de novo pra trocar (zera o placar)</span>}
      {busy === g.id && <span className="match-cur">configurando…</span>}
    </button>
  );

  return (
    <section className="card">
      <h2>⚽ Jogo de hoje {r?.champName ? `· ${r.champName}` : ''}</h2>
      {!r && <p className="hint">buscando o calendário…</p>}
      {r && !r.ok && <p className="hint" style={{ color: '#ff9b8f' }}>{r.error}</p>}
      {r?.warning && <p className="hint" style={{ color: '#ffd27a' }}>⚠ {r.warning}</p>}
      {r?.ok && (
        <>
          {r.today.length > 0 ? (
            <div className="match-list">{r.today.map((g) => <Btn key={g.id} g={g} big />)}</div>
          ) : (
            <p className="hint">Nenhum jogo hoje no calendário do campeonato.</p>
          )}
          {(r.today.length === 0 || showMore) && r.upcoming.length > 0 && (
            <>
              <span className="field">próximos jogos</span>
              <div className="match-list">{r.upcoming.map((g) => <Btn key={g.id} g={g} />)}</div>
            </>
          )}
          <div className="row">
            {r.today.length > 0 && <button className="ghost" onClick={() => setShowMore((v) => !v)}>{showMore ? 'esconder' : 'outros jogos'}</button>}
            <button className="ghost" disabled={busy === 'refresh'} onClick={() => load(true)}>
              {busy === 'refresh' ? 'atualizando…' : '↻ atualizar do iFut'}
            </button>
          </div>
        </>
      )}
      {msg && <div className={`prep-msg ${msg.ok ? 'ok' : ''}`}>{msg.text}</div>}
    </section>
  );
}
