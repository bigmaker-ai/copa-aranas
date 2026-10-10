import { useCallback, useEffect, useRef, useState } from 'react';
import { PatroTimeSelect } from './QuickTimes.js';
import { httpBase } from './serverAddr.js';

/**
 * TELA DE PATROCÍNIO — o jogo encolhe pra dentro da arte do patrocinador e volta sozinho.
 * O operador escolhe a pasta das artes; o sistema acha a janela de cada arte e encaixa o jogo.
 * Na prévia dá pra ajustar o tamanho/posição do jogo arte por arte.
 */

interface Rect { x: number; y: number; w: number; h: number }
interface ArtV { i: number; file: string; on: boolean; auto: boolean; found: boolean; game: Rect; aliases: string }
interface Data {
  ok: boolean;
  mode: 'auto' | 'cena';
  oldScene: string;
  obs: { connected: boolean; program: string; caScene: boolean; caParts: boolean; others: string[] };
  onAirNow: boolean;
  auto: { mode: 'off' | 'suggest' | 'auto'; gap: number; periods: boolean };
  pause: { reason: string; heard: string; sec: number } | null;
  suggest: boolean;
  mentionCfg: { mode: 'off' | 'suggest' | 'auto'; seconds: number };
  mention: { art: number; name: string; heard: string } | null;
  brands: string[];
  folder: string;
  seconds: number;
  slideSeconds: number;
  animMs: number;
  work: { busy: boolean; done: number; total: number; error: string };
  active: boolean;
  hold: boolean;
  curArt: number;
  leftSec: number | null;
  canvas: { w: number; h: number };
  arts: ArtV[];
}

