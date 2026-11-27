import { useEffect, useMemo, useState } from 'react';
import type { AwardKind, Cue, OverlayState, Side } from '@aranas/shared';
import { httpBase } from './serverAddr.js';

/**
 * ABA PRÊMIOS — vinhetas de fim de Copa, sem votação: o operador escolhe e põe no ar.
 *   • CAMPEÃO (um dos dois times do jogo)
 *   • MELHOR JOGADOR / GOLEIRO / ARTILHEIRO / TÉCNICO / REVELAÇÃO — de QUALQUER time do campeonato
 * Todo botão de pôr no ar pede 2 cliques (o 1º arma por 4 s), pra não soltar sem querer.
 */

type CueFn = (cue: Cue) => void;

interface RPlayer { number: number; name: string; short: string; position: string; photo: string; apelido?: string }
interface RCoach { name: string; short: string; photo: string }
interface RTeam { slug: string; name: string; city: string; logo: string; players: RPlayer[]; coaches: RCoach[] }

const KINDS: Array<{ k: AwardKind; label: string; ico: string; detail: string }> = [
  { k: 'mvp', label: 'Melhor jogador', ico: '⭐', detail: 'ex: 5 GOLS E 4 ASSISTÊNCIAS' },
  { k: 'goleiro', label: 'Melhor goleiro', ico: '🧤', detail: 'ex: 4 JOGOS SEM SOFRER GOL' },
  { k: 'artilheiro', label: 'Artilheiro', ico: '⚽', detail: 'ex: 12 GOLS' },
  { k: 'tecnico', label: 'Melhor técnico', ico: '📋', detail: 'ex: INVICTO NA COPA' },
  { k: 'revelacao', label: 'Revelação', ico: '🌟', detail: 'ex: 17 ANOS' },
];
const POS: Record<string, string> = { GK: 'GOL', DF: 'DEF', MF: 'MEI', FW: 'ATA' };
const AIRED_KEY = 'aranas.premios.v1';

