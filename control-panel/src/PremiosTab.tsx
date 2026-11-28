import { useEffect, useMemo, useState } from 'react';
import type { AwardKind, AwardPick, Cue, OverlayState, Side, StatePatch } from '@aranas/shared';
import { httpBase } from './serverAddr.js';

/**
 * ABA PRÊMIOS — vinhetas de fim de Copa, sem votação.
 *   • Tela principal: um botão grande por prêmio com a FOTO, o nome e o time de quem ganhou → toca e vai ao ar.
 *   • ⚙ (engrenagem): escolhe antes quem ganhou cada prêmio — time (qualquer um do campeonato) e a foto
 *     do jogador/técnico, igual à escalação. Fica salvo no PC (estado `premios`), vale pra todos os celulares.
 * Pôr no ar pede 2 toques (o 1º arma por 4 s), pra não soltar sem querer.
 */

type CueFn = (cue: Cue) => void;
type PatchFn = (patch: StatePatch) => void;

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
const GOLD = '#f6c945';

/** foto pequena com o rosto no centro (o servidor cai na original se faltar) */
const face = (path?: string) => (path ? `${httpBase()}${path.replace(/^\/?(players|coaches)\//, '/rostos/$1/')}` : '');
const full = (path?: string) => (path ? `${httpBase()}${path}` : '');

/** 1º toque arma, 2º (em até 4 s) confirma */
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

export function PremiosTab({ state, cue, patch }: { state: OverlayState; cue: CueFn; patch: PatchFn }) {
  // ?cfg=1 abre direto na ⚙ (atalho)
  const [config, setConfig] = useState(() => new URLSearchParams(location.search).get('cfg') === '1');
  const picks = state.premios ?? {};
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(360px, 100%), 1fr))' }}>
      {/* as animações saem sozinhas (campeão 13 s, prêmio 11 s); este botão corta antes, com a saída suave */}
      <button className="bad big" style={{ gridColumn: '1 / -1', minWidth: 0 }} onClick={() => cue({ name: 'premios:off' })}>
        ⏹ TIRAR DO AR (campeão / prêmio)
      </button>
      <ChampionCard state={state} cue={cue} />
      <AwardButtons picks={picks} cue={cue} onConfig={() => setConfig(true)} />
      {config && <AwardConfig picks={picks} patch={patch} homeName={state.teams.home.name} onClose={() => setConfig(false)} />}
    </div>
  );
}

/* ───────────── CAMPEÃO ───────────── */

