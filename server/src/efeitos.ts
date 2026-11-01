import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import { MARK, obsRaw } from './obs.js';
import { dados } from './dados.js';

/**
 * EFEITOS SONOROS (aba Efeitos do app): os sons da pasta "14 - Efeitos sonoros" tocam NO AR (e nas
 * caixas do PC) pela fonte "[CA] Efeito sonoro", que fica escondida nas cenas da transmissão.
 *  - cada efeito tem nome, emoji, imagem (_imagens/ — fotos do Wikimedia Commons ou enviadas pelo
 *    celular) e SETOR (as "pastinhas" do menu de cima — dá pra criar/renomear/apagar)
 *  - os mais tocados vêm primeiro
 *  - som novo na pasta aparece sozinho (setor "Novos"); a organização fica em efeitos.json
 */

const CFG_FILE = path.resolve(process.cwd(), 'efeitos.json');
export const FX_FONTE = MARK + 'Efeito sonoro';
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
const pasta = () => dados('14 - Efeitos sonoros');
const imgDir = () => path.join(pasta(), '_imagens');

type Setor = { id: string; nome: string };
/** fixado = a estrelinha: fica sempre em cima (segurar o cartão liga/desliga) */
type Efeito = { nome: string; emoji: string; setor: string; img?: string; usos: number; ultimo?: number; fixado?: boolean };
type Cfg = { setores: Setor[]; efeitos: Record<string, Efeito>; volume: number; versao?: number };

/** a primeira organização (feita escutando os sons) — o que vier depois cai em "Novos" */
const SETORES_PADRAO: Setor[] = [
  { id: 'faro', nome: 'Rodrigo Faro' },
  { id: 'memes', nome: 'Memes' },
  { id: 'gritos', nome: 'Gritos e torcida' },
  { id: 'trilhas', nome: 'Trilhas' },
  { id: 'novos', nome: 'Novos' },
];
const PADRAO: Record<string, Omit<Efeito, 'usos'>> = {
  'aiaiai-rodrigo-faro_nUJAkpL.mp3': { nome: 'Ai ai ai', emoji: '😩', setor: 'faro' , img: 'anjo.jpg' },
  'cavalo-rodrigo-faro.mp3': { nome: 'Cavalo!', emoji: '🐴', setor: 'faro', img: 'cavalo.jpg' },
  'danca-gatinho-danca-hora-do-faro.mp3': { nome: 'Dança gatinho', emoji: '🐱', setor: 'faro', img: 'gato.jpg' },
  'e-brincadeira-hein-rodrigo-faro_EoAOq9y.mp3': { nome: 'É brincadeira, hein', emoji: '😏', setor: 'faro', img: 'faro.jpg' },
  'ele-gosta-faro_xdjJDzn.mp3': { nome: 'Ele gosta', emoji: '😍', setor: 'faro' , img: 'coracao.jpg' },
  'ele-g0sta.mp3': { nome: 'Ele gosta (curto)', emoji: '😍', setor: 'faro' , img: 'morango.jpg' },
  'nao-rodrigo-faro.mp3': { nome: 'Não!', emoji: '🙅', setor: 'faro' },
  'olha-la-rodrigo-faro.mp3': { nome: 'Olha lá', emoji: '👀', setor: 'faro' , img: 'binoculo.jpg' },
  'pare-rodrigo-faro_LmfJYq9.mp3': { nome: 'Pare!', emoji: '✋', setor: 'faro' , img: 'pare.jpg' },
  'som-inentendivel-rodrigo-faro.mp3': { nome: 'Som inentendível', emoji: '🤪', setor: 'faro' , img: 'radio.jpg' },
  'tapa-faro.mp3': { nome: 'Tapa', emoji: '👋', setor: 'faro' , img: 'tapa.jpg' },
  'tome-rodrigo-faro_xDXKGwq.mp3': { nome: 'Tome!', emoji: '🫵', setor: 'faro' , img: 'luva.jpg' },
  'ui-rodrigo-faro.mp3': { nome: 'Ui', emoji: '😳', setor: 'faro' },
  'duck-sound-meme.mp3': { nome: 'Quack', emoji: '🦆', setor: 'memes', img: 'pato.jpg' },
  'oh-no-meme-2020_hX2n56J.mp3': { nome: 'Oh no, oh no', emoji: '😱', setor: 'memes' , img: 'vulcao.jpg' },
  'metal-gear-alert-sound-effect_XKoHReZ.mp3': { nome: 'Alerta!', emoji: '❗', setor: 'memes', img: 'alerta.jpg' },
  'marinho-q-merrda-hein-sabia-nao.mp3': { nome: 'Que m* hein, sabia não', emoji: '🤦', setor: 'memes' , img: 'macaco.jpg' },
  'eu-nao-entendi-o-que-ele-falou-vai-dar-namoro.mp3': { nome: 'Não entendi… vai dar namoro', emoji: '💘', setor: 'memes' , img: 'aliancas.jpg' },
  'que-isso-meu-filho-calma-vai-dar-namoro.mp3': { nome: 'Que isso meu filho, calma', emoji: '💘', setor: 'memes' , img: 'passarinhos.jpg' },
  'Vamos conversar.mp3': { nome: 'Vamos conversar', emoji: '🗣️', setor: 'memes', img: 'microfone.jpg' },
  'vc me liga e diz.mp3': { nome: 'Você me liga e diz', emoji: '📞', setor: 'memes', img: 'telefone.jpg' },
  'papepe.mp3': { nome: 'Pa pe pê', emoji: '🎺', setor: 'memes', img: 'trompete.jpg' },
  'aaal.mp3': { nome: 'Aaal', emoji: '😮', setor: 'gritos' , img: 'grito.jpg' },
  'demaals.mp3': { nome: 'Demaaais', emoji: '🔥', setor: 'gritos' , img: 'fogos.jpg' },
  'iiiihaaa.mp3': { nome: 'Iiiihaaa!', emoji: '🤠', setor: 'gritos', img: 'iha.jpg' },
  'weeeee_original_1193597514938524841.mp3': { nome: 'Weeeee', emoji: '🎢', setor: 'gritos', img: 'weee.jpg' },
  'faroeste-western-theme.mp3': { nome: 'Faroeste', emoji: '🌵', setor: 'trilhas', img: 'faroeste.jpg' },
};

