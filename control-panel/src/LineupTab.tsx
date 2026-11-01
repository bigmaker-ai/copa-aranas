import { useEffect, useMemo, useRef, useState } from 'react';
import type { OverlayState, Side } from '@aranas/shared';
import { httpBase } from './serverAddr.js';
import { cachedUrls, prefetch } from './photoCache.js';
import { compartilharOuBaixar, gerarImagemEscalacao } from './lineupImage.js';

const FORMATIONS = ['4-3-3', '4-2-3-1', '4-4-2', '4-1-4-1', '3-5-2', '3-4-3', '5-3-2', '4-2-2-2'];
const BENCH_MAX = 12;

/* ─── persistência local (funciona offline / app fechado) ─── */
const DRAFT_KEY = 'aranas.lineupDraft.v2'; // por lado: `${DRAFT_KEY}.${side}`
const SIDE_KEY = 'aranas.lineupSide';
const ROSTER_KEY = 'aranas.rosters.v1';

function loadJson<T>(k: string): T | null {
  try {
    const s = localStorage.getItem(k);
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
}
function saveJson(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* quota / modo privado */
  }
}

interface Draft {
  teamSlug: string;
  formation: string;
  starters: (number | null)[];
  reserves: number[];
  coach: string;
  autoBench?: boolean;
  /** payload que ainda não foi confirmado pelo servidor (offline / falha de rede) */
  pending?: { body: unknown; show: boolean } | null;
}

