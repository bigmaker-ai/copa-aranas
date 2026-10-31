import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * MEET TV: um Chrome SÓ da transmissão (perfil próprio em 00 - Arquivos/.chrome-meet), controlado pelo servidor
 * pela porta de depuração 9230.
 *  - nunca para de desenhar (desliga a "oclusão" do Chrome) → o OBS captura mesmo com a janela atrás de outras
 *  - entra na chamada como "Copa Aranãs TV" com câmera e microfone NEGADOS (não manda o som da mesa pro Meet)
 *  - lê quem está na chamada e mostra o vídeo de UMA pessoa em tela cheia, sem botões — sem precisar fixar no Meet
 *  - o título da janela fica fixo em "[CA] Meet TV": a captura do OBS acha a janela sozinha
 */

export const PORTA = 9230;
export const TITULO = '[CA] Meet TV';
/** a janela no formato da captura do OBS (título:classe:exe) */
export const JANELA_OBS = `${TITULO}:Chrome_WidgetWin_1:chrome.exe`;
export const NOME_PADRAO = 'Copa Aranãs TV';
const CHROMES = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'];
const CFG = path.resolve(process.cwd(), 'meet.json');

export type Participante = { id: string; nome: string; video: boolean; eu: boolean };
export type EstadoTV = { aberto: boolean; fase: 'fechado' | 'entrada' | 'esperando' | 'chamada' | 'outra'; participantes: Participante[]; mostrando: string | null; link: string; erro?: string };

type Cfg = { link?: string; nome?: string };
export const cfg = (): Cfg => { try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { return {}; } };
const salvaCfg = (c: Cfg) => fs.writeFileSync(CFG, JSON.stringify({ ...cfg(), ...c }, null, 2));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** roda dentro da página do Meet (injetado a cada carregamento) */
export const SCRIPT_PAGINA = `(() => {
  if (window.__copaTV) return;
  // a TV só ASSISTE: o Meet nunca consegue abrir câmera nem microfone (o som da mesa não vaza pra chamada)
  const nega = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  try { if (navigator.mediaDevices) { navigator.mediaDevices.getUserMedia = nega; navigator.mediaDevices.getDisplayMedia = nega; } } catch {}
  try {
    const q = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) => /microphone|camera/.test(d && d.name) ? Promise.resolve({ state: 'denied', name: d.name, onchange: null, addEventListener() {}, removeEventListener() {} }) : q(d);
  } catch {}
  const TITULO = ${JSON.stringify(TITULO)};
  const fixaTitulo = () => { if (document.title !== TITULO) document.title = TITULO; };
  setInterval(fixaTitulo, 500);
  const ICONE = /^[a-z0-9_]+$/;
  const LIXO = /^(você|voce|you|fixar|pin|apresentando|presenting|mais opções|more options)$/i;
  function tiles() {
    const all = [...document.querySelectorAll('[data-participant-id]')];
    const top = all.filter((el) => !el.parentElement?.closest('[data-participant-id="' + el.getAttribute('data-participant-id') + '"]'));
    const porId = new Map();
    for (const el of top) {
      const id = el.getAttribute('data-participant-id');
      const v = el.querySelector('video');
      const atual = porId.get(id);
      // vários elementos do mesmo participante: fica com o que tem vídeo e é maior
      const area = el.getBoundingClientRect().width * el.getBoundingClientRect().height;
      if (!atual || (!!v && !atual.v) || (!!v === !!atual.v && area > atual.area)) porId.set(id, { el, v, area });
    }
    return porId;
  }
  function nomeDe(el) {
    const s = el.querySelector('[data-self-name]');
    const linhas = (el.innerText || '').split('\\n').map((x) => x.trim()).filter((x) => x && !ICONE.test(x) && !LIXO.test(x));
    return { nome: (linhas[0] || (s ? s.getAttribute('data-self-name') : '') || 'participante').replace(/\\s*\\((você|you)\\)\\s*/i, ''), eu: !!s || /\\(você\\)|\\(you\\)/i.test(el.innerText || '') };
  }
  const vivo = (v) => !!v && !!v.srcObject && v.videoWidth > 0 && getComputedStyle(v).display !== 'none';
  let alvo = null;
  const tela = document.createElement('div');
  tela.id = 'copaTV';
  tela.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000;display:none';
  const vid = document.createElement('video');
  vid.autoplay = true; vid.muted = true; vid.playsInline = true;
  vid.style.cssText = 'width:100%;height:100%;object-fit:contain;background:#000';
  const sem = document.createElement('div');
  sem.style.cssText = 'position:absolute;inset:0;display:none;align-items:center;justify-content:center;color:#fff;font:600 48px system-ui';
  tela.append(vid, sem);
  const poe = () => { if (!tela.isConnected && document.body) document.body.appendChild(tela); };
  function sincroniza() {
    poe();
    // sem barra de rolagem por baixo da tela cheia
    document.documentElement.style.overflow = alvo ? 'hidden' : '';
    if (!alvo) { tela.style.display = 'none'; if (vid.srcObject) vid.srcObject = null; return; }
    tela.style.display = 'block';
    const t = tiles().get(alvo);
    const v = t && t.v;
    if (vivo(v)) {
      if (vid.srcObject !== v.srcObject) { vid.srcObject = v.srcObject; vid.play().catch(() => {}); }
      // câmera deitada enche a tela; celular em pé aparece inteiro
      vid.style.objectFit = v.videoWidth / v.videoHeight > 1.2 ? 'cover' : 'contain';
      sem.style.display = 'none';
    } else {
      sem.textContent = t ? nomeDe(t.el).nome + ' · câmera desligada' : 'saiu da chamada';
      sem.style.display = 'flex';
    }
  }
  setInterval(sincroniza, 700);
  window.__copaTV = {
    estado() {
      const txt = document.body ? document.body.innerText : '';
      const ps = [...tiles()].map(([id, t]) => ({ id, ...nomeDe(t.el), video: vivo(t.v) }));
      const temNome = !!document.querySelector('input[type=text]');
      const fase = ps.length ? 'chamada'
        : /aguarde|esperando|asking to be let in|wait for the host|alguém da chamada/i.test(txt) ? 'esperando'
        : temNome || /participar agora|pedir para participar|join now|ask to join/i.test(txt) ? 'entrada' : 'outra';
      return { fase, participantes: ps, mostrando: alvo };
    },
    mostrar(id) { alvo = id || null; sincroniza(); return true; },
    entrar(nome) {
      const inp = document.querySelector('input[type=text]');
      if (inp && nome) {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(inp, nome); inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      // por garantia: desliga microfone e câmera se ainda aparecerem ligados
      for (const b of document.querySelectorAll('[aria-label]')) if (/^(desativar microfone|desativar câmera|turn off microphone|turn off camera)/i.test(b.getAttribute('aria-label'))) b.click();
      const bt = [...document.querySelectorAll('button')].find((b) => /^(participar agora|pedir para participar|join now|ask to join)$/i.test((b.innerText || '').trim()));
      if (!bt) return 'não achei o botão de participar';
      bt.click();
      return '';
    },
  };
})();`;

