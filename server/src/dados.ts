import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { pickFolder } from './pasta.js';

/**
 * PASTA GERAL DA COPA — UMA pasta com todos os arquivos que o sistema usa (vinhetas, músicas,
 * artes de patrocínio, vídeos dos cinegrafistas, melhores momentos…). Pra instalar noutro PC:
 * copia a pasta inteira, abre o painel → Preparar → "Pasta geral da Copa" → escolhe ela. Pronto.
 * Fica salva em pasta-geral.json (vale depois de desligar o PC). Padrão: "00 - Arquivos" ao lado do projeto.
 *
 * Estrutura (o sistema procura por estes nomes; "criar as que faltam" monta as pastas vazias):
 */
export const ESTRUTURA: Array<{ rel: string; oque: string; precisa?: string[]; tipo: 'pasta' | 'arquivo' }> = [
  { rel: '02 - Patrocinadores/artes lado tela', oque: 'artes de patrocínio que passam na lateral da tela', tipo: 'pasta' },
  { rel: '06 - Vinhetas transmissão/Replay-Vinheta.webm', oque: 'vinheta do replay (e entre os lances dos melhores momentos)', tipo: 'arquivo' },
  { rel: '06 - Vinhetas transmissão/Transição de logo copa aranãs.mp4', oque: 'logo animada: abre e fecha os melhores momentos e fecha os vídeos do cinegrafista', tipo: 'arquivo' },
  { rel: '06 - Vinhetas transmissão/Começaremos em instantes.mp4', oque: 'vídeo animado da tela "Começaremos em instantes" (com os cards de patrocinador passando)', tipo: 'arquivo' },
  { rel: '06 - Vinhetas transmissão/Show do intervalo.webm', oque: 'vinheta da ida/volta da tela de intervalo (com card de patrocinador)', tipo: 'arquivo' },
  { rel: '06 - Vinhetas transmissão/Melhores momentos.mp4', oque: 'abertura/encerramento dos melhores momentos (com card de patrocinador)', tipo: 'arquivo' },
  { rel: '06 - Vinhetas transmissão/01 - Música da copa/MUSICA DA COPA', oque: 'música oficial da Copa', tipo: 'pasta' },
  { rel: '07 - Músicas/1 - Hino Nacional', oque: 'hino nacional', tipo: 'pasta' },
  { rel: '07 - Músicas/3 - Músicas do jogo', oque: 'músicas que tocam no PC durante o jogo', tipo: 'pasta' },
  { rel: '12 - Registro dos jogos', oque: 'registro de cada jogo: escalação, gols, substituições, cartões, craque (criado sozinho)', tipo: 'pasta' },
  { rel: '11 - Locuções patrocinadores', oque: 'gravações automáticas de cada patrocinador no ar (uma pasta por patrocinador, Horizontal e Vertical; criada sozinha)', tipo: 'pasta' },
  { rel: '14 - Efeitos sonoros', oque: 'efeitos sonoros da aba Efeitos do app (+ _imagens com as fotos dos cartões)', tipo: 'pasta' },
  { rel: '15 - Virais', oque: 'lances gravados pela aba Virais do app (Horizontal e Vertical; criada sozinha)', tipo: 'pasta' },
  { rel: '10 - Propagandas intervalo', oque: 'vídeos de propaganda que passam na tela de intervalo (um atrás do outro)', tipo: 'pasta' },
  { rel: '08 - Cinegrafistas', oque: 'vídeos gravados pelos celulares + edições (criada sozinha)', tipo: 'pasta' },
  { rel: '09 - Melhores momentos', oque: 'vídeos dos melhores momentos, uma pasta por jogo (criada sozinha)', tipo: 'pasta' },
];

const CFG = path.resolve(process.cwd(), 'pasta-geral.json');
const PADRAO = path.resolve(process.cwd(), '../../00 - Arquivos');

let atual = '';
const ouvintes: Array<() => void> = [];
/** chamado quando o operador troca a pasta geral no painel */
export const onPastaChange = (cb: () => void) => { ouvintes.push(cb); };
function carregar(): string {
  try {
    const p = String(JSON.parse(fs.readFileSync(CFG, 'utf8')).pasta ?? '');
    if (p && fs.existsSync(p)) return p;
  } catch { /* primeira vez */ }
  return PADRAO;
}
atual = carregar();

/** a pasta geral (sempre um caminho; pode não existir ainda) */
export const pastaGeral = () => atual;
/** caminho dentro da pasta geral: dados('06 - Vinhetas transmissão', 'Intro.mp4') */
export const dados = (...partes: string[]) => path.join(atual, ...partes);

/** caminho salvo (ex.: musica.json) que não existe mais neste PC → o mesmo item dentro da pasta geral */
export function corrigir(salvo: string | undefined, padrao: string): string {
  if (salvo && fs.existsSync(salvo)) return salvo;
  return padrao;
}

function conferir() {
  return ESTRUTURA.map((e) => {
    const full = path.join(atual, ...e.rel.split('/'));
    let ok = false;
    let n = 0;
    try {
      const st = fs.statSync(full);
      ok = e.tipo === 'pasta' ? st.isDirectory() : st.isFile();
      if (ok && e.tipo === 'pasta') n = fs.readdirSync(full).filter((f) => !f.startsWith('.')).length;
    } catch { /* falta */ }
    return { ...e, ok, itens: n };
  });
}

export function registerDados(app: Express) {
  app.get('/api/dados', (_req, res) => {
    res.json({ ok: true, pasta: atual, existe: fs.existsSync(atual), padrao: atual === PADRAO, itens: conferir() });
  });
  app.post('/api/dados/escolher', async (_req, res) => {
    const r = await pickFolder('Escolha a PASTA GERAL da Copa Aranãs (a que tem as vinhetas, músicas…)', fs.existsSync(atual) ? atual : path.dirname(PADRAO));
    if (!r.ok || !r.folder) return res.json({ ok: false, error: r.error ?? 'nenhuma pasta escolhida' });
    atual = r.folder;
    fs.writeFileSync(CFG, JSON.stringify({ pasta: atual }, null, 1));
    console.log('[dados] pasta geral:', atual);
    for (const cb of ouvintes) { try { cb(); } catch { /* */ } }
    res.json({ ok: true, pasta: atual, itens: conferir() });
  });
  /** cria as PASTAS que faltam (arquivos — vinhetas — precisam ser copiados) */
  app.post('/api/dados/criar', (_req, res) => {
    for (const e of ESTRUTURA) if (e.tipo === 'pasta') fs.mkdirSync(path.join(atual, ...e.rel.split('/')), { recursive: true });
    res.json({ ok: true, itens: conferir() });
  });
}
