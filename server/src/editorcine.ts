import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import { dados } from './dados.js';

/**
 * EDITOR DO CINEGRAFISTA (roda no PC da transmissão)
 *  - o celular do cinegrafista grava (com pausa) e, quando para, manda o vídeo pra cá pela rede local
 *    (em pedaços, continua de onde parou; nunca enquanto a câmera dele está no ar)
 *  - galeria por cinegrafista: só os vídeos que ELE gravou pelo app
 *  - edição automática: clipes escolhidos na ordem, trechos aleatórios de cada um, duração média
 *    por clipe (com variação) e os cortes encaixados na BATIDA da trilha; no fim, a animação da logo da Copa
 */

// tudo dentro da PASTA GERAL da Copa (dados.ts) — lido na hora (vale se trocar a pasta no painel)
const ROOT = () => dados('08 - Cinegrafistas');
const TRILHAS = () => path.join(ROOT(), '_trilhas');
const OUTRO = () => dados('06 - Vinhetas transmissão', 'Transição de logo copa aranãs.mp4');
const MUSIC_DIRS = () => [TRILHAS(), dados('07 - Músicas'), dados('06 - Vinhetas transmissão', '01 - Música da copa')];
const VIDEO = /\.(mp4|webm|mov|m4v)$/i;
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
const SCRIPT_BATIDAS = path.resolve(process.cwd(), '../scripts/batidas.py');

const safe = (s: string) => String(s ?? '').replace(/[^\p{L}\p{N} ._-]+/gu, '_').replace(/^\.+/, '').trim().slice(0, 80);

function run(cmd: string, args: string[], onErr?: (s: string) => void): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => {
      err = (err + b).slice(-4000);
      onErr?.(String(b));
    });
    p.on('close', (code) => resolve({ code: code ?? 1, out, err }));
    p.on('error', (e) => resolve({ code: 1, out, err: String(e) }));
  });
}

/** duração já medida (arquivo + tamanho + data): as listas são consultadas a cada 4 s por cada celular —
 *  sem isso era um ffprobe por vídeo em CADA consulta (dezenas de processos no PC do OBS) */
const durCache = new Map<string, { key: string; d: number }>();
async function duracao(file: string): Promise<number> {
  let key = '';
  try { const st = fs.statSync(file); key = `${st.size}|${st.mtimeMs}`; } catch { /* sumiu */ }
  const c = durCache.get(file);
  if (key && c && c.key === key) return c.d;
  const r = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  const d = parseFloat(r.out);
  const out = Number.isFinite(d) ? d : 0;
  if (key && out > 0) {
    if (durCache.size > 2000) durCache.clear();
    durCache.set(file, { key, d: out });
  }
  return out;
}