interface RPlayer {
  number: number;
  name: string;
  short: string;
  position: string;
  photo: string;
  apelido?: string;
  sobrenome?: string;
  /** identidade do cadastro (a chave pra corrigir no servidor; o iFut repete número) */
  orig?: string;
  /** acrescentado no app (não veio do iFut) */
  novo?: boolean;
}
/** o que o formulário de jogador manda pro servidor */
export interface JogadorForm { orig: string | null; name: string; number: string; apelido: string; position: string; remover?: boolean }
/** minúsculo e sem acento ("João" acha com "joao") */
const semAcento = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
interface RTeam {
  slug: string;
  name: string;
  city: string;
  logo: string;
  players: RPlayer[];
  coaches: { name: string; short: string; photo: string }[];
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** role do slot (GK/DEF/MEI/ATA) -> position do elenco (GK/DF/MF/FW) */
const ROLE_POS: Record<string, string> = { GK: 'GK', DEF: 'DF', MEI: 'MF', ATA: 'FW' };
/** o lateral (LT, vem do site dos times) joga na linha de defesa */
const casaPos = (pos: string, quer: string) => pos === quer || (quer === 'DF' && pos === 'LT');
const ROLE_LABEL: Record<string, string> = {
  GK: 'goleiro',
  DEF: 'defensor',
  MEI: 'meio-campo',
  ATA: 'atacante',
};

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

/* ─────────── modal de escolha de jogador ─────────── */

function PlayerPicker({
  players,
  photoSrc,
  role,
  usedNumbers,
  currentNum,
  onPick,
  onClose,
  onSalvar,
  onFoto,
  photoFull,
}: {
  /** a foto ORIGINAL (grande) — pra ver o jogador em tamanho maior */
  photoFull?: (path: string) => string;
  /** corrigir/acrescentar/tirar jogador (salvo pros próximos jogos); devolve o erro ou null */
  onSalvar?: (j: JogadorForm) => Promise<string | null>;
  /** foto nova do jogador (já reduzida, JPEG em dataURL); devolve o erro ou null */
  onFoto?: (orig: string, dataUrl: string) => Promise<string | null>;
  players: RPlayer[];
  photoSrc: (path: string) => string;
  role: string | null; // role do slot, ou null = banco
  usedNumbers: Set<number>;
  currentNum: number | null;
  onPick: (num: number) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const wantPos = role ? ROLE_POS[role] : null;
  // formulário de jogador aberto (corrigir ou acrescentar)
  const [edit, setEdit] = useState<JogadorForm | null>(null);
  const [editErr, setEditErr] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [tirarArm, setTirarArm] = useState(false);
  // foto em tamanho grande (toque na foto)
  const [zoom, setZoom] = useState<RPlayer | null>(null);
  const atual = currentNum != null ? players.find((p) => p.number === currentNum) : undefined;
  const posicoes = useMemo(() => [...new Set(players.map((p) => p.position).filter(Boolean))].sort(), [players]);
  // jogador novo: a foto fica aqui até salvar (ele ainda não existe no elenco)
  const [fotoNova, setFotoNova] = useState('');
  const [msgFoto, setMsgFoto] = useState('');
  /** foto da câmera/galeria: reduz no celular (lado maior 1200 px); jogador já salvo = manda na hora */
  const usaFoto = (f: File) => new Promise<void>((pronto) => {
    const img = new Image();
    img.onerror = () => { URL.revokeObjectURL(img.src); setEditErr('não consegui abrir essa foto'); pronto(); };
    img.onload = async () => {
      const k = Math.min(1, 1200 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      const dataUrl = c.toDataURL('image/jpeg', 0.88);
      setFotoNova(dataUrl);
      if (edit?.orig != null && onFoto) {
        setSalvando(true);
        const err = await onFoto(edit.orig, dataUrl);
        setSalvando(false);
        setEditErr(err ?? '');
      }
      pronto();
    };
    img.src = URL.createObjectURL(f);
  });
  const abre = (p: RPlayer | null) => {
    setEditErr('');
    setTirarArm(false);
    setFotoNova('');
    setMsgFoto('');
    setEdit(p ? { orig: p.orig ?? String(p.number), name: p.name, number: String(p.number), apelido: p.apelido ?? '', position: p.position } : { orig: null, name: q.trim(), number: '', apelido: '', position: wantPos ?? '' });
  };
  const salva = async (remover = false) => {
    if (!edit || !onSalvar) return;
    setSalvando(true);
    const err = await onSalvar({ ...edit, remover });
    // jogador novo com foto: agora que ele existe no elenco, a foto vai junto
    if (!err && edit.orig == null && fotoNova && onFoto) {
      const e2 = await onFoto(`novo:${Number(edit.number)}`, fotoNova);
      if (e2) setMsgFoto(`jogador salvo, mas a foto não foi: ${e2}`);
    }
    setSalvando(false);
    if (err) setEditErr(err); else setEdit(null);
  };

  const list = useMemo(() => {
    const term = semAcento(q.trim());
    // cada palavra digitada precisa aparecer no nome completo, no apelido ou no sobrenome; ou o número exato
    const words = term.split(/\s+/).filter(Boolean);
    return players
      .filter((p) => !term || String(p.number) === term || words.every((w) => semAcento(`${p.name} ${p.apelido ?? ''} ${p.sobrenome ?? p.short ?? ''}`).includes(w)))
      .slice()
      .sort((a, b) => {
        // 1. jogadores da posição pedida primeiro
        if (wantPos) {
          const am = casaPos(a.position, wantPos) ? 0 : 1;
          const bm = casaPos(b.position, wantPos) ? 0 : 1;
          if (am !== bm) return am - bm;
        }
        // 2. livres antes dos já escalados
        const au = usedNumbers.has(a.number) && a.number !== currentNum ? 1 : 0;
        const bu = usedNumbers.has(b.number) && b.number !== currentNum ? 1 : 0;
        if (au !== bu) return au - bu;
        // 3. por número
        return a.number - b.number;
      });
  }, [players, q, wantPos, usedNumbers, currentNum]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <strong>{role ? `Escolher ${ROLE_LABEL[role]}` : 'Adicionar ao banco'}</strong>
          {onSalvar && !edit && <button className="pl-novo" onClick={() => abre(null)}>+ novo jogador</button>}
          <button onClick={onClose}>✕</button>
        </div>
        {zoom && (
          <div className="pl-zoom" onClick={() => setZoom(null)}>
            <img src={photoFull ? photoFull(zoom.photo) : photoSrc(zoom.photo)} alt="" onError={(e) => { const i = e.currentTarget; if (!i.dataset.f) { i.dataset.f = '1'; i.src = photoSrc(zoom.photo); } }} />
            <b>{zoom.number} · {zoom.apelido || zoom.name}</b>
            {zoom.apelido && <span>{zoom.name}</span>}
            <small>{zoom.position} · toque na tela pra fechar</small>
            {onSalvar && <button className="pl-zoom-edit" onClick={(e) => { e.stopPropagation(); const p = zoom; setZoom(null); abre(p); }}>✏️ editar nome, número e foto</button>}
          </div>
        )}
        {/* o jogador que já está nesta posição: foto maior + lápis */}
        {!edit && atual && (
          <div className="pl-atual">
            <span className="pl-atual-foto" onClick={() => { if (atual.photo) setZoom(atual); }}>
              {atual.photo ? <img src={photoSrc(atual.photo)} alt="" /> : atual.number}
            </span>
            <span className="pl-atual-nome"><small className="muted">nesta posição</small><b>{atual.number} · {atual.apelido || atual.name}</b></span>
            {onSalvar && <button className="pl-atual-edit" title="editar nome, número e foto" onClick={() => abre(atual)}>✏️</button>}
          </div>
        )}
        {msgFoto && <div className="pl-form-err" style={{ margin: '0 12px 8px' }}>{msgFoto}</div>}
        {edit && (
          <div className="pl-form">
            <div className="pl-form-tit">{edit.orig == null ? 'Novo jogador (fica salvo no elenco)' : 'Corrigir jogador (vale pros próximos jogos)'}</div>
            {(() => {
              const p = edit.orig != null ? players.find((x) => x.orig === edit.orig) : undefined;
              const src = fotoNova || (p?.photo ? photoSrc(p.photo) : '');
              return (
                <div className="pl-form-row" style={{ alignItems: 'center' }}>
                  {/* tocar na imagem = abre a CÂMERA do celular */}
                  <label className="pl-foto-toque" title="tirar uma foto">
                    {src ? <img src={src} alt="" /> : <span>📷</span>}
                    <small>tirar foto</small>
                    <input type="file" accept="image/*" capture="environment" hidden onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) void usaFoto(f); }} />
                  </label>
                  <label className="pl-foto-btn">🖼 galeria<input type="file" accept="image/*" hidden onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) void usaFoto(f); }} /></label>
                  {p?.photo && <button type="button" onClick={() => setZoom(p)}>ver grande</button>}
                </div>
              );
            })()}
            <div className="pl-form-row">
              <label style={{ flex: '0 0 78px' }}>Nº<input inputMode="numeric" value={edit.number} onChange={(e) => setEdit({ ...edit, number: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></label>
              <label style={{ flex: 1 }}>Nome completo<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoCapitalize="characters" /></label>
            </div>
            <div className="pl-form-row">
              <label style={{ flex: 1 }}>Apelido <small className="muted">(o que aparece na tela)</small><input value={edit.apelido} onChange={(e) => setEdit({ ...edit, apelido: e.target.value })} /></label>
              <label style={{ flex: '0 0 120px' }}>Posição<select value={edit.position} onChange={(e) => setEdit({ ...edit, position: e.target.value })}>
                <option value="">—</option>
                {[...new Set([...posicoes, 'LT', edit.position].filter(Boolean))].map((p) => <option key={p} value={p}>{p}</option>)}
              </select></label>
            </div>
            {editErr && <div className="pl-form-err">{editErr}</div>}
            <div className="pl-form-row">
              <button className="primary" disabled={salvando} onClick={() => salva(false)}>{salvando ? 'salvando…' : 'Salvar'}</button>
              <button onClick={() => setEdit(null)}>Cancelar</button>
              {edit.orig != null && <button className="danger" onClick={() => (tirarArm ? salva(true) : setTirarArm(true))}>{tirarArm ? 'tirar mesmo?' : 'tirar do elenco'}</button>}
            </div>
          </div>
        )}
        <input
          className="sheet-search"
          placeholder="buscar: nome, apelido ou número (sem acento tudo bem)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
        />
        <div className="sheet-list">
          {list.map((p) => {
            const used = usedNumbers.has(p.number) && p.number !== currentNum;
            const match = !!wantPos && casaPos(p.position, wantPos);
            return (
              <button
                key={p.orig ?? p.number}
                className={`sheet-item${used ? ' used' : ''}`}
                onClick={(e) => {
                  // foto = ver grande · lápis = editar · o resto da linha = escolher o jogador
                  const alvo = e.target as HTMLElement;
                  if (alvo.closest('.si-edit')) return abre(p);
                  if (alvo.closest('.si-pic') && p.photo) return setZoom(p);
                  onPick(p.number);
                }}
              >
                <span className="si-num">{p.number}</span>
                <span className="si-pic" title="ver a foto grande">
                  {p.photo ? <img src={photoSrc(p.photo)} alt="" loading="lazy" /> : null}
                </span>
                <span className="si-name">
                  {p.apelido ? <><b>{p.apelido}</b> <small className="muted">({p.name})</small></> : p.name}
                  {p.novo && <small className="muted"> · novo</small>}
                </span>
                {onSalvar && <span className="si-edit" role="button" title="corrigir nome, número, apelido, posição ou foto">✏️</span>}
                <span className={`si-tag${match ? ' ok' : ''}`}>{used ? 'escalado' : p.position}</span>
              </button>
            );
          })}
          {list.length === 0 && (
            <div className="muted" style={{ padding: 24, textAlign: 'center' }}>
              {players.length ? 'nada encontrado' : 'esse time não tem elenco cadastrado'}
              {onSalvar && <div style={{ marginTop: 12 }}><button className="pl-novo" onClick={() => abre(null)}>+ acrescentar {q.trim() ? `"${q.trim()}"` : 'jogador'}</button></div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─────────── aba Escalação ─────────── */

const initialSide: Side = loadJson<Side>(SIDE_KEY) === 'away' ? 'away' : 'home';

export function LineupTab({ state, connected }: { state: OverlayState; connected: boolean }) {
  const HTTP = httpBase();
  const draft0 = useRef(loadJson<Draft>(`${DRAFT_KEY}.${initialSide}`)).current;
  const [rosters, setRosters] = useState<RTeam[]>(() => loadJson<RTeam[]>(ROSTER_KEY) ?? []);
  const [side, setSideRaw] = useState<Side>(initialSide);
  const [teamSlug, setTeamSlug] = useState(draft0?.teamSlug ?? 'aranas');
  const [formation, setFormation] = useState(draft0?.formation ?? '4-2-3-1');
  const [starters, setStarters] = useState<(number | null)[]>(
    draft0?.starters ?? Array(11).fill(null),
  );
  const [reserves, setReserves] = useState<number[]>(draft0?.reserves ?? []);
  const [coach, setCoach] = useState(draft0?.coach ?? '');
  const [autoBench, setAutoBench] = useState(draft0?.autoBench ?? true);
  const [pending, setPending] = useState<Draft['pending']>(draft0?.pending ?? null);
  const [picker, setPicker] = useState<{ slot: number | null } | null>(null);
  const [msg, setMsg] = useState('');
  const [gerandoImg, setGerandoImg] = useState(false);
  const [busy, setBusy] = useState(false);

  const draftNow = (): Draft => ({ teamSlug, formation, starters, reserves, coach, autoBench, pending });

  // salva o rascunho local do lado atual a cada mudança
  useEffect(() => {
    saveJson(`${DRAFT_KEY}.${side}`, draftNow());
  }, [side, teamSlug, formation, starters, reserves, coach, autoBench, pending]); // eslint-disable-line

  function switchSide(s: Side) {
    if (s === side) return;
    saveJson(`${DRAFT_KEY}.${side}`, draftNow());
    saveJson(SIDE_KEY, s);
    loadSide(s);
    setMsg('');
    setSideRaw(s);
  }
  /** abre o rascunho do lado — se ele for de OUTRO time (jogo de outro dia), começa do time de hoje */
  function loadSide(s: Side) {
    const today = state.teams?.[s]?.slug;
    let d = loadJson<Draft>(`${DRAFT_KEY}.${s}`);
    if (today && d?.teamSlug && d.teamSlug !== today) d = null;
    setTeamSlug(d?.teamSlug ?? today ?? (s === 'away' ? 'aston-villa' : 'aranas'));
    setFormation(d?.formation ?? '4-2-3-1');
    setStarters(d?.starters ?? Array(11).fill(null));
    setReserves(d?.reserves ?? []);
    setCoach(d?.coach ?? '');
    setAutoBench(d?.autoBench ?? true);
    setPending(d?.pending ?? null);
  }
  // o jogo de hoje chegou/mudou: o lado aberto mostra o time certo (casa = time da casa do placar)
  const todayKey = `${state.teams?.home?.slug ?? ''}|${state.teams?.away?.slug ?? ''}`;
  useEffect(() => {
    const today = state.teams?.[side]?.slug;
    if (today && teamSlug !== today) loadSide(side);
    // eslint-disable-next-line
  }, [todayKey]);

  useEffect(() => {
    fetch(`${HTTP}/api/rosters`)
      .then((r) => r.json())
      .then((d) => {
        const teams: RTeam[] = d.teams ?? [];
        if (!teams.length) return;
        setRosters(teams);
        saveJson(ROSTER_KEY, teams);
        if (!teams.find((t) => t.slug === teamSlug && t.players.length)) {
          const withRoster = teams.find((t) => t.players.length);
          if (withRoster && !draft0?.teamSlug) setTeamSlug(withRoster.slug);
        }
      })
      .catch(() => {
        if (!rosters.length) setMsg('sem conexão com o PC — usando o último elenco baixado');
      });
    // eslint-disable-next-line
  }, [connected]);

  const team = useMemo(() => rosters.find((t) => t.slug === teamSlug), [rosters, teamSlug]);
  /* quem segue na Copa (iFut): classificados em cima, eliminados embaixo e apagados */
  const [teamSheet, setTeamSheet] = useState(false);
  /** escudos que não carregaram (time sem arquivo de logo) → círculo com as iniciais */
  const [semLogo, setSemLogo] = useState<Set<string>>(() => new Set());
  const iniciais = (n: string) => n.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const escudo = (t: RTeam) => (t.logo && !semLogo.has(t.slug)
    ? <img src={psrc(t.logo)} alt="" loading="lazy" onError={() => setSemLogo((s) => new Set(s).add(t.slug))} />
    : <span className="tp-ph">{iniciais(t.name)}</span>);
  const [situacao, setSituacao] = useState<{ definido: boolean; classificados: { slug: string | null; name: string }[]; eliminados: { slug: string | null; name: string }[] }>({ definido: false, classificados: [], eliminados: [] });
  useEffect(() => {
    fetch(`${HTTP}/api/ifut/situacao`).then((r) => r.json()).then((d) => { if (d?.ok) setSituacao(d); }).catch(() => {});
    // eslint-disable-next-line
  }, [connected]);
  const semAc = (s: string) => semAcento(s).replace(/[^a-z0-9]/g, '');
  const situacaoDe = (t: RTeam): 'in' | 'out' | 'outro' => {
    const bate = (x: { slug: string | null; name: string }) => (x.slug && x.slug === t.slug) || semAc(x.name) === semAc(t.name);
    if (situacao.eliminados.some(bate)) return 'out';
    if (situacao.classificados.some(bate) || !situacao.definido) return 'in';
    return 'outro';
  };
  const slots = useMemo(() => slotPositions(formation), [formation]);

  // fotos: usa o cache local (funciona offline); baixa o que falta quando online
  const [photoMap, setPhotoMap] = useState<Record<string, string>>({});
  const [dl, setDl] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => {
    if (!team) return;
    const paths = [
      ...team.players.map((p) => p.photo),
      ...team.coaches.map((c) => c.photo),
    ].filter(Boolean);
    let alive = true;
    cachedUrls(paths).then((m) => alive && setPhotoMap((prev) => ({ ...prev, ...m })));
    if (connected) {
      prefetch(paths, HTTP, (done, total) => alive && setDl(total ? { done, total } : null))
        .then(() => cachedUrls(paths))
        .then((m) => {
          if (!alive) return;
          setPhotoMap((prev) => ({ ...prev, ...m }));
          setDl(null);
        });
    }
    return () => {
      alive = false;
    };
  }, [team, connected]); // eslint-disable-line
  // miniatura com o rosto no centro (/rostos/…; o servidor cai na foto original se faltar)
  const psrc = (path: string) => photoMap[path] || (path ? `${HTTP}${path.replace(/^\/?(players|coaches)\//, '/rostos/$1/')}` : '');

  useEffect(() => {
    setStarters((prev) => {
      const next = Array(slots.length).fill(null) as (number | null)[];
      for (let i = 0; i < Math.min(prev.length, next.length); i++) next[i] = prev[i];
      return next;
    });
  }, [formation]); // eslint-disable-line

  const startersSet = new Set(starters.filter((n): n is number => n != null));
  // banco automático = todo mundo do elenco que não é titular
  const autoBenchNumbers = useMemo(
    () =>
      (team?.players ?? [])
        .filter((p) => !startersSet.has(p.number))
        .map((p) => p.number)
        .slice(0, BENCH_MAX),
    [team, starters], // eslint-disable-line
  );
  const benchNumbers = autoBench ? autoBenchNumbers : reserves;
  const usedNumbers = new Set<number>([...startersSet, ...benchNumbers]);
  const playerByNum = (num: number) => team?.players.find((p) => p.number === num);

  function pick(num: number) {
    if (!picker) return;
    if (picker.slot != null) {
      const slot = picker.slot;
      setStarters((s) => {
        const next = [...s];
        const at = next.indexOf(num);
        if (at >= 0) next[at] = null;
        next[slot] = num;
        return next;
      });
      setReserves((r) => r.filter((n) => n !== num));
      setPicker(null);
    } else {
      // banco — mantém aberto pra adicionar vários
      setReserves((r) => (r.includes(num) ? r : [...r, num]));
    }
  }

  function clearSlot(i: number) {
    setStarters((s) => s.map((v, j) => (j === i ? null : v)));
  }

  /** ⚡ PREENCHER AUTOMÁTICO: a escalação do ÚLTIMO JOGO registrado desse time (formação, titulares nas
   *  mesmas posições, reservas, técnico). Sem jogo registrado: chuta pelos cargos do elenco. */
  /** põe no formulário uma escalação já pronta; responde se deu (precisa de pelo menos 7 titulares do elenco) */
  function preencheCom(r: any, elenco: RTeam): boolean {
      const nums = new Set(elenco.players.map((p) => p.number));
      const tit: (number | null)[] = (r?.titulares ?? []).map((p: { number?: number }) => (p.number != null && nums.has(p.number) ? p.number : null));
      if (r?.ok && tit.filter((n) => n != null).length >= 7) {
        const f = r.formacao && FORMATIONS.includes(r.formacao) ? r.formacao : formation;
        const n = slotPositions(f).length;
        setFormation(f);
        setStarters(Array.from({ length: n }, (_, i) => tit[i] ?? null));
        setReserves((r.reservas ?? []).map((p: { number?: number }) => p.number).filter((x: number | undefined): x is number => x != null && nums.has(x) && !tit.includes(x)));
        if (r.tecnico) setCoach(r.tecnico);
        if (!r.doTreinador) setMsg(`⚡ preenchido com a escalação do último jogo (${new Date(r.data).toLocaleDateString('pt-BR')} contra ${r.adversario}) — confira quem mudou`);
        return true;
      }
      return false;
  }
  /** 🔄 o que chegou pelo site dos times aparece aqui: baixa o elenco de novo e carrega a escalação do treinador */
  async function atualizarDados() {
    setMsg('atualizando…');
    try {
      const d = await fetch(`${HTTP}/api/rosters`).then((x) => x.json());
      const teams: RTeam[] = d.teams ?? [];
      if (!teams.length) throw new Error('vazio');
      setRosters(teams);
      saveJson(ROSTER_KEY, teams);
      const t = teams.find((x) => x.slug === teamSlug);
      if (!t) return setMsg('✔ elencos atualizados');
      const r = await fetch(`${HTTP}/api/registro/ultima?slug=${encodeURIComponent(t.slug)}&nome=${encodeURIComponent(t.name)}`).then((x) => x.json()).catch(() => null);
      const veio = r?.doTreinador && preencheCom(r, t);
      setMsg(`✔ ${t.name}: ${t.players.length} jogadores atualizados${veio ? `, e a escalação que chegou (${new Date(r.data).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}) está aqui — confira` : '. Nenhuma escalação nova do treinador'}`);
    } catch {
      setMsg('sem conexão com o PC: não deu para atualizar');
    }
  }
  async function autoFill() {
    if (!team) return;
    try {
      const r = await fetch(`${HTTP}/api/registro/ultima?slug=${encodeURIComponent(team.slug)}&nome=${encodeURIComponent(team.name)}`).then((x) => x.json());
      if (preencheCom(r, team)) {
        if (r.doTreinador) setMsg(`⚡ preenchido com a escalação que o treinador mandou (${new Date(r.data).toLocaleDateString('pt-BR')}) — confira`);
        return;
      }
    } catch { /* sem registro: chuta pelos cargos */ }
    const byPos = (pos: string) =>
      team.players.filter((p) => casaPos(p.position, pos)).map((p) => p.number);
    const pool: Record<string, number[]> = {
      GK: byPos('GK'),
      DEF: byPos('DF'),
      MEI: byPos('MF'),
      ATA: byPos('FW'),
    };
    const seen = new Set<number>();
    const rest = team.players.map((p) => p.number);
    const take = (role: string) => {
      const arr = pool[role] ?? [];
      let n = arr.shift();
      while (n != null && seen.has(n)) n = arr.shift();
      if (n == null) {
        n = rest.find((x) => !seen.has(x));
      }
      if (n != null) seen.add(n);
      return n ?? null;
    };
    setStarters(slots.map((s) => take(s.role)));
    if (!coach && team.coaches[0]) setCoach(team.coaches[0].name);
  }

  /** faz o POST de fato; retorna true se o servidor confirmou */
  async function flush(body: unknown, show: boolean): Promise<boolean> {
    try {
      const r = await fetch(`${HTTP}/api/lineup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) return false;
      if (show) {
        await fetch(`${HTTP}/api/lineup/visible`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ visible: true }),
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function send(show: boolean) {
    if (!team) return;
    const filled = starters.filter((n): n is number => n != null);
    if (filled.length < 11) {
      setMsg(`faltam ${11 - filled.length} titulares`);
      return;
    }
    const body = {
      team: teamSlug,
      side,
      formation,
      coach: coach || undefined,
      starters: filled,
      reserves: benchNumbers,
    };
    setBusy(true);
    setMsg('');
    const ok = await flush(body, show);
    setBusy(false);
    if (ok) {
      setPending(null);
      setMsg(show ? 'escalação no ar ✓' : 'escalação enviada ✓');
    } else {
      setPending({ body, show });
      setMsg('sem conexão — guardado. Envia quando voltar o Wi-Fi.');
    }
  }

  // quando reconectar, reenvia o que ficou pendente
  useEffect(() => {
    if (!connected || !pending) return;
    let cancelled = false;
    flush(pending.body, pending.show).then((ok) => {
      if (!cancelled && ok) {
        setPending(null);
        setMsg('escalação pendente enviada ✓');
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line
  }, [connected, pending]);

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
  const totalSteps = 1 + (state.lineupBoard?.starters?.length ?? 0);
  const filledCount = starters.filter((n) => n != null).length;

  return (
    <div className="grid wide">
      <section className="card">
        <h2>Montar escalação</h2>

        <div className="side-toggle">
          <button className={side === 'home' ? 'active' : ''} onClick={() => switchSide('home')}>
            🏠 {state.teams.home.shortName || 'CASA'}
          </button>
          <button className={side === 'away' ? 'active' : ''} onClick={() => switchSide('away')}>
            ✈️ {state.teams.away.shortName || 'VISITANTE'}
          </button>
        </div>

        {!connected && (
          <div className="offline-note">
            📴 Sem conexão com o PC. Dá pra montar a escalação mesmo assim — ela é enviada sozinha
            quando você voltar pro Wi-Fi do PC.
          </div>
        )}
        {pending && (
          <div className="offline-note pending">
            ⏳ Há uma escalação guardada que ainda não chegou no servidor.
            <button className="ghost" onClick={() => send(pending.show)} disabled={!connected || busy}>
              enviar agora
            </button>
          </div>
        )}
        {dl && (
          <div className="offline-note pending">
            ⬇️ baixando fotos pra usar offline… {dl.done}/{dl.total}
          </div>
        )}

        <div className="row">
          <div style={{ flex: 1, minWidth: 160 }}>
            <label className="field">Time</label>
            <button className="team-pick" onClick={() => setTeamSheet(true)} disabled={!rosters.length}>
              {team ? escudo(team) : <span className="tp-ph" />}
              <span className="tp-name">{rosters.length ? team?.name ?? 'escolher time' : 'carregando…'}</span>
              {team && situacaoDe(team) === 'out' && <span className="tp-tag">eliminado</span>}
              <span className="tp-arrow">▾</span>
            </button>
          </div>
          <div style={{ width: 130 }}>
            <label className="field">Formação</label>
            <select value={formation} onChange={(e) => setFormation(e.target.value)}>
              {FORMATIONS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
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
          <button className="ghost" onClick={atualizarDados} title="traz o que chegou pelo site dos times">
            🔄 atualizar dados
          </button>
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
            limpar
          </button>
          <div style={{ flex: 1 }} />
          <span className="muted mono">{filledCount}/11</span>
          {onAir ? (
            <span className="badge-live">NO AR</span>
          ) : (
            <span className="pill">
              <span className="dot off" /> fora do ar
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
              ▶ colocar no ar
            </button>
          )}
          {msg && <span className="muted">{msg}</span>}
        </div>

        <div className="row">
          <button className="ghost" disabled={!team || !filledCount || gerandoImg} onClick={async () => {
            if (!team) return;
            setGerandoImg(true);
            try {
              const porNum = (n: number | null) => (n == null ? null : team.players.find((p) => p.number === n) ?? null);
              const jog = (p: RPlayer) => ({ number: p.number, nome: p.apelido || p.short || p.name, photo: p.photo ? psrc(p.photo) : undefined });
              const outro = state.teams[side === 'home' ? 'away' : 'home'];
              const hoje = new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
              const blob = await gerarImagemEscalacao({
                time: team.name,
                logo: team.logo ? `${HTTP}${team.logo.startsWith('/') ? '' : '/'}${team.logo}` : undefined,
                cor: state.teams[side]?.color,
                formacao: formation,
                slots,
                titulares: starters.map((n) => { const p = porNum(n); return p ? jog(p) : null; }),
                reservas: reserves.map(porNum).filter((p): p is RPlayer => !!p).map(jog),
                tecnico: coach,
                sub: `x ${(outro?.name || '').toUpperCase()} · ${hoje}`,
                copaLogo: `${HTTP}/competition/copa-aranas.png`,
              });
              const r = await compartilharOuBaixar(blob, `Escalação ${team.name} ${hoje.replace('/', '-')}.png`);
              setMsg(r === 'baixado' ? '✔ imagem baixada' : '✔ imagem pronta pra mandar');
            } catch (e) {
              setMsg(`não deu: ${(e as Error).message}`);
            } finally {
              setGerandoImg(false);
            }
          }}>
            {gerandoImg ? 'gerando…' : '📲 imagem pro WhatsApp'}
          </button>
        </div>

        <div className="row" style={{ marginTop: 4 }}>
          <span className="muted" style={{ flex: 1 }}>
            passo do slide: <b className="mono">{curStep}/{totalSteps}</b>
          </span>
          <button onClick={() => stepOp('prev')} disabled={curStep <= 0}>
            ◀ voltar
          </button>
          <button className="primary" onClick={() => stepOp('next')} disabled={curStep >= totalSteps}>
            próximo ▶
          </button>
          <button onClick={() => stepOp('end')}>revelar tudo</button>
        </div>
      </section>

      <section className="card">
        <h2>Titulares — toque num lugar</h2>
        <div className="pitch">
          {slots.map((s, i) => {
            const num = starters[i];
            const p = num != null ? playerByNum(num) : undefined;
            return (
              <div
                key={i}
                className={`pslot slot ${num != null ? 'filled' : ''}`}
                style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%` }}
                onClick={() => setPicker({ slot: i })}
              >
                <div className="pslot-chip">
                  {p?.photo ? <img src={psrc(p.photo)} alt="" /> : (num ?? s.role)}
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
                  >
                    remover
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ marginTop: 14 }}>
          <div className="row" style={{ alignItems: 'center' }}>
            <label className="field" style={{ margin: 0, flex: 1 }}>
              Reservas ({benchNumbers.length})
            </label>
            <label className="chk">
              <input
                type="checkbox"
                checked={autoBench}
                onChange={(e) => {
                  if (!e.target.checked) setReserves(autoBenchNumbers);
                  setAutoBench(e.target.checked);
                }}
              />
              banco = resto do elenco
            </label>
            {!autoBench && (
              <button
                className="ghost"
                onClick={() => setPicker({ slot: null })}
                disabled={!team?.players.length}
              >
                ＋ jogador
              </button>
            )}
          </div>
          <div className="chips">
            {benchNumbers.map((num) => {
              const p = playerByNum(num);
              return (
                <span key={num} className="chip">
                  {num} {p?.short ?? ''}
                  {!autoBench && (
                    <span className="x" onClick={() => setReserves((r) => r.filter((n) => n !== num))}>
                      ✕
                    </span>
                  )}
                </span>
              );
            })}
            {benchNumbers.length === 0 && <span className="muted">nenhum</span>}
          </div>
        </div>
      </section>

      <RefereeCard state={state} http={HTTP} />

      {teamSheet && (
        <div className="sheet-backdrop" onClick={() => setTeamSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <strong>Escolher o time</strong>
              <button onClick={() => setTeamSheet(false)}>✕</button>
            </div>
            <div className="sheet-list team-list">
              {([
                ['in', situacao.definido ? 'CLASSIFICADOS' : 'TIMES DA COPA'],
                ['out', 'ELIMINADOS'],
                ['outro', 'OUTROS TIMES'],
              ] as const).map(([k, titulo]) => {
                const lista = rosters.filter((t) => situacaoDe(t) === k).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
                if (!lista.length) return null;
                return (
                  <div key={k}>
                    <div className={`team-sec${k === 'out' ? ' out' : ''}`}>{titulo} <small>{lista.length}</small></div>
                    <div className="team-grid">
                      {lista.map((t) => (
                        <button
                          key={t.slug}
                          className={`team-card${k === 'out' ? ' out' : ''}${t.slug === teamSlug ? ' sel' : ''}`}
                          onClick={() => { setTeamSlug(t.slug); setTeamSheet(false); }}
                        >
                          {escudo(t)}
                          <span className="tc-name">{t.name}</span>
                          <span className="tc-sub">{k === 'out' ? 'eliminado' : t.players.length ? `${t.players.length} jogadores` : 'sem elenco'}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {picker && (
        <PlayerPicker
          players={team?.players ?? []}
          photoSrc={psrc}
          role={picker.slot != null ? slots[picker.slot]?.role ?? null : null}
          usedNumbers={usedNumbers}
          currentNum={picker.slot != null ? starters[picker.slot] : null}
          onPick={pick}
          onClose={() => setPicker(null)}
          photoFull={(p) => `${HTTP}${p.startsWith('/') ? '' : '/'}${p}`}
          onFoto={async (orig, dataUrl) => {
            if (!team) return 'escolha o time primeiro';
            const d = await fetch(`${HTTP}/api/elenco/foto`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: team.slug, orig, dataUrl }) })
              .then((r) => r.json()).catch(() => ({ ok: false, error: 'sem conexão com o PC' }));
            if (!d.ok) return d.error ?? 'não deu certo';
            if (d.teams?.length) { setRosters(d.teams); saveJson(ROSTER_KEY, d.teams); }
            return null;
          }}
          onSalvar={async (j) => {
            if (!team) return 'escolha o time primeiro';
            const antes = j.orig != null ? team.players.find((p) => p.orig === j.orig)?.number : undefined;
            const d = await fetch(`${HTTP}/api/elenco/jogador`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: team.slug, ...j }) })
              .then((r) => r.json()).catch(() => ({ ok: false, error: 'sem conexão com o PC' }));
            if (!d.ok) return d.error ?? 'não deu certo';
            if (d.teams?.length) { setRosters(d.teams); saveJson(ROSTER_KEY, d.teams); }
            // mudou o número de quem já estava escalado: a escalação acompanha (ou sai, se tirou do elenco)
            const novo = j.remover ? null : Number(j.number);
            if (antes != null && antes !== novo) {
              setStarters((s) => s.map((n) => (n === antes ? novo : n)));
              setReserves((r) => (novo == null ? r.filter((n) => n !== antes) : r.map((n) => (n === antes ? novo : n))));
            }
            return null;
          }}
        />
      )}
    </div>
  );
}

/* ─────────── arbitragem ─────────── */

function RefereeCard({ state, http }: { state: OverlayState; http: string }) {
  const r = state.referee ?? { visible: false, main: '', assistant1: '', assistant2: '', fourth: '' };
  const [f, setF] = useState({
    main: r.main,
    assistant1: r.assistant1,
    assistant2: r.assistant2,
    fourth: r.fourth,
  });
  const [msg, setMsg] = useState('');

  const post = (path: string, body: unknown) =>
    fetch(`${http}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {});

  return (
    <section className="card">
      <h2>Arbitragem</h2>
      {(
        [
          ['main', 'Árbitro'],
          ['assistant1', 'Assistente 1'],
          ['assistant2', 'Assistente 2'],
          ['fourth', '4º árbitro'],
        ] as const
      ).map(([k, label]) => (
        <div className="row" key={k}>
          <label className="field" style={{ margin: 0, width: 110 }}>
            {label}
          </label>
          <input
            value={f[k]}
            onChange={(e) => setF({ ...f, [k]: e.target.value })}
            placeholder="nome"
          />
        </div>
      ))}
      <div className="row">
        <button
          className="primary"
          onClick={async () => {
            await post('/api/referee', f);
            setMsg('salvo ✓');
            setTimeout(() => setMsg(''), 1500);
          }}
        >
          salvar
        </button>
        {r.visible ? (
          <button className="bad" onClick={() => post('/api/referee/visible', { visible: false })}>
            tirar do ar
          </button>
        ) : (
          <button
            className="good"
            onClick={async () => {
              await post('/api/referee', f);
              await post('/api/referee/visible', { visible: true });
            }}
          >
            ▶ colocar no ar
          </button>
        )}
        {msg && <span className="muted">{msg}</span>}
      </div>
    </section>
  );
}