function ChampionCard({ state, cue }: { state: OverlayState; cue: CueFn }) {
  const { armed, click } = useArm<Side>();
  return (
    <section className="card" style={{ minWidth: 0 }}>
      <h2>🏆 Campeão da Copa</h2>
      <p className="hint" style={{ marginTop: 0 }}>Tela cheia com o escudo do time, o troféu e papel picado (13 s). Toque duas vezes no time campeão.</p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {(['home', 'away'] as Side[]).map((side) => (
          <button key={side} className={armed === side ? 'bad big' : 'primary big'} style={{ flex: '1 1 140px', minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}
            onClick={() => click(side, () => cue({ name: 'champion', team: side }))}>
            {state.teams[side].logoUrl && <img src={full(state.teams[side].logoUrl)} alt="" style={{ width: 34, height: 34, objectFit: 'contain' }} />}
            {armed === side ? `CONFIRMAR: ${state.teams[side].name}` : `${state.teams[side].name} CAMPEÃO`}
          </button>
        ))}
      </div>
    </section>
  );
}

/* ───────────── BOTÕES DOS PRÊMIOS (tela principal) ───────────── */

function AwardButtons({ picks, cue, onConfig }: { picks: Partial<Record<AwardKind, AwardPick | null>>; cue: CueFn; onConfig: () => void }) {
  const { armed, click } = useArm<AwardKind>();
  const fire = (k: AwardKind, p: AwardPick) =>
    cue({ name: 'award', kind: k, person: p.person, photo: p.photo || undefined, number: p.number, teamName: p.teamName, teamLogo: p.teamLogo || undefined, detail: p.detail || undefined });
  const falta = KINDS.filter((x) => !picks[x.k]).length;

  return (
    <section className="card" style={{ position: 'relative', minWidth: 0 }}>
      <h2>🥇 Prêmios da Copa</h2>
      <button className="ghost" onClick={onConfig} title="escolher quem ganhou cada prêmio" style={{ position: 'absolute', top: 10, right: 10, fontSize: 24, padding: '4px 12px' }}>⚙</button>
      <p className="hint" style={{ margin: '6px 0 10px' }}>
        {falta ? `Toque na ⚙ pra escolher quem ganhou (${falta} sem escolher).` : 'Toque duas vezes no prêmio pra pôr no ar (11 s).'}
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(140px, 100%), 1fr))', gap: 10, minWidth: 0 }}>
        {KINDS.map((x) => {
          const p = picks[x.k];
          const on = armed === x.k;
          return (
            <button key={x.k} disabled={!p} onClick={() => p && click(x.k, () => fire(x.k, p))}
              style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '10px 8px 12px', borderRadius: 16, minHeight: 210, minWidth: 0,
                background: on ? 'linear-gradient(180deg,#ef4444,#b91c1c)' : 'linear-gradient(180deg,#1b2620,#0d1411)',
                border: `2px solid ${on ? '#fff' : p ? GOLD : 'var(--stroke)'}`, color: '#fff', opacity: p ? 1 : 0.55,
              }}>
              <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: 1, color: on ? '#fff' : GOLD }}>{x.ico} {x.label.toUpperCase()}</span>
              <span style={{ width: 96, height: 96, borderRadius: '50%', overflow: 'hidden', background: '#0a0f0c', border: `3px solid ${on ? '#fff' : GOLD}`, display: 'grid', placeItems: 'center', fontSize: 30, position: 'relative' }}>
                {p?.photo ? <img src={face(p.photo)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={(e) => { const i = e.currentTarget; if (!i.dataset.f) { i.dataset.f = '1'; i.src = full(p.photo); } }} />
                  : p ? <b>{p.number ?? '?'}</b> : <span style={{ opacity: 0.6 }}>?</span>}
              </span>
              <span style={{ fontWeight: 800, fontSize: 16, lineHeight: 1.1, textAlign: 'center' }}>{on ? 'TOQUE DE NOVO' : p ? p.person : 'não escolhido'}</span>
              {p && (
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, opacity: 0.85 }}>
                  {p.teamLogo && <img src={full(p.teamLogo)} alt="" style={{ width: 18, height: 18, objectFit: 'contain' }} />}
                  {on ? 'pra pôr no ar' : p.teamName}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/* ───────────── ⚙ CONFIGURAR QUEM GANHOU ───────────── */

function AwardConfig({ picks, patch, homeName, onClose }: {
  picks: Partial<Record<AwardKind, AwardPick | null>>; patch: PatchFn; homeName: string; onClose: () => void;
}) {
  const [teams, setTeams] = useState<RTeam[]>([]);
  const [msg, setMsg] = useState('carregando os times…');
  const [kind, setKind] = useState<AwardKind>('mvp');
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [detail, setDetail] = useState('');

  useEffect(() => {
    fetch(`${httpBase()}/api/rosters`).then((r) => r.json()).then((d) => {
      const list: RTeam[] = (d.teams ?? []).slice().sort((a: RTeam, b: RTeam) => a.name.localeCompare(b.name, 'pt-BR'));
      setTeams(list);
      setMsg(list.length ? '' : 'nenhum time no elenco');
    }).catch(() => setMsg('sem conexão com o servidor'));
  }, []);

  // trocou de prêmio: abre no time de quem já foi escolhido (ou no time da casa)
  const cur = picks[kind] ?? null;
  useEffect(() => {
    if (!teams.length) return;
    const bySlug = cur?.teamSlug && teams.find((t) => t.slug === cur.teamSlug);
    const byName = teams.find((t) => t.name.toUpperCase() === (cur?.teamName || homeName).toUpperCase());
    setSlug((bySlug || byName || teams[0]).slug);
    setName(cur?.person ?? '');
    setDetail(cur?.detail ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, teams.length]);

  const team = teams.find((t) => t.slug === slug);
  const coachMode = kind === 'tecnico';
  const people = useMemo(() => {
    if (!team) return [];
    if (coachMode) return team.coaches.map((c) => ({ key: c.photo || c.name, name: (c.short || c.name).toUpperCase(), photo: c.photo, number: undefined as number | undefined, pos: 'TÉC' }));
    const ps = team.players.slice().sort((a, b) =>
      kind === 'goleiro' ? Number(b.position === 'GK') - Number(a.position === 'GK') || a.number - b.number : a.number - b.number);
    return ps.map((p) => ({ key: `${p.number}|${p.name}`, name: (p.apelido || p.short || p.name).toUpperCase(), photo: p.photo, number: p.number as number | undefined, pos: POS[p.position] ?? '' }));
  }, [team, coachMode, kind]);

  const save = (pick: AwardPick | null) => {
    patch({ premios: { [kind]: pick } } as StatePatch);
  };
  const choose = (p: (typeof people)[number]) => {
    if (!team) return;
    setName(p.name);
    save({ person: p.name, photo: p.photo || undefined, number: coachMode ? undefined : p.number, teamName: team.name, teamSlug: team.slug, teamLogo: team.logo || undefined, detail: detail.trim() || undefined });
  };
  // nome/linha extra editados à mão: salva por cima do escolhido
  const saveText = () => {
    if (!cur) return;
    save({ ...cur, person: name.trim().toUpperCase() || cur.person, detail: detail.trim() || undefined });
  };
  const info = KINDS.find((x) => x.k === kind)!;

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'var(--bg, #0b0f0d)', overflowY: 'auto', padding: '12px 12px 40px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <h2 style={{ margin: 0, flex: 1 }}>⚙ Quem ganhou cada prêmio</h2>
        <button className="good big" onClick={onClose}>✔ Pronto</button>
      </div>

      {/* qual prêmio */}
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 6 }}>
        {KINDS.map((x) => (
          <button key={x.k} className={kind === x.k ? 'primary' : 'ghost'} onClick={() => setKind(x.k)} style={{ whiteSpace: 'nowrap' }}>
            {x.ico} {x.label}{picks[x.k] ? ' ✔' : ''}
          </button>
        ))}
      </div>

      {msg ? <p className="hint">{msg}</p> : (
        <>
          {/* escolhido agora */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--panel-2)', borderRadius: 14, padding: 10, margin: '8px 0 12px', border: `2px solid ${cur ? GOLD : 'var(--stroke)'}` }}>
            <span style={{ width: 64, height: 64, borderRadius: '50%', overflow: 'hidden', background: '#0a0f0c', display: 'grid', placeItems: 'center', flex: 'none' }}>
              {cur?.photo ? <img src={face(cur.photo)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ fontSize: 26 }}>{info.ico}</span>}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="hint" style={{ margin: 0 }}>{info.label}</div>
              <div style={{ fontWeight: 800, fontSize: 18 }}>{cur ? cur.person : 'ninguém escolhido — toque na foto abaixo'}</div>
              {cur && <div className="hint" style={{ margin: 0 }}>{cur.teamName}{cur.detail ? ` · ${cur.detail}` : ''}</div>}
            </div>
            {cur && <button className="ghost" onClick={() => { save(null); setName(''); setDetail(''); }} title="tirar">✕</button>}
          </div>

          {/* time: escudos de todos os times do campeonato */}
          <div className="hint" style={{ margin: '0 0 4px' }}>time</div>
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 8 }}>
            {teams.map((t) => (
              <button key={t.slug} onClick={() => setSlug(t.slug)} title={t.name}
                style={{ flex: 'none', width: 78, padding: '6px 4px', borderRadius: 12, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                  border: `2px solid ${slug === t.slug ? GOLD : 'var(--stroke)'}`, background: slug === t.slug ? '#2a2410' : 'var(--panel-2)' }}>
                {t.logo ? <img src={full(t.logo)} alt="" style={{ width: 40, height: 40, objectFit: 'contain' }} /> : <span style={{ height: 40 }}>⚽</span>}
                <span style={{ fontSize: 10, fontWeight: 700, lineHeight: 1.1, textAlign: 'center' }}>{t.name}</span>
              </button>
            ))}
          </div>

          {/* jogadores com foto (igual à escalação) */}
          <div className="hint" style={{ margin: '4px 0 6px' }}>{coachMode ? 'técnico' : 'jogador'} — toque na foto de quem ganhou</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))', gap: 8 }}>
            {people.map((p) => {
              const sel = !!cur && cur.teamSlug === slug && cur.person === p.name && (coachMode || cur.number === p.number);
              return (
                <button key={p.key} onClick={() => choose(p)}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: '8px 4px', borderRadius: 12,
                    border: `2px solid ${sel ? GOLD : 'var(--stroke)'}`, background: sel ? '#2a2410' : 'var(--panel-2)' }}>
                  <span style={{ width: 64, height: 64, borderRadius: '50%', overflow: 'hidden', background: '#0a0f0c', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 22 }}>
                    {p.photo ? <img src={face(p.photo)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={(e) => { const i = e.currentTarget; if (!i.dataset.f) { i.dataset.f = '1'; i.src = full(p.photo); } }} /> : (p.number ?? '?')}
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 800, lineHeight: 1.1, textAlign: 'center' }}>{p.number != null ? `${p.number} · ` : ''}{p.name}</span>
                  {p.pos && <span style={{ fontSize: 10, opacity: 0.7 }}>{p.pos}</span>}
                </button>
              );
            })}
          </div>

          {/* ajustes de texto */}
          {cur && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
              <label className="hint" style={{ margin: 0, flex: '1 1 200px' }}>nome na tela
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} onBlur={saveText} style={{ width: '100%' }} />
              </label>
              <label className="hint" style={{ margin: 0, flex: '2 1 240px' }}>linha extra (opcional)
                <input type="text" value={detail} placeholder={info.detail} onChange={(e) => setDetail(e.target.value)} onBlur={saveText} style={{ width: '100%' }} />
              </label>
            </div>
          )}
        </>
      )}
    </div>
  );
}