/** webm do celular às vezes vem sem duração no cabeçalho → remux rápido pra mp4 (sem recodificar) */
async function finalizar(file: string): Promise<string> {
  let f = file;
  if (/\.webm$/i.test(file) || !(await duracao(file))) {
    const mp4 = file.replace(/\.\w+$/, '') + '.mp4';
    const r = await run('ffmpeg', ['-y', '-v', 'error', '-i', file, '-c', 'copy', '-movflags', '+faststart', mp4]);
    if (r.code === 0 && (await duracao(mp4)) > 0) {
      fs.rmSync(file, { force: true });
      f = mp4;
    } else {
      // codec que não cabe em mp4 → recodifica
      const r2 = await run('ffmpeg', ['-y', '-v', 'error', '-i', file, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', mp4]);
      if (r2.code === 0) {
        fs.rmSync(file, { force: true });
        f = mp4;
      }
    }
  }
  await miniatura(f);
  return f;
}

const thumbOf = (file: string) => path.join(path.dirname(file), '.thumbs', path.basename(file) + '.jpg');
/** miniatura do vídeo que ainda está chegando (refaz a cada ~15 s) */
async function miniaturaParcial(file: string) {
  const t = thumbOf(file);
  try { if (Date.now() - fs.statSync(t).mtimeMs < 15_000) return; } catch { /* nova */ }
  fs.mkdirSync(path.dirname(t), { recursive: true });
  await run('ffmpeg', ['-y', '-v', 'error', '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '5', t]);
}
async function miniatura(file: string) {
  const t = thumbOf(file);
  if (fs.existsSync(t)) return;
  fs.mkdirSync(path.dirname(t), { recursive: true });
  const d = await duracao(file);
  await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(Math.min(1.5, d / 3)), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', t]);
}

interface Job { id: string; who: string; state: 'rodando' | 'pronto' | 'erro'; pct: number; msg: string; out?: string; outs?: Array<{ formato: 'h' | 'v'; url: string }>; startedAt: number }

export function registerEditorCine(app: Express, deps: {
  air?: (file: string, dur: number) => Promise<{ ok: boolean; error?: string }>;
  canAir?: () => Promise<string | null>;
  /** recorta [from, to] (hora real) da gravação que o OBS faz da câmera `camId` ("cel-<id>") */
  cut?: (camId: string, from: number, to: number, label: string) => Promise<string | null>;
  /** o OBS está gravando essa câmera agora? */
  gravandoCam?: (camId: string) => boolean;
  /** põe o take no ar COMO CÂMERA (tela cheia/dividida), sem replay */
  tocar?: (file: string, dur: number, modo: 'cheia' | 'dividida', loop?: boolean) => Promise<{ ok: boolean; error?: string; blocked?: boolean }>;
  /** tira o take (ou a sequência em loop) do ar */
  sair?: () => Promise<{ ok: boolean; error?: string }>;
  /** marcas dos patrocinadores (sugestões de tema) */
  marcas?: () => string[];
} = {}) {
  fs.mkdirSync(TRILHAS(), { recursive: true });
  const jobs = new Map<string, Job>();
  /* ── GRAVAR do celular = o PC recorta a gravação que o OBS já faz da câmera dele ──
     início/fim marcados pelo celular → o trecho vira um take (mp4) na pasta do cinegrafista */
  const gravando = new Map<string, { who: string; cam: string; start: number }>();
  const preparando = new Set<string>();
  const camIdOf = (cam: string) => `cel-${String(cam ?? '')}`.toLowerCase().replace(/[^a-z0-9-]/g, '');
  const carimbo = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
  app.post('/api/cine/gravar', async (req, res) => {
    const who = safe(String(req.body?.who ?? ''));
    const camId = camIdOf(req.body?.cam);
    if (!who || camId === 'cel-') return res.json({ ok: false, error: 'câmera sem nome — recarregue a página' });
    if (req.body?.acao === 'inicio') {
      if (!deps.cut || !deps.gravandoCam?.(camId)) return res.json({ ok: false, error: 'o PC ainda não está gravando a sua câmera (começa uns segundos depois que ela conecta) — tente de novo já já' });
      const start = Date.now();
      gravando.set(who, { who, cam: camId, start });
      console.log(`[cine] ⏺ ${who} gravando (${camId})`);
      return res.json({ ok: true, id: carimbo(start) });
    }
    const g = gravando.get(who);
    if (!g) return res.json({ ok: false, error: 'não estava gravando' });
    gravando.delete(who);
    preparando.add(who);
    try {
      const out = await deps.cut!(g.cam, g.start, Date.now(), 'take').catch(() => null);
      if (!out) return res.json({ ok: false, error: 'não consegui recortar o take da gravação do PC' });
      const dir = dirOf(who);
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, `take-${carimbo(g.start)}.mp4`);
      fs.copyFileSync(out, dest);
      // TEMA do take (ex.: o patrocinador): os takes do mesmo tema rodam em sequência
      const tema = String(req.body?.tema ?? '').trim().slice(0, 40);
      if (tema) setTema(who, path.basename(dest), tema);
      try { fs.rmSync(out, { force: true }); } catch { /* */ }
      await miniatura(dest);
      console.log('[cine] take salvo:', who, path.basename(dest));
      res.json({ ok: true, file: path.basename(dest) });
    } catch (e) {
      // sem isso o celular ficava esperando uma resposta que nunca vinha
      if (!res.headersSent) res.json({ ok: false, error: `não consegui salvar o take: ${String((e as Error)?.message ?? e)}` });
    } finally {
      preparando.delete(who);
    }
  });
  const dirOf = (who: string) => path.join(ROOT(), safe(who) || 'sem-nome');

  /* ── upload do celular: pedaços crus, continua do tamanho que já está no disco ── */
  app.get('/api/cine/upload', (req, res) => {
    const f = path.join(dirOf(String(req.query.who)), '.enviando', safe(String(req.query.name)));
    const done = fs.existsSync(path.join(dirOf(String(req.query.who)), safe(String(req.query.name)).replace(/\.\w+$/, '.mp4')));
    let size = 0;
    try { size = fs.statSync(f).size; } catch { /* nada ainda */ }
    res.json({ ok: true, size, done });
  });
  app.post('/api/cine/upload', express.raw({ type: '*/*', limit: '16mb' }), (req, res) => {
    const dir = path.join(dirOf(String(req.query.who)), '.enviando');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, safe(String(req.query.name)));
    let size = 0;
    try { size = fs.statSync(f).size; } catch { /* novo */ }
    const offset = Number(req.query.offset) || 0;
    if (offset !== size) return res.json({ ok: false, size }); // fora de ordem → o celular reenvia daqui
    fs.appendFileSync(f, req.body as Buffer);
    const total = Number(req.query.total) || 0;
    if (total) try { fs.writeFileSync(f + '.total', String(total)); } catch { /* */ }
    res.json({ ok: true, size: size + (req.body as Buffer).length });
  });
  app.post('/api/cine/upload/fim', async (req, res) => {
    const who = String(req.query.who);
    const name = safe(String(req.query.name));
    const tmp = path.join(dirOf(who), '.enviando', name);
    if (!fs.existsSync(tmp)) return res.json({ ok: false, error: 'arquivo não encontrado' });
    const dest = path.join(dirOf(who), name);
    fs.renameSync(tmp, dest);
    try { fs.rmSync(tmp + '.total', { force: true }); } catch { /* */ }
    const f = await finalizar(dest);
    console.log('[cine] vídeo recebido:', who, path.basename(f));
    res.json({ ok: true, file: path.basename(f) });
  });

  /* ── galeria ── */
  app.use('/cine-arquivos', (req, res, next) => express.static(ROOT(), { dotfiles: 'allow' })(req, res, next));
  /** take do OBS ("take-X.mp4") some quando a cópia do celular ("take-X-celular.mp4") já chegou */
  function soMelhor<T extends { file: string }>(list: T[]): T[] {
    const cel = new Set(list.map((t) => t.file.match(/^take-(.+)-celular\.mp4$/)?.[1]).filter(Boolean));
    return list.filter((t) => { const m = t.file.match(/^take-(.+)\.mp4$/); return !m || m[1].endsWith('-celular') || !cel.has(m[1]); });
  }
  app.get('/api/cine/pessoas', (_req, res) => {
    let pessoas: Array<{ who: string; videos: number }> = [];
    try {
      pessoas = fs.readdirSync(ROOT(), { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
        .map((d) => ({ who: d.name, videos: fs.readdirSync(path.join(ROOT(), d.name)).filter((f) => VIDEO.test(f)).length }))
        .filter((p) => p.videos > 0);
    } catch { /* vazio */ }
    res.json({ ok: true, pessoas });
  });
  app.get('/api/cine/clipes', async (req, res) => {
    const dir = dirOf(String(req.query.who));
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter((f) => VIDEO.test(f)); } catch { /* */ }
    const who = path.basename(dir);
    const clipes = await Promise.all(files.map(async (f) => {
      const full = path.join(dir, f);
      await miniatura(full);
      const st = fs.statSync(full);
      return { file: f, dur: await duracao(full), size: st.size, at: st.mtimeMs, url: `/cine-arquivos/${encodeURIComponent(who)}/${encodeURIComponent(f)}`, thumb: `/cine-arquivos/${encodeURIComponent(who)}/.thumbs/${encodeURIComponent(f)}.jpg` };
    }));
    clipes.sort((a, b) => a.at - b.at);
    clipes.splice(0, clipes.length, ...soMelhor(clipes));
    let edicoes: Array<{ file: string; url: string; at: number }> = [];
    try {
      edicoes = fs.readdirSync(path.join(dir, 'edições')).filter((f) => VIDEO.test(f))
        .map((f) => ({ file: f, url: `/cine-arquivos/${encodeURIComponent(who)}/${encodeURIComponent('edições')}/${encodeURIComponent(f)}`, at: fs.statSync(path.join(dir, 'edições', f)).mtimeMs }))
        .sort((a, b) => b.at - a.at);
    } catch { /* nenhuma ainda */ }
    res.json({ ok: true, clipes, edicoes });
  });

  /* ── trilhas ── */
  app.get('/api/cine/trilhas', (_req, res) => {
    const out: Array<{ id: string; name: string }> = [];
    const walk = (d: string, depth: number) => {
      let ents: fs.Dirent[] = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const full = path.join(d, e.name);
        if (e.isDirectory() && depth < 3) walk(full, depth + 1);
        else if (AUDIO.test(e.name)) out.push({ id: Buffer.from(full).toString('base64url'), name: e.name.replace(AUDIO, '') });
      }
    };
    MUSIC_DIRS().forEach((d) => walk(d, 0));
    res.json({ ok: true, trilhas: out });
  });
  app.post('/api/cine/trilhas', express.raw({ type: '*/*', limit: '60mb' }), (req, res) => {
    const name = safe(String(req.query.name)) || `trilha-${Date.now()}.mp3`;
    if (!AUDIO.test(name)) return res.json({ ok: false, error: 'mande um áudio (mp3, wav, m4a…)' });
    const f = path.join(TRILHAS(), name);
    fs.writeFileSync(f, req.body as Buffer);
    res.json({ ok: true, id: Buffer.from(f).toString('base64url') });
  });
  const trilhaPath = (id: string) => {
    const f = path.resolve(Buffer.from(String(id), 'base64url').toString());
    return MUSIC_DIRS().some((d) => f.toLowerCase().startsWith(path.resolve(d).toLowerCase() + path.sep)) && fs.existsSync(f) ? f : null;
  };

  /* ── render ── */
  app.post('/api/cine/editar', express.json(), (req, res) => {
    const b = req.body ?? {};
    const who = String(b.who ?? '');
    const dir = dirOf(who);
    const clipes: string[] = (Array.isArray(b.clipes) ? b.clipes : []).map((f: string) => path.join(dir, safe(f))).filter((f: string) => fs.existsSync(f));
    if (!clipes.length) return res.json({ ok: false, error: 'escolha pelo menos um clipe' });
    const trilha = b.trilha ? trilhaPath(b.trilha) : null;
    const job: Job = { id: Date.now().toString(36), who, state: 'rodando', pct: 0, msg: 'começando…', startedAt: Date.now() };
    jobs.set(job.id, job);
    editar(job, dir, clipes, {
      media: Math.min(10, Math.max(0.4, Number(b.media) || 2)),
      variacao: Math.min(0.9, Math.max(0, (Number(b.variacao) || 0) / 100)),
      duracao: Math.max(0, Number(b.duracao) || 0),
      // 'ambos' (padrão): horizontal E vertical com os MESMOS cortes e a mesma trilha
      formatos: b.formato === 'h' ? ['h'] : b.formato === 'v' ? ['v'] : ['h', 'v'],
      batida: b.batida !== false,
      trilha,
    }).catch((e) => {
      job.state = 'erro';
      job.msg = String(e?.message ?? e);
    });
    res.json({ ok: true, job: job.id });
  });
  app.get('/api/cine/job/:id', (req, res) => {
    const j = jobs.get(req.params.id);
    res.json(j ? { ok: true, ...j } : { ok: false, error: 'não achei' });
  });
  /* ── TAKES pro AR (aquecimento, vestiário, detalhes…): os vídeos mais novos de todos os cinegrafistas ── */
  app.get('/api/cine/takes', async (_req, res) => {
    const out: Array<{ who: string; file: string; dur: number; at: number; thumb: string }> = [];
    let pessoas: string[] = [];
    try { pessoas = fs.readdirSync(ROOT(), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.')).map((d) => d.name); } catch { /* */ }
    for (const who of pessoas) {
      let fs2: string[] = [];
      try { fs2 = fs.readdirSync(path.join(ROOT(), who)).filter((f) => VIDEO.test(f)); } catch { /* */ }
      for (const f of fs2) {
        const full = path.join(ROOT(), who, f);
        out.push({ who, file: f, dur: 0, at: fs.statSync(full).mtimeMs, thumb: `/cine-arquivos/${encodeURIComponent(who)}/.thumbs/${encodeURIComponent(f)}.jpg` });
      }
    }
    out.sort((a, b) => b.at - a.at);
    const top = soMelhor(out).slice(0, 20);
    // vídeos ainda CHEGANDO do celular (envio em pedaços)
    const chegando: Array<{ who: string; file: string; pct: number; parado: boolean; thumb: string; mb: number }> = [];
    for (const who of pessoas) {
      const dir = path.join(ROOT(), who, '.enviando');
      let fs3: string[] = [];
      try { fs3 = fs.readdirSync(dir).filter((f) => VIDEO.test(f)); } catch { /* */ }
      for (const f of fs3) {
        const st = fs.statSync(path.join(dir, f));
        let total = 0;
        try { total = Number(fs.readFileSync(path.join(dir, f + '.total'), 'utf8')) || 0; } catch { /* */ }
        await miniaturaParcial(path.join(dir, f));
        chegando.push({ who, file: f, pct: total ? Math.min(99, Math.round((st.size / total) * 100)) : 0, parado: Date.now() - st.mtimeMs > 60_000,
          thumb: `/cine-arquivos/${encodeURIComponent(who)}/.enviando/.thumbs/${encodeURIComponent(f)}.jpg?t=${Math.floor(st.mtimeMs / 15000)}`, mb: Math.round(st.size / 1e6) });
      }
    }
    await Promise.all(top.map(async (t) => { const full = path.join(ROOT(), t.who, t.file); await miniatura(full); t.dur = await duracao(full); }));
    const grav = [...gravando.values()].map((g) => ({ who: g.who, secs: (Date.now() - g.start) / 1000 }));
    res.json({ ok: true, takes: top, chegando, gravando: grav, preparando: [...preparando] });
  });
  app.post('/api/cine/takes/ar', async (req, res) => {
    if (!deps.air) return res.json({ ok: false, error: 'indisponível' });
    const pasta = dirOf(String(req.body?.who ?? ''));
    let full = path.join(pasta, safe(String(req.body?.file ?? '')));
    if (req.body?.aoVivo) {
      // ainda gravando: os ÚLTIMOS 25 s da gravação do PC
      const g = gravando.get(safe(String(req.body?.who ?? '')));
      if (!g || !deps.cut) return res.json({ ok: false, error: 'não está gravando agora' });
      const now = Date.now();
      const out = await deps.cut(g.cam, Math.max(g.start, now - 25_000), now, 'ao-vivo');
      if (!out) return res.json({ ok: false, error: 'ainda não tem imagem suficiente — espere uns segundos' });
      full = out;
    } else if (req.body?.parcial) {
      // ainda gravando/chegando: pega os ÚLTIMOS 25 s do que já chegou e põe no ar
      const src = path.join(pasta, '.enviando', safe(String(req.body?.file ?? '')));
      if (!fs.existsSync(src)) return res.json({ ok: false, error: 'vídeo não encontrado' });
      const tmp = path.join(pasta, '.ar-parcial.mkv'); // mkv aceita qualquer codec do celular (vp8/vp9/h264)
      const cp = await run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-c', 'copy', tmp]);
      if (cp.code !== 0) return res.json({ ok: false, error: 'o vídeo ainda está muito no começo — espere uns segundos' });
      const dTot = await duracao(tmp);
      const cut = path.join(pasta, '.ar-parcial-fim.mp4');
      const r2 = await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(Math.max(0, dTot - 25)), '-i', tmp, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-movflags', '+faststart', cut]);
      if (r2.code !== 0) return res.json({ ok: false, error: 'não consegui preparar o vídeo — tente de novo' });
      full = cut;
    }
    if (!fs.existsSync(full)) return res.json({ ok: false, error: 'vídeo não encontrado' });
    const why = await deps.canAir?.().catch(() => null);
    if (why) return res.json({ ok: false, error: why });
    const dur = await duracao(full);
    // responde assim que entrar no ar (o take toca até 60 s e volta sozinho pro ao vivo)
    const p = deps.air(full, dur);
    const r = await Promise.race([p, new Promise<{ ok: boolean }>((ok) => setTimeout(() => ok({ ok: true }), 4000))]);
    res.json(r);
  });
  /* ── tela do cinegrafista: o take vai pro ar como a imagem da câmera / apagar ── */
  app.post('/api/cine/takes/tocar', async (req, res) => {
    if (!deps.tocar) return res.json({ ok: false, error: 'indisponível' });
    const full = path.join(dirOf(String(req.body?.who ?? '')), safe(String(req.body?.file ?? '')));
    if (!VIDEO.test(full) || !fs.existsSync(full)) return res.json({ ok: false, error: 'vídeo não encontrado' });
    res.json(await deps.tocar(full, await duracao(full), req.body?.modo === 'dividida' ? 'dividida' : 'cheia', !!req.body?.loop));
  });
  /* ── TEMAS: takes pra uma coisa específica (ex.: detalhes do produto de um patrocinador) ──
     cada tema roda em SEQUÊNCIA (os takes emendados, em loop) ou cada take sozinho em loop;
     tema com o nome de um patrocinador roda sozinho na JANELA da tela dele */
  const TEMAS_FILE = () => path.join(ROOT(), '.temas.json');
  const lerTemas = (): Record<string, string> => { try { return JSON.parse(fs.readFileSync(TEMAS_FILE(), 'utf8')); } catch { return {}; } };
  function setTema(who: string, file: string, tema: string) {
    const t = lerTemas();
    const k = `${safe(who)}/${safe(file)}`;
    if (tema) t[k] = tema; else delete t[k];
    fs.mkdirSync(ROOT(), { recursive: true });
    fs.writeFileSync(TEMAS_FILE(), JSON.stringify(t, null, 1));
  }
  const normTema = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  /** os takes de cada tema (só os que ainda existem), mais antigo primeiro */
  function porTema(): Map<string, Array<{ who: string; file: string; full: string; at: number }>> {
    const out = new Map<string, Array<{ who: string; file: string; full: string; at: number }>>();
    for (const [k, tema] of Object.entries(lerTemas())) {
      const [who, file] = k.split('/');
      const full = path.join(ROOT(), who, file);
      if (!fs.existsSync(full)) continue;
      const l = out.get(tema) ?? [];
      l.push({ who, file, full, at: fs.statSync(full).mtimeMs });
      out.set(tema, l);
    }
    for (const l of out.values()) l.sort((a, b) => a.at - b.at);
    return out;
  }
  /** a sequência de um tema num vídeo só (refeita só quando os takes do tema mudam) */
  const fazendo = new Map<string, Promise<string>>();
  async function sequencia(tema: string): Promise<string> {
    const l = porTema().get(tema) ?? [];
    if (!l.length) throw new Error('nenhum take nesse tema');
    if (l.length === 1) return l[0].full;
    const dir = path.join(ROOT(), '_temas');
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, safe(tema) || 'tema');
    const chave = l.map((t) => `${t.who}/${t.file}@${Math.round(t.at)}`).join('|');
    try { if (fs.readFileSync(`${base}.chave`, 'utf8') === chave && fs.existsSync(`${base}.mp4`)) return `${base}.mp4`; } catch { /* refaz */ }
    if (fazendo.has(tema)) return fazendo.get(tema)!;
    const p = (async () => {
      // emenda tudo no mesmo tamanho (1920×1080, 30 qps), sem som (é imagem de produto/detalhe)
      const ins = l.flatMap((t) => ['-i', t.full]);
      const fil = l.map((_, i) => `[${i}:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${i}];`).join('') + l.map((_, i) => `[v${i}]`).join('') + `concat=n=${l.length}:v=1:a=0[v]`;
      const r = await run('ffmpeg', ['-y', '-v', 'error', ...ins, '-filter_complex', fil, '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-movflags', '+faststart', `${base}.tmp.mp4`]);
      if (r.code !== 0) throw new Error('não consegui emendar os takes do tema');
      fs.renameSync(`${base}.tmp.mp4`, `${base}.mp4`);
      fs.writeFileSync(`${base}.chave`, chave);
      return `${base}.mp4`;
    })().finally(() => fazendo.delete(tema));
    fazendo.set(tema, p);
    return p;
  }

  /** temas criados na mão (além dos patrocinadores, que já são temas sozinhos) */
  const LISTA_FILE = () => path.join(ROOT(), '.temas-lista.json');
  const lerLista = (): string[] => { try { return JSON.parse(fs.readFileSync(LISTA_FILE(), 'utf8')); } catch { return []; } };
  app.post('/api/cine/temas/novo', (req, res) => {
    const nome = String(req.body?.nome ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!nome) return res.json({ ok: false, error: 'nome do tema?' });
    const l = lerLista();
    if (!l.some((t) => normTema(t) === normTema(nome))) l.push(nome);
    fs.mkdirSync(ROOT(), { recursive: true });
    fs.writeFileSync(LISTA_FILE(), JSON.stringify(l, null, 1));
    res.json({ ok: true, nome });
  });
  app.post('/api/cine/temas/apagar', (req, res) => {
    const n = normTema(String(req.body?.nome ?? ''));
    fs.writeFileSync(LISTA_FILE(), JSON.stringify(lerLista().filter((t) => normTema(t) !== n), null, 1));
    res.json({ ok: true });
  });

  app.get('/api/cine/temas', async (_req, res) => {
    const temas = [...porTema()].map(([tema, l]) => ({
      tema, takes: l.map((t) => ({ who: t.who, file: t.file, thumb: `/cine-arquivos/${encodeURIComponent(t.who)}/.thumbs/${encodeURIComponent(t.file)}.jpg` })),
      patrocinador: (deps.marcas?.() ?? []).some((m) => normTema(m) === normTema(tema)),
    })).sort((a, b) => a.tema.localeCompare(b.tema, 'pt'));
    // TODOS os temas pra escolher na câmera: cada patrocinador (automático) + os criados + os que já têm take
    const marcas = deps.marcas?.() ?? [];
    const vistos = new Set<string>();
    const lista: Array<{ nome: string; patrocinador: boolean; takes: number }> = [];
    for (const [nome, patrocinador] of [...marcas.map((m) => [m, true] as const), ...lerLista().map((t) => [t, false] as const), ...temas.map((t) => [t.tema, false] as const)]) {
      const k = normTema(nome);
      if (!k || vistos.has(k)) continue;
      vistos.add(k);
      lista.push({ nome, patrocinador: patrocinador || marcas.some((m) => normTema(m) === k), takes: temas.find((t) => normTema(t.tema) === k)?.takes.length ?? 0 });
    }
    res.json({ ok: true, temas, lista, sugestoes: marcas });
  });
  /** muda/tira o tema de um take já gravado: { who, file, tema } */
  app.post('/api/cine/takes/tema', (req, res) => {
    const who = safe(String(req.body?.who ?? '')), file = safe(String(req.body?.file ?? ''));
    if (!fs.existsSync(path.join(ROOT(), who, file))) return res.json({ ok: false, error: 'take não encontrado' });
    setTema(who, file, String(req.body?.tema ?? '').trim().slice(0, 40));
    res.json({ ok: true });
  });
  /** a sequência do tema no ar, em loop: { tema, modo: 'cheia' | 'dividida' } */
  app.post('/api/cine/temas/tocar', async (req, res) => {
    if (!deps.tocar) return res.json({ ok: false, error: 'indisponível' });
    try {
      const f = await sequencia(String(req.body?.tema ?? ''));
      res.json(await deps.tocar(f, await duracao(f), req.body?.modo === 'dividida' ? 'dividida' : 'cheia', true));
    } catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.post('/api/cine/takes/sair', async (_req, res) => res.json(deps.sair ? await deps.sair() : { ok: true }));

  app.post('/api/cine/takes/apagar', (req, res) => {
    const dir = dirOf(String(req.body?.who ?? ''));
    const f = safe(String(req.body?.file ?? ''));
    const full = path.join(dir, f);
    if (!VIDEO.test(f) || !fs.existsSync(full)) return res.json({ ok: false, error: 'vídeo não encontrado' });
    try {
      fs.rmSync(full);
      fs.rmSync(thumbOf(full), { force: true });
    } catch (e) { return res.json({ ok: false, error: `não consegui apagar (${(e as Error).message}) — está tocando no ar?` }); }
    console.log('[cine] take apagado:', path.basename(dir), f);
    res.json({ ok: true });
  });
  app.get('/editor-cine', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public/editor-cine.html')));

  return {
    /** o vídeo com os takes do tema dessa MARCA (pra janela da tela do patrocinador) ou null */
    takesDe: async (marca: string): Promise<string | null> => {
      const n = normTema(marca);
      const tema = [...porTema().keys()].find((t) => normTema(t) === n);
      return tema ? sequencia(tema).catch(() => null) : null;
    },
  };
}

interface Opts { media: number; variacao: number; duracao: number; formatos: Array<'h' | 'v'>; batida: boolean; trilha: string | null }

async function batidas(trilha: string): Promise<{ bpm: number; beats: number[] }> {
  const r = await run('python', ['-W', 'ignore', SCRIPT_BATIDAS, trilha]);
  try {
    return JSON.parse(r.out);
  } catch {
    return { bpm: 0, beats: [] };
  }
}

async function editar(job: Job, dir: string, clipes: string[], o: Opts) {
  const outroDur = fs.existsSync(OUTRO()) ? await duracao(OUTRO()) : 0;
  const durs = await Promise.all(clipes.map(duracao));
  const total = durs.reduce((a, b) => a + b, 0);
  const musDur = o.trilha ? await duracao(o.trilha) : 0;
  // tamanho da parte dos clipes: o pedido; senão a música (menos o final da logo); senão ~ 30 s
  let L = o.duracao || (musDur ? Math.max(5, musDur - outroDur) : 30);
  if (musDur) L = Math.min(L, Math.max(3, musDur - outroDur));
  L = Math.min(L, Math.max(3, total));

  job.msg = 'achando a batida da trilha…';
  const bt = o.trilha && o.batida ? await batidas(o.trilha) : { bpm: 0, beats: [] };
  const beats = bt.beats.filter((t) => t > 0.15);

  // ── plano de cortes: duração média ± variação, fim do corte na batida mais próxima
  const plano: Array<{ file: string; ss: number; d: number }> = [];
  const usados = new Map<string, Array<[number, number]>>();
  let t = 0;
  let k = 0;
  while (t < L - 0.25 && plano.length < 400) {
    let d = o.media * (1 + (Math.random() * 2 - 1) * o.variacao);
    let fim = Math.min(L, t + d);
    if (beats.length) {
      const near = beats.reduce((best, b) => (Math.abs(b - fim) < Math.abs(best - fim) ? b : best), beats[0]);
      if (near > t + 0.35 && near <= L + 0.01) fim = near;
    }
    if (L - fim < Math.max(0.5, o.media * 0.35)) fim = L; // não deixa um pedacinho no fim
    d = fim - t;
    const i = k % clipes.length;
    const file = clipes[i];
    const cd = durs[i];
    const dd = Math.min(d, Math.max(0.3, cd - 0.05));
    // trecho aleatório, evitando repetir o mesmo pedaço do clipe
    let ss = 0;
    const livre = Math.max(0, cd - dd - 0.05);
    const u = usados.get(file) ?? [];
    for (let tent = 0; tent < 12; tent++) {
      ss = Math.random() * livre;
      if (!u.some(([a, b]) => ss < b && ss + dd > a)) break;
    }
    u.push([ss, ss + dd]);
    usados.set(file, u);
    plano.push({ file, ss, d: dd });
    t += dd;
    k++;
  }
  L = plano.reduce((a, p) => a + p.d, 0);

  const T = L + outroDur;
  const outs: Array<{ formato: 'h' | 'v'; url: string }> = [];
  const nF = o.formatos.length;
  for (let k = 0; k < nF; k++) {
    const fmt = o.formatos[k];
    const faixa = 100 / nF;
    outs.push({ formato: fmt, url: await renderizar(job, dir, plano, L, outroDur, o, fmt, fmt === 'v' ? 'vertical' : 'horizontal', k * faixa, faixa) });
  }
  job.pct = 100;
  job.outs = outs;
  job.out = outs[0]?.url;
  job.state = 'pronto';
  job.msg = `pronto: ${nF > 1 ? 'horizontal + vertical, ' : ''}${plano.length} cortes${bt.bpm ? ` na batida (${Math.round(bt.bpm)} BPM)` : ''}, ${T.toFixed(1)} s`;
}

/** monta UM formato a partir do plano de cortes (os dois formatos saem com os mesmos cortes) */
async function renderizar(job: Job, dir: string, plano: Array<{ file: string; ss: number; d: number }>, L: number, outroDur: number, o: Opts,
  fmt: 'h' | 'v', rotulo: string, p0: number, faixa: number): Promise<string> {
  const FPS = 30;
  const tmp = path.join(dir, `.edicao-${job.id}-${fmt}`);
  fs.mkdirSync(tmp, { recursive: true });
  const vertical = fmt === 'v';
  const W = vertical ? 1080 : 1920;
  const H = vertical ? 1920 : 1080;
  const vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=${FPS},format=yuv420p`;
  const enc = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];
  const lista: string[] = [];
  for (let i = 0; i < plano.length; i++) {
    const p = plano[i];
    job.msg = `${rotulo}: cortando os clipes (${i + 1}/${plano.length})…`;
    job.pct = Math.round(p0 + (i / plano.length) * 0.8 * faixa);
    const out = path.join(tmp, `c${String(i).padStart(3, '0')}.mp4`);
    const r = await run('ffmpeg', ['-y', '-v', 'error', '-ss', p.ss.toFixed(3), '-i', p.file, '-t', p.d.toFixed(3), '-vf', vf, '-an', ...enc, out]);
    if (r.code !== 0) throw new Error('ffmpeg (corte): ' + r.err.slice(-300));
    lista.push(`file '${out.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
  }
  if (outroDur) {
    job.msg = `${rotulo}: animação da logo…`;
    const out = path.join(tmp, 'outro.mp4');
    // na vertical a logo (16:9) fica no meio, com o próprio vídeo desfocado atrás
    const vo = vertical
      ? `split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=30:2[bg];[b]scale=${W}:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=${FPS},format=yuv420p`
      : vf;
    const r = await run('ffmpeg', ['-y', '-v', 'error', '-i', OUTRO(), '-filter_complex', vo, '-an', ...enc, out]);
    if (r.code !== 0) throw new Error('ffmpeg (logo): ' + r.err.slice(-300));
    lista.push(`file '${out.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
  }
  fs.writeFileSync(path.join(tmp, 'lista.txt'), lista.join('\n'));

  job.msg = `${rotulo}: juntando com a trilha…`;
  job.pct = Math.round(p0 + 0.85 * faixa);
  const outDir = path.join(dir, 'edições');
  fs.mkdirSync(outDir, { recursive: true });
  const d = new Date(job.startedAt); // mesmo nome-base nos dois formatos
  const nome = `edição-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}${vertical ? '-vertical' : '-horizontal'}.mp4`;
  const final = path.join(outDir, nome);
  const T = L + outroDur;
  const args = ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'lista.txt')];
  const fc: string[] = [];
  let mix = '';
  if (o.trilha) {
    args.push('-i', o.trilha);
    fc.push(`[1:a]atrim=0:${T.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:st=${Math.max(0, T - 2.5).toFixed(3)}:d=2.5,volume=0.9[m]`);
    mix = '[m]';
  }
  if (outroDur) {
    args.push('-i', OUTRO());
    const oi = o.trilha ? 2 : 1;
    fc.push(`[${oi}:a]adelay=${Math.round(L * 1000)}|${Math.round(L * 1000)},volume=0.9[o]`);
    if (mix) {
      fc.push(`${mix}[o]amix=inputs=2:duration=first:normalize=0[a]`);
    } else {
      fc.push(`[o]apad=whole_dur=${T.toFixed(3)}[a]`);
    }
    mix = '[a]';
  }
  if (fc.length) args.push('-filter_complex', fc.join(';'), '-map', '0:v', '-map', mix);
  else args.push('-map', '0:v');
  args.push('-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', T.toFixed(3), '-movflags', '+faststart', final);
  const r = await run('ffmpeg', args);
  fs.rmSync(tmp, { recursive: true, force: true });
  if (r.code !== 0) throw new Error('ffmpeg (final): ' + r.err.slice(-400));
  console.log('[cine] edição pronta:', final);
  return `/cine-arquivos/${encodeURIComponent(path.basename(dir))}/${encodeURIComponent('edições')}/${encodeURIComponent(nome)}`;
}
