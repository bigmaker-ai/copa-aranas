import { useEffect, useMemo, useState } from 'react';
import type { OverlayState } from '@aranas/shared';
import { httpBase } from './serverAddr.js';

const HTTP = httpBase();

const FORMATIONS = ['4-3-3', '4-2-3-1', '4-4-2', '4-1-4-1', '3-5-2', '3-4-3', '5-3-2', '4-2-2-2'];

interface RPlayer {
  number: number;
  name: string;
  short: string;
  position: string;
  photo: string;
}
interface RTeam {
  slug: string;
  name: string;
  city: string;
  logo: string;
  players: RPlayer[];
  coaches: { name: string; short: string; photo: string }[];
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function slotPositions(formation: string) {
  const rows = formation
    .split('-')
    .map(Number)
    .filter((n) => n > 0);
  const total = rows.reduce((a, b) => a + b, 0);
  if (total !== 10) return slotPositions('4-3-3');
  const out: { x: number; y: number; role: string }[] = [{ x: 0.5, y: 0.94, role: 'GK' }];
  const n = rows.length;
  rows.forEach((count, r) => {
    const y = n === 1 ? 0.5 : lerp(0.78, 0.12, r / (n - 1));
    const role = r === 0 ? 'DEF' : r === n - 1 ? 'ATA' : 'MEI';
    for (let i = 0; i < count; i++) {
      const x = count === 1 ? 0.5 : lerp(0.13, 0.87, i / (count - 1));
      out.push({ x, y, role });
    }
  });
  return out;
}

export function LineupTab({ state }: { state: OverlayState }) {
  const [rosters, setRosters] = useState<RTeam[]>([]);
  const [teamSlug, setTeamSlug] = useState('aranas');
  const [formation, setFormation] = useState('4-2-3-1');
  const [starters, setStarters] = useState<(number | null)[]>(Array(11).fill(null));
  const [reserves, setReserves] = useState<number[]>([]);
  const [coach, setCoach] = useState('');
  const [activeSlot, setActiveSlot] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`${HTTP}/api/rosters`)
      .then((r) => r.json())
      .then((d) => setRosters(d.teams ?? []))
      .catch(() => setMsg('não consegui carregar os elencos (servidor no ar?)'));
  }, []);

  const team = useMemo(() => rosters.find((t) => t.slug === teamSlug), [rosters, teamSlug]);
  const slots = useMemo(() => slotPositions(formation), [formation]);

  // reajusta o array de titulares ao trocar de formação
  useEffect(() => {
    setStarters((prev) => {
      const next = Array(slots.length).fill(null) as (number | null)[];
      for (let i = 0; i < Math.min(prev.length, next.length); i++) next[i] = prev[i];
      return next;
    });
  }, [formation]); // eslint-disable-line

  const usedNumbers = new Set<number>([
    ...starters.filter((n): n is number => n != null),
    ...reserves,
  ]);

  const playerByNum = (num: number) => team?.players.find((p) => p.number === num);

  function assign(num: number) {
    if (activeSlot != null) {
      setStarters((s) => {
        const next = [...s];
        // se o jogador já está em outro slot, tira de lá
        const at = next.indexOf(num);
        if (at >= 0) next[at] = null;
        next[activeSlot] = num;
        return next;
      });
      setReserves((r) => r.filter((n) => n !== num));
      const nextEmpty = starters.findIndex((v, i) => v == null && i !== activeSlot);
      setActiveSlot(nextEmpty >= 0 ? nextEmpty : null);
    } else {
      // sem slot ativo -> vai pro banco
      setReserves((r) => (r.includes(num) ? r : [...r, num]));
    }
  }

  function clearSlot(i: number) {
    setStarters((s) => s.map((v, j) => (j === i ? null : v)));
  }

  function autoFill() {
    if (!team) return;
    const gks = team.players.filter((p) => p.position === 'GK').map((p) => p.number);
    const dfs = team.players.filter((p) => p.position === 'DF').map((p) => p.number);
    const mfs = team.players.filter((p) => p.position === 'MF').map((p) => p.number);
    const fws = team.players.filter((p) => p.position === 'FW').map((p) => p.number);
    const pool = { GK: [...gks], DEF: [...dfs], MEI: [...mfs], ATA: [...fws] };
    const rest = team.players.map((p) => p.number).filter((n) => !usedNumbers.has(n));
    const take = (role: string) => {
      const arr = (pool as any)[role] as number[];
      let n = arr.shift();
      while (n != null && usedNumbers.has(n)) n = arr.shift();
      if (n == null) n = rest.shift();
      if (n != null) usedNumbers.add(n);
      return n ?? null;
    };
    setStarters(slots.map((s) => take(s.role)));
    if (!coach && team.coaches[0]) setCoach(team.coaches[0].name);
  }

  async function send(show: boolean) {
    if (!team) return;
    const filled = starters.filter((n): n is number => n != null);
    if (filled.length < 11) {
      setMsg(`faltam ${11 - filled.length} titulares`);
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      await fetch(`${HTTP}/api/lineup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          team: teamSlug,
          formation,
          coach: coach || undefined,
          starters: filled,
          reserves,
        }),
      });
      if (show) {
        await fetch(`${HTTP}/api/lineup/visible`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ visible: true }),
        });
      }
      setMsg(show ? 'escalação no ar ✓' : 'escalação enviada ✓');
    } catch {
      setMsg('falha ao enviar');
    }
    setBusy(false);
  }

  async function setVisible(visible: boolean) {
    await fetch(`${HTTP}/api/lineup/visible`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ visible }),
    }).catch(() => {});
  }

  async function stepOp(op: 'next' | 'prev' | 'reset' | 'end') {
    await fetch(`${HTTP}/api/lineup/step`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op }),
    }).catch(() => {});
  }

  const onAir = state.lineupBoard?.visible;
  const curStep = state.lineupBoard?.step ?? 0;
  const totalSteps = 3 + (state.lineupBoard?.starters?.length ?? 0);
  const filteredRoster = (team?.players ?? []).filter(
    (p) =>
      !search ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      String(p.number) === search,
  );

  return (
    <div className="grid wide">
      {/* barra de ação */}
      <section className="card">
        <h2>Montar escalação</h2>
        <div className="row">
          <div style={{ flex: 1, minWidth: 180 }}>
            <label className="field">Time</label>
            <select value={teamSlug} onChange={(e) => setTeamSlug(e.target.value)}>
              {rosters.map((t) => (
                <option key={t.slug} value={t.slug}>
                  {t.name} {t.players.length ? `(${t.players.length})` : '— sem elenco'}
                </option>
              ))}
            </select>
          </div>
          <div style={{ width: 150 }}>
            <label className="field">Formação</label>
            <select value={formation} onChange={(e) => setFormation(e.target.value)}>
              {FORMATIONS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: 1, minWidth: 180 }}>
            <label className="field">Técnico</label>
            <input
              list="coaches"
              value={coach}
              onChange={(e) => setCoach(e.target.value)}
              placeholder="nome do técnico"
            />
            <datalist id="coaches">
              {(team?.coaches ?? []).map((c) => (
                <option key={c.name} value={c.name} />
              ))}
            </datalist>
          </div>
        </div>
        <div className="row">
          <button className="ghost" onClick={autoFill} disabled={!team?.players.length}>
            ⚡ preencher automático
          </button>
          <button
            className="ghost"
            onClick={() => {
              setStarters(Array(slots.length).fill(null));
              setReserves([]);
            }}
          >
            limpar tudo
          </button>
          <div style={{ flex: 1 }} />
          {onAir ? (
            <span className="badge-live">NO AR</span>
          ) : (
            <span className="pill">
              <span className="dot off" />
              fora do ar
            </span>
          )}
        </div>
        <div className="row">
          <button className="primary big" onClick={() => send(false)} disabled={busy}>
            enviar dados
          </button>
          {onAir ? (
            <button className="bad big" onClick={() => setVisible(false)}>
              tirar do ar
            </button>
          ) : (
            <button className="good big" onClick={() => send(true)} disabled={busy}>
              ▶ colocar no ar (passo 1)
            </button>
          )}
          {msg && <span className="muted">{msg}</span>}
        </div>

        <div className="row" style={{ marginTop: 4 }}>
          <span className="muted" style={{ flex: 1 }}>
            passo do slide: <b className="mono">{curStep}/{totalSteps}</b>
          </span>
          <button onClick={() => stepOp('prev')} disabled={curStep <= 0}>◀ voltar</button>
          <button className="primary" onClick={() => stepOp('next')} disabled={curStep >= totalSteps}>
            próximo ▶
          </button>
          <button onClick={() => stepOp('end')}>revelar tudo</button>
        </div>
        <p className="hint" style={{ marginTop: 6 }}>
          Quem só "roda a animação" no celular: abre <b>?role=operator</b> — só o botão PRÓXIMO.
        </p>
      </section>

      <div className="lb-cols">
        {/* campinho */}
        <section className="card">
          <h2>Titulares — clique num lugar, depois num jogador</h2>
          <div className="pitch">
            {slots.map((s, i) => {
              const num = starters[i];
              const p = num != null ? playerByNum(num) : undefined;
              return (
                <div
                  key={i}
                  className={`pslot slot ${num != null ? 'filled' : ''} ${activeSlot === i ? 'active' : ''}`}
                  style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%` }}
                  onClick={() => setActiveSlot(activeSlot === i ? null : i)}
                >
                  <div className="pslot-chip">
                    {p?.photo ? <img src={`${HTTP}${p.photo}`} alt="" /> : num ?? s.role}
                  </div>
                  {p ? (
                    <div className="pslot-name">
                      {num} {p.short}
                    </div>
                  ) : (
                    <div className="pslot-pos">{s.role}</div>
                  )}
                  {num != null && (
                    <span
                      className="chip-x"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearSlot(i);
                      }}
                      style={{ fontSize: 10, color: 'var(--faint)', cursor: 'pointer' }}
                    >
                      remover
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{ marginTop: 14 }}>
            <label className="field">Reservas ({reserves.length})</label>
            <div className="chips">
              {reserves.map((num) => {
                const p = playerByNum(num);
                return (
                  <span key={num} className="chip">
                    {num} {p?.short ?? ''}
                    <span className="x" onClick={() => setReserves((r) => r.filter((n) => n !== num))}>
                      ✕
                    </span>
                  </span>
                );
              })}
              {reserves.length === 0 && <span className="muted">nenhum</span>}
            </div>
          </div>
        </section>

        {/* elenco */}
        <section className="card">
          <h2>
            Elenco {team ? `— ${team.name}` : ''}
            {activeSlot != null && (
              <span style={{ color: 'var(--blue)', fontWeight: 700 }}>
                {' '}
                → preenchendo {slots[activeSlot]?.role}
              </span>
            )}
          </h2>
          <div className="row">
            <input
              type="text"
              placeholder="buscar por nome ou número"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="roster">
            {filteredRoster.map((p) => {
              const used = usedNumbers.has(p.number);
              return (
                <div
                  key={p.number}
                  className={`roster-item ${used ? 'used' : ''}`}
                  onClick={() => assign(p.number)}
                >
                  <span className="num">{p.number}</span>
                  <span className="pic">
                    <img src={`${HTTP}${p.photo}`} alt="" loading="lazy" />
                  </span>
                  <span className="nm">{p.name}</span>
                  <span className="tag">{used ? 'escalado' : p.position}</span>
                </div>
              );
            })}
            {filteredRoster.length === 0 && (
              <div style={{ padding: 20 }} className="muted">
                {team?.players.length ? 'nada encontrado' : 'esse time não tem elenco cadastrado'}
              </div>
            )}
          </div>
          <p className="hint" style={{ marginTop: 10 }}>
            Sem lugar selecionado, o clique manda o jogador pro <b>banco</b>.
          </p>
        </section>
      </div>
    </div>
  );
}