/** 1º clique arma, 2º (em até 4 s) confirma */
function useArm<T>() {
  const [armed, setArmed] = useState<T | null>(null);
  useEffect(() => {
    if (armed == null) return;
    const t = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  const click = (v: T, fire: () => void) => {
    if (armed === v) { fire(); setArmed(null); } else setArmed(v);
  };
  return { armed, click };
}

export function PremiosTab({ state, cue }: { state: OverlayState; cue: CueFn }) {
  return (
    <div className="grid">
      <ChampionCard state={state} cue={cue} />
      <AwardCard state={state} cue={cue} />
    </div>
  );
}

/* ───────────── CAMPEÃO ───────────── */

function ChampionCard({ state, cue }: { state: OverlayState; cue: CueFn }) {
  const { armed, click } = useArm<Side>();
  return (
    <section className="card">
      <h2>🏆 Campeão da Copa</h2>
      <p className="hint" style={{ marginTop: 0 }}>Tela cheia com o escudo do time, o troféu e papel picado (13 s). Clique duas vezes no time campeão.</p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {(['home', 'away'] as Side[]).map((side) => (
          <button key={side} className={armed === side ? 'bad big' : 'primary big'} onClick={() => click(side, () => cue({ name: 'champion', team: side }))}>
            {armed === side ? `CONFIRMAR: ${state.teams[side].name}` : `🏆 ${state.teams[side].name} CAMPEÃO`}
          </button>
        ))}
      </div>
    </section>
  );
}

/* ───────────── PRÊMIOS INDIVIDUAIS ───────────── */

function AwardCard({ state, cue }: { state: OverlayState; cue: CueFn }) {
  const [teams, setTeams] = useState<RTeam[]>([]);
  const [msg, setMsg] = useState('carregando os times…');
  const [kind, setKind] = useState<AwardKind>('mvp');
  const [slug, setSlug] = useState('');
  const [pick, setPick] = useState(''); // índice do jogador/técnico na lista
  const [name, setName] = useState('');
  const [detail, setDetail] = useState('');
  const [aired, setAired] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem(AIRED_KEY) ?? '{}'); } catch { return {}; }
  });
  const { armed, click } = useArm<string>();

  useEffect(() => {
    fetch(`${httpBase()}/api/rosters`).then((r) => r.json()).then((d) => {
      const list: RTeam[] = (d.teams ?? []).slice().sort((a: RTeam, b: RTeam) => a.name.localeCompare(b.name, 'pt-BR'));
      setTeams(list);
      setMsg(list.length ? '' : 'nenhum time no elenco');
      // começa no time da casa do jogo (se achar)
      const home = state.teams.home.name.toUpperCase();
      setSlug((s) => s || (list.find((t) => t.name.toUpperCase() === home) ?? list[0])?.slug || '');
    }).catch(() => setMsg('sem conexão com o servidor'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const team = teams.find((t) => t.slug === slug);
  const coachMode = kind === 'tecnico';
  const people = useMemo(() => {
    if (!team) return [];
    if (coachMode) return team.coaches.map((c) => ({ label: c.short || c.name, name: c.short || c.name, photo: c.photo, number: undefined as number | undefined }));
    const ps = team.players.slice().sort((a, b) =>
      kind === 'goleiro' ? Number(b.position === 'GK') - Number(a.position === 'GK') || a.number - b.number : a.number - b.number);
    return ps.map((p) => ({
      label: `${p.number} · ${(p.apelido || p.short || p.name).toUpperCase()}${POS[p.position] ? ` (${POS[p.position]})` : ''}`,
      name: (p.apelido || p.short || p.name).toUpperCase(), photo: p.photo, number: p.number as number | undefined,
    }));
  }, [team, coachMode, kind]);

  // troca de time/categoria: limpa a pessoa escolhida
  useEffect(() => { setPick(''); setName(''); }, [slug, coachMode]);
  const person = pick !== '' ? people[Number(pick)] : undefined;
  useEffect(() => { if (person) setName(person.name); }, [person]);

  const info = KINDS.find((x) => x.k === kind)!;
  const ready = !!team && !!name.trim();
  const fire = () => {
    if (!team) return;
    cue({
      name: 'award', kind, person: name.trim().toUpperCase(), photo: person?.photo || undefined,
      number: coachMode ? undefined : person?.number, teamName: team.name, teamLogo: team.logo || undefined,
      detail: detail.trim() || undefined,
    });
    const next = { ...aired, [kind]: `${name.trim().toUpperCase()} · ${team.name}` };
    setAired(next);
    try { localStorage.setItem(AIRED_KEY, JSON.stringify(next)); } catch { /* sem storage */ }
  };

  return (
    <section className="card">
      <h2>🥇 Prêmios da Copa</h2>
      <p className="hint" style={{ marginTop: 0 }}>Sem votação: escolha o prêmio, o time (qualquer um do campeonato) e quem ganhou. Tela cheia de 11 s.</p>

      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {KINDS.map((x) => (
          <button key={x.k} className={kind === x.k ? 'good' : 'ghost'} onClick={() => setKind(x.k)} title={aired[x.k] ? `já foi ao ar: ${aired[x.k]}` : undefined}>
            {x.ico} {x.label}{aired[x.k] ? ' ✔' : ''}
          </button>
        ))}
      </div>

      {msg ? <p className="hint">{msg}</p> : (
        <>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <label className="hint" style={{ margin: 0, flex: '1 1 200px' }}>time
              <select value={slug} onChange={(e) => setSlug(e.target.value)} style={{ width: '100%' }}>
                {teams.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}
              </select>
            </label>
            <label className="hint" style={{ margin: 0, flex: '2 1 260px' }}>{coachMode ? 'técnico' : 'jogador'}
              <select value={pick} onChange={(e) => setPick(e.target.value)} style={{ width: '100%' }}>
                <option value="">— escolher —</option>
                {people.map((p, i) => <option key={i} value={i}>{p.label}</option>)}
              </select>
            </label>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <label className="hint" style={{ margin: 0, flex: '1 1 200px' }}>nome na tela
              <input type="text" value={name} placeholder="nome que aparece" onChange={(e) => setName(e.target.value)} style={{ width: '100%' }} />
            </label>
            <label className="hint" style={{ margin: 0, flex: '2 1 260px' }}>linha extra (opcional)
              <input type="text" value={detail} placeholder={info.detail} onChange={(e) => setDetail(e.target.value)} style={{ width: '100%' }} />
            </label>
          </div>

          {/* prévia */}
          {team && (
            <div className="row" style={{ alignItems: 'center', gap: 12, background: 'var(--panel-2)', borderRadius: 12, padding: 10 }}>
              <div style={{ width: 64, height: 78, display: 'grid', placeItems: 'end center', overflow: 'hidden' }}>
                {person?.photo
                  ? <img src={`${httpBase()}${person.photo}`} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                  : <span style={{ fontSize: 34 }}>{info.ico}</span>}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, letterSpacing: 1 }}>{info.label.toUpperCase()}</div>
                <div style={{ fontSize: 18, fontWeight: 800 }}>{name.trim().toUpperCase() || '—'}</div>
                <div className="hint" style={{ margin: 0 }}>{team.name}{detail.trim() ? ` · ${detail.trim().toUpperCase()}` : ''}{person && !person.photo ? ' · sem foto (vai a camisa com o número)' : ''}</div>
              </div>
              {team.logo && <img src={`${httpBase()}${team.logo}`} alt="" style={{ width: 54, height: 54, objectFit: 'contain' }} />}
            </div>
          )}

          <div className="row">
            <button className={armed === kind ? 'bad big' : 'primary big'} disabled={!ready} onClick={() => click(kind, fire)} style={{ width: '100%' }}>
              {armed === kind ? `CONFIRMAR: ${info.label.toUpperCase()} NO AR` : `${info.ico} PÔR NO AR: ${info.label.toUpperCase()}`}
            </button>
          </div>
          {aired[kind] && <p className="hint" style={{ margin: 0 }}>✔ já foi ao ar: {aired[kind]}</p>}
        </>
      )}
    </section>
  );
}