async function post(path: string, body?: unknown) {
  try {
    const r = await fetch(`${httpBase()}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    return (await r.json()) as { ok: boolean; error?: string; folder?: string };
  } catch {
    return { ok: false, error: 'sem conexão com o servidor' };
  }
}

const nice = (f: string) => f.replace(/\.(png|jpe?g|webp)$/i, '').replace(/^Moldura\s*-\s*/i, '');
const pct = (v: number) => `${(v * 100).toFixed(3)}%`;

export function PatrocinioCard() {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [folder, setFolder] = useState<string | null>(null);
  const [edit, setEdit] = useState<Rect | null>(null); // ajuste em andamento (antes de salvar)
  const saveT = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const r = (await (await fetch(`${httpBase()}/api/patrocinio`)).json()) as Data;
      if (r.ok) setD(r);
    } catch {
      /* servidor fora */
    }
  }, []);
  useEffect(() => {
    load();
    const i = setInterval(load, 1000);
    return () => clearInterval(i);
  }, [load]);

  if (!d) return null;
  const art = d.arts[Math.min(sel, d.arts.length - 1)];
  const rect = edit ?? art?.game;
  const k = (d.canvas.w / d.canvas.h) * (9 / 16);
  const act = async (p: string, body?: unknown) => {
    setBusy(true);
    setMsg('');
    const r = await post(p, body);
    setBusy(false);
    if (!r.ok && r.error) setMsg(r.error);
    load();
  };

  // ajuste do jogo na arte selecionada: salva sozinho meio segundo depois de mexer
  const change = (patch: Partial<Rect>) => {
    if (!art || !rect) return;
    const n = { ...rect, ...patch };
    n.h = n.w * k;
    setEdit(n);
    if (saveT.current) clearTimeout(saveT.current);
    saveT.current = setTimeout(async () => {
      await post(`/api/patrocinio/art/${art.i}`, { fix: { x: n.x, y: n.y, w: n.w } });
      await load();
      setEdit(null);
    }, 400);
  };
  const go = (n: number) => {
    setEdit(null);
    setSel((n + d.arts.length) % d.arts.length);
  };

  const onCount = d.arts.filter((a) => a.on).length;
  const live = d.active || d.onAirNow;
  const canTest = d.mode === 'cena' ? !!d.oldScene : onCount > 0 && !d.work.busy;

  return (
    <section className="card patro">
      <h2>🏷️ Tela de patrocínio</h2>

      {live ? (
        <button className="primary big patro-on" disabled={busy} onClick={() => act('/api/patrocinio/off')}>
          ⤺ VOLTAR AO JOGO {d.leftSec != null ? `(volta sozinho em ${d.leftSec}s)` : ''}
        </button>
      ) : (
        <button className="primary big" disabled={busy || !canTest} onClick={() => act('/api/patrocinio/on')}>
          🏷️ PATROCÍNIO NO AR
        </button>
      )}
      <p className="hint">
        {d.work.busy
          ? `preparando as artes… ${d.work.done}/${d.work.total}`
          : onCount
            ? `O jogo encolhe pra dentro da arte, fica ${d.seconds}s e volta sozinho. ${onCount} arte(s) no rodízio — cada clique mostra a próxima.`
            : 'Nenhuma arte ainda: abra "ajustar" e escolha a pasta das artes.'}
      </p>
      {d.mode === 'auto' && onCount > 0 && <div className="row"><PatroTimeSelect value={d.seconds} onSaved={load} /></div>}
      {/* o que já existe no OBS */}
      <div className={`patro-obs ${d.obs.connected && (d.mode === 'cena' ? d.obs.others.includes(d.oldScene) : d.obs.caScene && d.obs.caParts) ? 'ok' : ''}`}>
        {!d.obs.connected
          ? '⚠ OBS desconectado'
          : d.mode === 'cena'
            ? d.obs.others.includes(d.oldScene) ? `✅ usando a sua cena “${d.oldScene}”` : `❌ a cena “${d.oldScene || '?'}” não existe mais no OBS`
            : d.obs.caScene && d.obs.caParts
              ? '✅ a tela “[CA] Patrocínio” já existe no OBS'
              : d.obs.caScene ? '⚠ a cena “[CA] Patrocínio” existe, mas faltam partes — clique em MONTAR' : '➕ a tela ainda não existe no OBS — é criada no 1º uso (ou clique em MONTAR)'}
        {d.mode === 'auto' && d.obs.connected && !(d.obs.caScene && d.obs.caParts) && (
          <button className="ghost" disabled={busy} onClick={() => act('/api/patrocinio/setup')}>MONTAR NO OBS</button>
        )}
      </div>
      {d.obs.others.length > 0 && (
        <div className="patro-old">
          <span className="hint" style={{ margin: 0 }}>
            Achei {d.obs.others.length > 1 ? 'cenas de patrocínio feitas' : 'uma cena de patrocínio feita'} antes no OBS:
          </span>
          <select value={d.mode === 'cena' ? d.oldScene : ''} onChange={(e) => act('/api/patrocinio/mode', e.target.value ? { mode: 'cena', scene: e.target.value } : { mode: 'auto' })}>
            <option value="">usar a animação do sistema ([CA] Patrocínio)</option>
            {d.obs.others.map((s) => <option key={s} value={s}>usar a minha cena “{s}”</option>)}
          </select>
        </div>
      )}

      <button className={`ghost patro-test ${live ? 'on' : ''}`} disabled={busy || (!live && !canTest)} onClick={() => act('/api/patrocinio/test')}>
        {live ? '🧪 TIRAR DO AR (teste)' : '🧪 TESTAR: PÔR NO AR (fica até tirar)'}
      </button>
      {d.work.error && <div className="prep-msg">{d.work.error}</div>}
      {msg && <div className="prep-msg">{msg}</div>}

      {/* nas paradas do jogo (narrador + intervalo/fim/antes do jogo) */}
      <div className="patro-auto">
        <span className="field">🎙 nas paradas do jogo</span>
        <select value={d.auto.mode} onChange={(e) => act('/api/patrocinio/auto', { mode: e.target.value })}>
          <option value="off">desligado (só pelo botão)</option>
          <option value="suggest">avisar no painel pra eu confirmar</option>
          <option value="auto">automático (entra e sai sozinho)</option>
        </select>
        {d.auto.mode !== 'off' && (
          <>
            <div className="row patro-opts">
              <label>
                espera entre uma entrada e outra{' '}
                <input type="number" min={5} max={600} defaultValue={d.auto.gap} onBlur={(e) => act('/api/patrocinio/auto', { gap: e.target.value })} /> s
              </label>
              <label className="check">
                <input type="checkbox" checked={d.auto.periods} onChange={(e) => act('/api/patrocinio/auto', { periods: e.target.checked })} />
                também no intervalo, fim e antes do jogo
              </label>
            </div>
            <p className="hint" style={{ margin: 0 }}>
              {d.pause ? (
                <>
                  ⏸ <b>parada agora: {d.pause.reason}</b> (há {d.pause.sec}s){d.pause.heard ? ` — “${d.pause.heard.slice(0, 50)}”` : ''}{' '}
                  <button className="ghost" onClick={() => act('/api/patrocinio/resume')}>▶ o jogo voltou</button>
                </>
              ) : (
                'Jogo rolando — esperando uma parada (atendimento, jogo parado, intervalo…).'
              )}
            </p>
          </>
        )}
      </div>

      {/* o narrador falou a marca → a arte dela */}
      <div className="patro-auto">
        <span className="field">🗣 quando o narrador falar a marca</span>
        <select value={d.mentionCfg.mode} onChange={(e) => act('/api/patrocinio/mention', { mode: e.target.value })}>
          <option value="off">desligado</option>
          <option value="suggest">avisar no painel pra eu confirmar</option>
          <option value="auto">automático (entra a arte da marca)</option>
        </select>
        {d.mentionCfg.mode !== 'off' && (
          <div className="row patro-opts">
            <label>
              fica no ar <input type="number" min={5} max={120} defaultValue={d.mentionCfg.seconds} onBlur={(e) => act('/api/patrocinio/mention', { seconds: e.target.value })} /> s
            </label>
            <MentionTest />
          </div>
        )}
        <p className="hint" style={{ margin: 0 }}>
          Ex.: “…os temperos Vosale, sabor que faz parte de Capelinha…” → entra a arte da Vosale. O nome da marca vem do nome do arquivo da arte;
          se o narrador falar de outro jeito, preencha “também chamado de” na arte (em ⚙ ajustar).
        </p>
      </div>

      <button className="ghost" onClick={() => setOpen((o) => !o)}>{open ? '▲ fechar ajustes' : '⚙ ajustar artes, tempo e tamanho da tela'}</button>

      {open && (
        <div className="patro-cfg">
          <span className="field">pasta das artes</span>
          <div className="row">
            <input type="text" value={folder ?? d.folder} onChange={(e) => setFolder(e.target.value)} placeholder="ex: D:\Patrocinadores\artes" style={{ flex: 1 }} />
            <button className="ghost" disabled={d.work.busy} onClick={async () => { const r = await post('/api/patrocinio/pick'); if (r.ok && r.folder) { setFolder(r.folder); act('/api/patrocinio/folder', { folder: r.folder }); } }}>
              📁 ESCOLHER…
            </button>
            {folder != null && folder !== d.folder && (
              <button className="primary" disabled={d.work.busy} onClick={() => act('/api/patrocinio/folder', { folder })}>USAR ESSA</button>
            )}
          </div>
          <p className="hint">
            Artes com a janela do jogo em <b>verde</b> (ou já transparente). O sistema acha a janela de cada arte sozinho.
            Trocou as artes? Escolha a pasta de novo.
          </p>

          <div className="row patro-opts">
            <label>tempo no ar <input type="number" min={3} max={600} defaultValue={d.seconds} onBlur={(e) => act('/api/patrocinio/opts', { seconds: e.target.value })} /> s</label>
            <label>troca de arte a cada <input type="number" min={3} max={600} defaultValue={d.slideSeconds} onBlur={(e) => act('/api/patrocinio/opts', { slideSeconds: e.target.value })} /> s</label>
            <label>
              animação{' '}
              <select value={d.animMs} onChange={(e) => act('/api/patrocinio/opts', { animMs: Number(e.target.value) })}>
                <option value={500}>rápida</option>
                <option value={800}>normal</option>
                <option value={1200}>lenta</option>
              </select>
            </label>
          </div>

          {art && rect && (
            <>
              <div className="row" style={{ alignItems: 'center' }}>
                <button className="ghost" onClick={() => go(sel - 1)}>‹</button>
                <b style={{ flex: 3, textAlign: 'center' }}>
                  {sel + 1}/{d.arts.length} · {nice(art.file)}
                  {!art.found && ' ⚠ janela não achada'}
                </b>
                <button className="ghost" onClick={() => go(sel + 1)}>›</button>
              </div>
              {/* prévia: o "jogo" por baixo, a arte (janela transparente) por cima — igual ao OBS */}
              <div className="patro-prev">
                <div className="patro-game" style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) }}>JOGO</div>
                <img src={`${httpBase()}/api/patrocinio/art/${art.i}`} alt="" />
              </div>
              <div className="patro-sliders">
                <label>tamanho <input type="range" min={0.3} max={1.05} step={0.002} value={rect.w} onChange={(e) => { const w = Number(e.target.value); change({ w, x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - w * k) / 2 }); }} /></label>
                <label>← → <input type="range" min={-0.1} max={0.9} step={0.001} value={rect.x} onChange={(e) => change({ x: Number(e.target.value) })} /></label>
                <label>↑ ↓ <input type="range" min={-0.1} max={0.9} step={0.001} value={rect.y} onChange={(e) => change({ y: Number(e.target.value) })} /></label>
              </div>
              <div className="row" style={{ alignItems: 'center' }}>
                <span className="hint" style={{ margin: 0, whiteSpace: 'nowrap' }}>também chamado de</span>
                <input key={`al-${art.i}`} type="text" defaultValue={art.aliases} placeholder="ex: vossale, vo sale"
                  onBlur={(e) => e.target.value !== art.aliases && act(`/api/patrocinio/art/${art.i}`, { aliases: e.target.value })} style={{ flex: 1 }} />
              </div>
              <div className="row">
                <label className="check">
                  <input type="checkbox" checked={art.on} onChange={(e) => act(`/api/patrocinio/art/${art.i}`, { on: e.target.checked })} /> entra no rodízio
                </label>
                <button className="ghost" disabled={art.auto} onClick={() => { setEdit(null); act(`/api/patrocinio/art/${art.i}`, { fix: null }); }}>↺ automático</button>
                <button className="ghost" disabled={busy} onClick={() => act('/api/patrocinio/on', { hold: true, art: art.i })}>👁 VER ESTA NO OBS</button>
              </div>
              <p className="hint">Mexa nos controles com a arte no ar (👁) e o OBS acompanha na hora. Fica salvo pra essa arte.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** aviso no topo do painel: o jogo parou — pôr o patrocínio? (modo "avisar pra eu confirmar") */
export function PatroAlert() {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => {
    const tick = async () => {
      try {
        const r = (await (await fetch(`${httpBase()}/api/patrocinio`)).json()) as Data;
        if (r.ok) setD(r);
      } catch {
        /* servidor fora */
      }
    };
    tick();
    const i = setInterval(tick, 1500);
    return () => clearInterval(i);
  }, []);
  if (d?.mention) {
    return (
      <div className="cel-alert patro-alert">
        <span>
          🗣 O narrador falou da <b>{d.mention.name}</b> — pôr a arte dela?
          <i style={{ opacity: 0.8 }}> “{d.mention.heard.slice(0, 50)}”</i>
        </span>
        <button onClick={() => post('/api/patrocinio/mention/go').then(() => setD(null))}>PÔR NO AR</button>
        <button className="no" onClick={() => post('/api/patrocinio/mention/dismiss').then(() => setD(null))}>agora não</button>
      </div>
    );
  }
  if (!d?.suggest || !d.pause) return null;
  return (
    <div className="cel-alert patro-alert">
      <span>
        🏷️ <b>Parada: {d.pause.reason}</b> — pôr a tela de patrocínio?
        {d.pause.heard && <i style={{ opacity: 0.8 }}> “{d.pause.heard.slice(0, 50)}”</i>}
      </span>
      <button onClick={() => post('/api/patrocinio/on').then(() => setD(null))}>PÔR NO AR</button>
      <button className="no" onClick={() => post('/api/patrocinio/dismiss').then(() => setD(null))}>agora não</button>
    </div>
  );
}

/** testar sem microfone: digita uma frase e vê qual marca o sistema reconhece */
function MentionTest() {
  const [t, setT] = useState('');
  const [r, setR] = useState('');
  return (
    <label style={{ flex: '1 1 260px' }}>
      testar frase{' '}
      <input type="text" value={t} placeholder="ex: conheça os temperos Vossale" style={{ flex: 1, minWidth: 160 }}
        onChange={(e) => setT(e.target.value)}
        onKeyDown={async (e) => {
          if (e.key !== 'Enter') return;
          const x = await post('/api/patrocinio/mention/test', { text: t }) as { ok: boolean; name?: string | null };
          setR(x.name ? `→ ${x.name}` : '→ nenhuma marca');
        }} />
      <b style={{ whiteSpace: 'nowrap' }}>{r}</b>
    </label>
  );
}