let msgId = 0;
/** uma chamada CDP numa conexão curta */
async function cdp(wsUrl: string, cmds: Array<{ method: string; params?: Record<string, unknown> }>): Promise<any[]> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((ok, ko) => { ws.addEventListener('open', () => ok()); ws.addEventListener('error', () => ko(new Error('não conectei no Chrome do Meet'))); });
  const pend = new Map<number, (d: any) => void>();
  ws.addEventListener('message', (m) => { const d = JSON.parse(String(m.data)); pend.get(d.id)?.(d); pend.delete(d.id); });
  try {
    const out: any[] = [];
    for (const c of cmds) {
      const id = ++msgId;
      const d = await Promise.race([
        new Promise<any>((ok) => { pend.set(id, ok); ws.send(JSON.stringify({ id, method: c.method, params: c.params ?? {} })); }),
        sleep(8000).then(() => ({ error: { message: 'o Chrome do Meet não respondeu' } })),
      ]);
      if (d.error) throw new Error(d.error.message);
      out.push(d.result);
    }
    return out;
  } finally { ws.close(); }
}

async function alvos(): Promise<Array<{ type: string; url: string; webSocketDebuggerUrl: string }> | null> {
  try { return (await (await fetch(`http://127.0.0.1:${PORTA}/json/list`, { signal: AbortSignal.timeout(1500) })).json()) as any; } catch { return null; }
}
async function pagina() {
  const l = await alvos();
  return l?.find((p) => p.type === 'page' && p.url.includes('meet.google.com')) ?? l?.find((p) => p.type === 'page') ?? null;
}
async function avalia(expr: string): Promise<any> {
  const p = await pagina();
  if (!p) throw new Error('o Chrome do Meet não está aberto');
  const [r] = await cdp(p.webSocketDebuggerUrl, [{ method: 'Runtime.evaluate', params: { expression: `${SCRIPT_PAGINA};${expr}`, returnByValue: true, awaitPromise: true } }]);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'erro na página do Meet');
  return r.result?.value;
}