/** "aiaiai-rodrigo-faro_nUJAkpL.mp3" → "Aiaiai rodrigo faro" */
const nomeDoArquivo = (f: string) => {
  const s = f.replace(AUDIO, '').replace(/_[A-Za-z0-9]{6,}$/, '').replace(/[-_]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const idSetor = (nome: string) => nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || `s${Date.now().toString(36)}`;

export function registerEfeitos(app: Express, deps: { scenes: () => Promise<string[]> }) {
  let cfg: Cfg = { setores: SETORES_PADRAO, efeitos: {}, volume: 0.8 };
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) }; } catch { /* primeira vez */ }
  const save = () => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1));
  app.use('/efeitos-som', express.static(pasta(), { maxAge: '1h' }));
  app.use('/efeitos-img', express.static(imgDir(), { maxAge: '1h' }));

  /** os sons da pasta (os novos ganham o padrão ou "Novos") */
  function lista() {
    let arqs: string[] = [];
    try { arqs = fs.readdirSync(pasta()).filter((f) => AUDIO.test(f)); } catch { /* sem pasta */ }
    let mudou = false;
    // v2: imagens variadas (antes quase todos usavam a mesma foto) — só troca as que ainda estão com a foto antiga
    if ((cfg.versao ?? 1) < 2) {
      for (const [f, p] of Object.entries(PADRAO)) {
        const e = cfg.efeitos[f];
        if (e && (!e.img || e.img === 'faro.jpg')) e.img = p.img;
      }
      cfg.versao = 2;
      mudou = true;
    }
    for (const f of arqs) {
      if (cfg.efeitos[f]) continue;
      const p = PADRAO[f];
      cfg.efeitos[f] = p ? { ...p, usos: 0 } : { nome: nomeDoArquivo(f), emoji: '🔊', setor: 'novos', usos: 0 };
      mudou = true;
    }
    if (mudou) save();
    return arqs
      .map((f) => ({ arquivo: f, ...cfg.efeitos[f], img: cfg.efeitos[f].img && fs.existsSync(path.join(imgDir(), cfg.efeitos[f].img!)) ? cfg.efeitos[f].img : undefined }))
      // fixados (estrelinha) em cima; depois os mais tocados; empate = o tocado mais recente, depois o nome
      .sort((a, b) => Number(!!b.fixado) - Number(!!a.fixado) || b.usos - a.usos || (b.ultimo ?? 0) - (a.ultimo ?? 0) || a.nome.localeCompare(b.nome, 'pt'));
  }

  /* ── OBS: a fonte do efeito nas cenas da transmissão (fora da tela, só o som) ── */
  let montado = false;
  async function setup() {
    const obs = await obsRaw();
    const names = ((await obs.call('GetInputList')) as any).inputs.map((i: any) => i.inputName) as string[];
    for (const sc of await deps.scenes()) {
      const items = ((await obs.call('GetSceneItemList', { sceneName: sc })) as any).sceneItems as Array<{ sourceName: string }>;
      if (items.some((i) => i.sourceName === FX_FONTE)) continue;
      const id = names.includes(FX_FONTE)
        ? ((await obs.call('CreateSceneItem', { sceneName: sc, sourceName: FX_FONTE })) as any).sceneItemId
        : ((await obs.call('CreateInput', { sceneName: sc, inputName: FX_FONTE, inputKind: 'ffmpeg_source', inputSettings: { is_local_file: true, looping: false, restart_on_activate: false, close_when_inactive: false } as any })) as any).sceneItemId;
      if (!names.includes(FX_FONTE)) names.push(FX_FONTE);
      await obs.call('SetSceneItemTransform', { sceneName: sc, sceneItemId: id, sceneItemTransform: { positionX: -400, positionY: -400, boundsType: 'OBS_BOUNDS_STRETCH', boundsWidth: 2, boundsHeight: 2, alignment: 5 } as any }).catch(() => {});
    }
    if (!montado) {
      // vai pra live E sai nas caixas do PC (a mesa ouve)
      await obs.call('SetInputAudioMonitorType', { inputName: FX_FONTE, monitorType: 'OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT' }).catch(() => {});
      await obs.call('SetInputMute', { inputName: FX_FONTE, inputMuted: false }).catch(() => {});
      await obs.call('SetInputVolume', { inputName: FX_FONTE, inputVolumeMul: cfg.volume }).catch(() => {});
      montado = true;
    }
  }

  let tocando: { arquivo: string; ate: number } | null = null;
  async function tocar(arquivo: string): Promise<{ ok: boolean; error?: string }> {
    const f = path.join(pasta(), arquivo);
    if (!AUDIO.test(arquivo) || !fs.existsSync(f) || path.dirname(path.resolve(f)) !== path.resolve(pasta())) return { ok: false, error: 'efeito não encontrado' };
    try {
      await setup();
      const obs = await obsRaw();
      await obs.call('SetInputSettings', { inputName: FX_FONTE, inputSettings: { local_file: f, is_local_file: true, looping: false } as any });
      await obs.call('TriggerMediaInputAction', { inputName: FX_FONTE, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' }).catch(() => {});
      const e = cfg.efeitos[arquivo];
      if (e) { e.usos++; e.ultimo = Date.now(); save(); }
      tocando = { arquivo, ate: Date.now() + 3000 };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `OBS: ${(e as Error).message}` };
    }
  }

  app.get('/api/efeitos', (_req, res) => {
    res.json({ ok: true, setores: cfg.setores, efeitos: lista(), volume: cfg.volume, tocando: tocando && Date.now() < tocando.ate ? tocando.arquivo : '' });
  });
  app.post('/api/efeitos/tocar', async (req, res) => res.json(await tocar(String(req.body?.arquivo ?? ''))));
  app.post('/api/efeitos/parar', async (_req, res) => {
    await obsRaw().then((o) => o.call('TriggerMediaInputAction', { inputName: FX_FONTE, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' })).catch(() => {});
    tocando = null;
    res.json({ ok: true });
  });
  app.post('/api/efeitos/volume', async (req, res) => {
    const v = Number(req.body?.volume);
    if (Number.isFinite(v)) cfg.volume = Math.max(0, Math.min(1, v));
    save();
    await obsRaw().then((o) => o.call('SetInputVolume', { inputName: FX_FONTE, inputVolumeMul: cfg.volume })).catch(() => {});
    res.json({ ok: true, volume: cfg.volume });
  });
  /** editar um efeito: { arquivo, nome?, emoji?, setor? } */
  app.post('/api/efeitos/editar', (req, res) => {
    const b = req.body ?? {};
    const e = cfg.efeitos[String(b.arquivo ?? '')];
    if (!e) return res.json({ ok: false, error: 'efeito não encontrado' });
    if (typeof b.nome === 'string' && b.nome.trim()) e.nome = b.nome.trim().slice(0, 40);
    if (typeof b.emoji === 'string') e.emoji = [...b.emoji.trim()].slice(0, 4).join('') || '🔊';
    if (typeof b.setor === 'string' && cfg.setores.some((s) => s.id === b.setor)) e.setor = b.setor;
    if (b.semFoto) delete e.img;
    save();
    res.json({ ok: true });
  });
  /** estrelinha: { arquivo } liga/desliga o fixado */
  app.post('/api/efeitos/fixar', (req, res) => {
    const e = cfg.efeitos[String(req.body?.arquivo ?? '')];
    if (!e) return res.json({ ok: false, error: 'efeito não encontrado' });
    e.fixado = !e.fixado;
    save();
    res.json({ ok: true, fixado: e.fixado });
  });
  /** imagem nova pelo celular: { arquivo, dataUrl } (JPEG/PNG, já reduzida no celular) */
  app.post('/api/efeitos/imagem', express.json({ limit: '4mb' }), (req, res) => {
    const b = req.body ?? {};
    const e = cfg.efeitos[String(b.arquivo ?? '')];
    const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(b.dataUrl ?? ''));
    if (!e || !m) return res.json({ ok: false, error: 'imagem inválida' });
    fs.mkdirSync(imgDir(), { recursive: true });
    const nome = `${String(b.arquivo).replace(AUDIO, '').replace(/[^\w-]+/g, '-').slice(0, 40)}-${Date.now().toString(36)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
    fs.writeFileSync(path.join(imgDir(), nome), Buffer.from(m[2], 'base64'));
    e.img = nome;
    save();
    res.json({ ok: true, img: nome });
  });
  /** setores: { acao: 'criar', nome } · { acao: 'renomear', id, nome } · { acao: 'apagar', id } (os efeitos vão pra "Novos") */
  app.post('/api/efeitos/setor', (req, res) => {
    const b = req.body ?? {};
    const nome = String(b.nome ?? '').trim().slice(0, 24);
    if (b.acao === 'criar') {
      if (!nome) return res.json({ ok: false, error: 'nome do setor?' });
      let id = idSetor(nome);
      while (cfg.setores.some((s) => s.id === id)) id += '-2';
      cfg.setores.splice(Math.max(0, cfg.setores.length - 1), 0, { id, nome }); // "Novos" fica por último
      save();
      return res.json({ ok: true, id });
    }
    const s = cfg.setores.find((x) => x.id === String(b.id ?? ''));
    if (!s) return res.json({ ok: false, error: 'setor não encontrado' });
    if (b.acao === 'renomear' && nome) s.nome = nome;
    else if (b.acao === 'apagar') {
      if (s.id === 'novos') return res.json({ ok: false, error: 'o setor "Novos" não sai (é onde caem os sons novos)' });
      cfg.setores = cfg.setores.filter((x) => x !== s);
      for (const e of Object.values(cfg.efeitos)) if (e.setor === s.id) e.setor = 'novos';
    }
    save();
    res.json({ ok: true });
  });
}
