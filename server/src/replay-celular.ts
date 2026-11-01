import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';

/**
 * REPLAY PELO CELULAR (aba "Replay" do app da equipe — pros comentaristas)
 *  1. viu o lance, conta até 5 e aperta ⏺ REPLAY → salva o replay (câmera limpa, os últimos N s)
 *  2. depois de X s (configurável no painel; 0 = não põe sozinho) o replay vai pro ar com as barras
 *     na entrada e na saída — dá tempo do comentarista cancelar ou mandar na hora
 *  3. se na hora já tiver replay no ar (ou a tela no ar não for o jogo), não corta: fica "pulado"
 */

const CFG_FILE = path.resolve(process.cwd(), 'replay-celular.json');
/** dividida = o replay entra do lado do jogo (tela dividida) em vez de tela cheia */
interface Cfg { airSec: number; dividida?: boolean }
type State = 'aguardando' | 'no ar' | 'cancelado' | 'pulado' | 'salvo' | 'erro';
interface Rep { id: string; by: string; path: string; savedAt: number; airAt: number | null; state: State; note: string; clean: boolean; airedAt?: number; /** o arquivo fica pronto em segundo plano (o celular não espera) */ pronto?: Promise<void> }

export function registerReplayCelular(
  app: Express,
  deps: {
    /** salva o replay que termina agora (take + melhores momentos) */
    record: (by: string) => Promise<{ ok: boolean; path?: string; error?: string; clean?: boolean }>;
    /** põe esse replay no ar (vinheta na entrada e na saída) */
    air: (file: string) => Promise<{ ok: boolean; error?: string }>;
    /** o replay do lado do jogo (tela dividida) */
    airDividida?: (file: string) => Promise<{ ok: boolean; error?: string }>;
    /** motivo pra NÃO cortar agora (replay já no ar, intervalo…) ou null */
    canAir: () => Promise<string | null>;
    tailSec: () => number;
  },
) {
  let cfg: Cfg = { airSec: 20 };
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) }; } catch { /* padrão */ }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));

  let pending: Rep | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const history: Rep[] = [];
  let saving = false;
  let seq = 0;

  const done = (r: Rep, state: State, note = '') => {
    r.state = state;
    r.note = note;
    if (pending === r) pending = null;
    history.unshift(r);
    history.splice(12);
  };
  /** tela cheia (com vinheta) ou do lado do jogo, conforme a caixinha */
  const airDe = (file: string) => (cfg.dividida && deps.airDividida ? deps.airDividida(file) : deps.air(file));
  async function go(r: Rep) {
    if (timer) { clearTimeout(timer); timer = null; }
    // a contagem acabou antes do arquivo ficar pronto: espera o arquivo (e desiste se não salvou)
    try { await r.pronto; } catch (e) { return done(r, 'erro', String((e as Error)?.message ?? e)); }
    if (r.state !== 'aguardando' || pending !== r) return; // cancelaram enquanto salvava
    const why = await deps.canAir().catch(() => null);
    if (why) return done(r, 'pulado', why);
    const a = await airDe(r.path).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
    if (a.ok) { r.airedAt = Date.now(); done(r, 'no ar', `${r.by ? r.by + ' · ' : ''}foi pro ar`); }
    else done(r, 'erro', a.error ?? 'não foi pro ar');
  }

  /* RESPONDE NA HORA: o celular fica livre na mesma hora (a contagem já começa) e o arquivo do replay é
     salvo em segundo plano — antes o botão ficava "GRAVANDO…" vários segundos travando o app */
  app.post('/api/replay/phone', (req, res) => {
    if (saving) return res.json({ ok: false, error: 'já estou salvando um replay — um instante' });
    saving = true;
    const by = String(req.body?.by ?? '').slice(0, 30);
    // um replay novo substitui o que estava esperando
    if (pending) { if (timer) clearTimeout(timer); timer = null; done(pending, 'cancelado', 'trocado por um replay mais novo'); }
    const rep: Rep = { id: `r${Date.now().toString(36)}${++seq}`, by, path: '', savedAt: Date.now(), airAt: cfg.airSec > 0 ? Date.now() + cfg.airSec * 1000 : null, state: cfg.airSec > 0 ? 'aguardando' : 'salvo', note: 'salvando…', clean: true };
    rep.pronto = deps.record(by).then((r) => {
      if (!r.ok || !r.path) throw new Error(r.error ?? 'não consegui salvar o replay');
      rep.path = r.path;
      rep.clean = !!r.clean;
      if (rep.note === 'salvando…') rep.note = r.clean ? 'câmera limpa' : 'COM PLACAR — a câmera limpa não estava gravando';
    }).finally(() => { saving = false; });
    rep.pronto.catch((e) => {
      // falhou antes de ir pro ar: sai da espera com o erro
      if (rep.state === 'aguardando' || rep.state === 'salvo') { if (pending === rep && timer) { clearTimeout(timer); timer = null; } if (pending === rep) done(rep, 'erro', String(e?.message ?? e)); else { rep.state = 'erro'; rep.note = String(e?.message ?? e); } }
      console.log('[replay-celular] não salvou:', e?.message ?? e);
    });
    if (rep.airAt) {
      pending = rep;
      timer = setTimeout(() => { timer = null; void go(rep); }, cfg.airSec * 1000);
    } else void rep.pronto.then(() => done(rep, 'salvo', 'o diretor põe no ar pelo painel'), () => {});
    console.log(`[replay-celular] ${by || '?'} pediu um replay${rep.airAt ? ` — no ar em ${cfg.airSec} s` : ''}`);
    res.json({ ok: true, id: rep.id, airSec: rep.airAt ? cfg.airSec : 0, clean: true });
  });
  app.post('/api/replay/phone/now', async (_req, res) => {
    if (!pending) return res.json({ ok: false, error: 'nenhum replay esperando' });
    const r = pending;
    await go(r);
    res.json({ ok: r.state === 'no ar', state: r.state, error: r.state === 'no ar' ? undefined : r.note });
  });
  /** um replay ANTIGO da lista (cancelado, pulado, já passou…) vai pro ar agora — pra quando não deu tempo na hora */
  app.post('/api/replay/phone/air/:id', async (req, res) => {
    const r = history.find((x) => x.id === req.params.id);
    if (!r) return res.json({ ok: false, error: 'esse replay não está mais na lista' });
    if (!fs.existsSync(r.path)) return res.json({ ok: false, error: 'o arquivo desse replay não existe mais' });
    const why = await deps.canAir().catch(() => null);
    if (why) return res.json({ ok: false, error: why });
    const a = await airDe(r.path).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
    if (a.ok) { r.airedAt = Date.now(); r.state = 'no ar'; r.note = 'foi pro ar depois (da lista)'; }
    res.json(a);
  });
  app.post('/api/replay/phone/cancel', (_req, res) => {
    if (!pending) return res.json({ ok: true });
    if (timer) { clearTimeout(timer); timer = null; }
    done(pending, 'cancelado', 'não foi pro ar');
    res.json({ ok: true });
  });
  app.post('/api/replay/phone/cfg', (req, res) => {
    const s = Number(req.body?.airSec);
    if (Number.isFinite(s) && s >= 0 && s <= 120) cfg.airSec = Math.round(s);
    if (typeof req.body?.dividida === 'boolean') cfg.dividida = req.body.dividida;
    save();
    res.json({ ok: true, airSec: cfg.airSec, dividida: !!cfg.dividida });
  });
  /* MINIATURA de cada replay da lista: um quadro perto do FIM (onde está o lance), pequenininha */
  const THUMBS = path.resolve(process.cwd(), 'cache', 'replay-thumbs');
  app.get('/api/replay/phone/thumb/:id', async (req, res) => {
    const r = history.find((x) => x.id === req.params.id);
    if (!r || !fs.existsSync(r.path)) return res.status(404).end();
    const out = path.join(THUMBS, `${r.id}.jpg`);
    if (!fs.existsSync(out)) {
      fs.mkdirSync(THUMBS, { recursive: true });
      await new Promise((ok) => {
        const p = spawn('ffmpeg', ['-v', 'error', '-y', '-sseof', '-4', '-i', r.path, '-frames:v', '1', '-vf', 'scale=192:-2', '-q:v', '5', out], { windowsHide: true, stdio: 'ignore' });
        p.on('exit', ok); p.on('error', ok);
      });
    }
    if (!fs.existsSync(out)) return res.status(404).end();
    res.setHeader('cache-control', 'max-age=86400');
    res.sendFile(out);
  });
  app.get('/api/replay/phone', (_req, res) => {
    const view = (r: Rep) => ({
      id: r.id, by: r.by, state: r.state, note: r.note, savedAt: r.savedAt, clean: r.clean, thumb: `/api/replay/phone/thumb/${r.id}`,
      // em ms (o celular anima a contagem certinho entre uma consulta e outra)
      inMs: r.airAt && r.state === 'aguardando' ? Math.max(0, r.airAt - Date.now()) : null,
      inSec: r.airAt && r.state === 'aguardando' ? Math.max(0, Math.ceil((r.airAt - Date.now()) / 1000)) : null,
      airedAgoMs: r.airedAt ? Date.now() - r.airedAt : null,
    });
    res.json({ ok: true, airSec: cfg.airSec, dividida: !!cfg.dividida, tailSec: deps.tailSec(), saving, pending: pending ? view(pending) : null, history: history.slice(0, 10).map(view) });
  });
}