export function linkValido(l: string) {
  const m = String(l || '').trim().match(/(?:meet\.google\.com\/)?([a-z]{3}-[a-z]{4}-[a-z]{3})\b/i);
  return m ? `https://meet.google.com/${m[1].toLowerCase()}` : '';
}

/** abre (ou reaproveita) o Chrome da transmissão no link da chamada */
export async function abrir(linkBruto: string): Promise<{ ok: boolean; error?: string }> {
  const link = linkValido(linkBruto);
  if (!link) return { ok: false, error: 'link do Meet inválido (ex: meet.google.com/abc-defg-hij)' };
  salvaCfg({ link });
  if (!(await alvos())) {
    const exe = CHROMES.find((c) => fs.existsSync(c));
    if (!exe) return { ok: false, error: 'Google Chrome não encontrado' };
    const perfil = path.resolve(process.cwd(), '../../00 - Arquivos/.chrome-meet');
    fs.mkdirSync(perfil, { recursive: true });
    spawn(exe, [
      `--user-data-dir=${perfil}`, `--remote-debugging-port=${PORTA}`, '--no-first-run', '--no-default-browser-check',
      // continua desenhando atrás de outras janelas (senão a captura fica branca)
      '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required', '--window-size=1920,1080', '--window-position=0,0', '--app=data:text/html,<title>Meet TV</title>',
    ], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
    for (let i = 0; i < 30 && !(await pagina()); i++) await sleep(500);
  }
  const p = await pagina();
  if (!p) return { ok: false, error: 'o Chrome do Meet não abriu' };
  // câmera e microfone NEGADOS: o Chrome da TV só assiste (o som da mesa não vai pro Meet)
  const ver = (await (await fetch(`http://127.0.0.1:${PORTA}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  await cdp(ver.webSocketDebuggerUrl, ['microphone', 'camera'].map((name) => ({
    method: 'Browser.setPermission', params: { permission: { name }, setting: 'denied', origin: 'https://meet.google.com' },
  })));
  await cdp(p.webSocketDebuggerUrl, [
    { method: 'Page.enable' },
    { method: 'Page.addScriptToEvaluateOnNewDocument', params: { source: SCRIPT_PAGINA } },
    ...(p.url.startsWith(link) ? [] : [{ method: 'Page.navigate', params: { url: link } }]),
  ]);
  return { ok: true };
}

/** "Pedir para participar" com o nome da TV (quem toca é o operador no app) */
export async function entrar(nome?: string): Promise<{ ok: boolean; error?: string }> {
  const n = String(nome || cfg().nome || NOME_PADRAO).slice(0, 60);
  salvaCfg({ nome: n });
  try {
    for (let i = 0; i < 20; i++) {
      const e = await avalia('window.__copaTV.estado()');
      if (e.fase === 'chamada' || e.fase === 'esperando') return { ok: true };
      if (e.fase === 'entrada') break;
      await sleep(500);
    }
    const err = await avalia(`window.__copaTV.entrar(${JSON.stringify(n)})`);
    return err ? { ok: false, error: err } : { ok: true };
  } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
}

export async function estado(): Promise<EstadoTV> {
  const link = cfg().link ?? '';
  if (!(await pagina())) return { aberto: false, fase: 'fechado', participantes: [], mostrando: null, link };
  try {
    const e = await avalia('window.__copaTV.estado()');
    return { aberto: true, link, ...e };
  } catch (err) { return { aberto: true, fase: 'outra', participantes: [], mostrando: null, link, erro: String((err as Error)?.message ?? err) }; }
}

/** o tamanho da PÁGINA em pixels de tela (o resto da captura é a barra de título que o Chrome desenha) */
export async function areaPagina(): Promise<{ w: number; h: number } | null> {
  try { return await avalia('({ w: Math.round(innerWidth * devicePixelRatio), h: Math.round(innerHeight * devicePixelRatio) })'); } catch { return null; }
}

/** id = mostra só essa pessoa em tela cheia; null = volta pra grade do Meet */
export async function mostrar(id: string | null): Promise<{ ok: boolean; error?: string }> {
  try { await avalia(`window.__copaTV.mostrar(${JSON.stringify(id)})`); return { ok: true }; } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
}

export async function fechar(): Promise<{ ok: boolean }> {
  const ver = await fetch(`http://127.0.0.1:${PORTA}/json/version`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json() as any).catch(() => null);
  if (ver) await cdp(ver.webSocketDebuggerUrl, [{ method: 'Browser.close' }]).catch(() => {});
  return { ok: true };
}
