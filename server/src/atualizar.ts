import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Express } from 'express';
import { obsRaw } from './obs.js';

/**
 * ATUALIZAR O PROGRAMA PELO PAINEL — baixa a versão nova do GitHub e religa o servidor.
 *
 * SEGURANÇA (o programa vai pra outros PCs): nada da sua conta do GitHub fica no projeto.
 *  - Neste PC (o seu), o git já tem o seu login guardado no Windows → funciona direto.
 *  - Nos outros PCs: "chave de leitura" (deploy key) — um par de chaves criado NAQUELE PC
 *    (fica em C:\Users\<pc>\.ssh, fora da pasta do projeto). Você cadastra a parte PÚBLICA no
 *    repositório (Settings → Deploy keys, SEM "write access"): ela só consegue BAIXAR este
 *    repositório. Se o PC for perdido, é só apagar a chave lá no GitHub.
 * Nunca atualiza com a transmissão no ar. Depois de baixar: instala dependências se mudaram e
 * fecha o servidor — o painel de controle (ícone) religa sozinho em 3 s já na versão nova.
 */

const ROOT = path.resolve(process.cwd(), '..');
const KEY = path.join(os.homedir(), '.ssh', 'copa-aranas-atualizar');
const BRANCH = 'main';

function run(cmd: string, args: string[], opts: { env?: Record<string, string>; timeoutMs?: number } = {}): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, {
      cwd: ROOT, windowsHide: true, shell: false,
      // nunca abre janela pedindo senha (num PC sem acesso, só falha e o painel explica)
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...(opts.env ?? {}) },
    });
    let out = '';
    p.stdout.on('data', (b) => (out += String(b)));
    p.stderr.on('data', (b) => (out += String(b)));
    const t = setTimeout(() => { try { p.kill(); } catch { /* */ } out += '\n(demorou demais)'; }, opts.timeoutMs ?? 60_000);
    p.on('exit', (c) => { clearTimeout(t); resolve({ code: c ?? 1, out: out.trim() }); });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: 1, out: String(e.message) }); });
  });
}
const git = (args: string[], env?: Record<string, string>, timeoutMs?: number) => run('git', args, { env, timeoutMs });

/** endereço do repositório (https do origin) e a versão ssh pra chave de leitura */
async function repoUrls(): Promise<{ https: string; ssh: string; page: string } | null> {
  const r = await git(['remote', 'get-url', 'origin']);
  const m = /github\.com[/:]([^/]+)\/([^/.\s]+)(\.git)?/.exec(r.out);
  if (r.code || !m) return null;
  return { https: `https://github.com/${m[1]}/${m[2]}.git`, ssh: `git@github.com:${m[1]}/${m[2]}.git`, page: `https://github.com/${m[1]}/${m[2]}` };
}
const hasKey = () => fs.existsSync(KEY) && fs.existsSync(`${KEY}.pub`);
const sshEnv = () => ({ GIT_SSH_COMMAND: `ssh -i "${KEY.replace(/\\/g, '/')}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes` });

/** baixa o que tem de novo (sem mexer nos arquivos): com a chave de leitura, ou com o login do PC */
async function fetchRemote(): Promise<{ ok: boolean; via: string; error?: string }> {
  const u = await repoUrls();
  if (!u) return { ok: false, via: '', error: 'esta pasta não veio do GitHub (sem "origin")' };
  const ref = `+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}`;
  if (hasKey()) {
    const r = await git(['fetch', '--quiet', u.ssh, ref], sshEnv(), 90_000);
    if (!r.code) return { ok: true, via: 'chave de leitura deste PC' };
    // chave criada mas ainda não cadastrada no GitHub → tenta o login do PC antes de reclamar
    const r2 = await git(['fetch', '--quiet', u.https, ref], undefined, 90_000);
    if (!r2.code) return { ok: true, via: 'login do GitHub deste PC' };
    return { ok: false, via: '', error: /Permission denied|publickey/i.test(r.out) ? 'a chave de leitura deste PC ainda não foi cadastrada no GitHub (veja abaixo)' : `não consegui falar com o GitHub: ${r.out.split('\n').pop()}` };
  }
  const r = await git(['fetch', '--quiet', u.https, ref], undefined, 90_000);
  if (!r.code) return { ok: true, via: 'login do GitHub deste PC' };
  return { ok: false, via: '', error: /could not read Username|Authentication|403|401|terminal prompts/i.test(r.out) ? 'este PC não tem acesso ao GitHub — crie a chave de leitura (abaixo) e cadastre no repositório' : `não consegui falar com o GitHub: ${r.out.split('\n').pop()}` };
}

async function info(ref: string) {
  const r = await git(['log', '-1', '--format=%H%x1f%cI%x1f%s', ref]);
  if (r.code) return null;
  const [hash, date, msg] = r.out.split('\x1f');
  return { hash: hash.slice(0, 8), date, msg };
}

export function registerAtualizar(app: Express) {
  let state = { checking: false, applying: false, step: '', lastCheck: 0, error: '', via: '', behind: 0, ahead: 0, news: [] as string[] };

  async function check() {
    if (state.checking) return;
    state.checking = true;
    try {
      const f = await fetchRemote();
      state.via = f.via;
      state.error = f.ok ? '' : f.error ?? '';
      if (f.ok) {
        const c = await git(['rev-list', '--left-right', '--count', `HEAD...origin/${BRANCH}`]);
        const [ahead, behind] = c.out.split(/\s+/).map(Number);
        state.ahead = ahead || 0;
        state.behind = behind || 0;
        const l = await git(['log', '--format=%s', '-n', '15', `HEAD..origin/${BRANCH}`]);
        state.news = l.out ? l.out.split('\n').map((s) => s.split(' — ')[0].slice(0, 140)) : [];
      }
      state.lastCheck = Date.now();
    } finally {
      state.checking = false;
    }
  }
  // confere sozinho ao ligar e a cada 30 min (só olha — atualizar é sempre no botão)
  setTimeout(() => void check(), 20_000);
  setInterval(() => void check(), 30 * 60_000);

  app.get('/api/atualizar', async (_req, res) => {
    const u = await repoUrls();
    res.json({
      ok: true, ...state,
      local: await info('HEAD'),
      remote: await info(`origin/${BRANCH}`),
      key: hasKey() ? fs.readFileSync(`${KEY}.pub`, 'utf8').trim() : '',
      keysPage: u ? `${u.page}/settings/keys/new` : '',
    });
  });
  app.post('/api/atualizar/verificar', async (_req, res) => { await check(); res.json({ ok: !state.error, error: state.error || undefined }); });

  /** cria a chave de leitura DESTE PC (a parte privada nunca sai daqui) */
  app.post('/api/atualizar/chave', async (_req, res) => {
    if (!hasKey()) {
      fs.mkdirSync(path.dirname(KEY), { recursive: true });
      const r = await run('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', `copa-aranas-${os.hostname()}`, '-f', KEY]);
      if (r.code || !hasKey()) return res.json({ ok: false, error: `não consegui criar a chave: ${r.out.split('\n').pop()}` });
    }
    res.json({ ok: true, key: fs.readFileSync(`${KEY}.pub`, 'utf8').trim() });
  });

  app.post('/api/atualizar/aplicar', async (_req, res) => {
    if (state.applying) return res.json({ ok: false, error: 'já está atualizando' });
    // nunca no meio da transmissão — e só com o OBS FECHADO: atualizar reinicia o servidor, e as gravações das
    // câmeras dentro do OBS perdem a conexão no meio (isso já fez o OBS travar e fechar)
    let obsAberto = false;
    try {
      const s = (await (await obsRaw()).call('GetStreamStatus')) as { outputActive: boolean };
      if (s.outputActive) return res.json({ ok: false, error: 'a transmissão está NO AR — atualize depois do jogo' });
      obsAberto = true;
    } catch { /* OBS fechado: pode */ }
    if (obsAberto) return res.json({ ok: false, error: 'feche o OBS antes de atualizar (o sistema reinicia e o OBS pode travar) — depois abra de novo' });
    state.applying = true;
    state.step = 'baixando a versão nova…';
    res.json({ ok: true });
    try {
      const f = await fetchRemote();
      if (!f.ok) throw new Error(f.error);
      const before = (await git(['rev-parse', 'HEAD'])).out;
      // arquivo mexido à mão neste PC: guarda de lado (git stash) em vez de travar a atualização
      const dirty = (await git(['status', '--porcelain', '--untracked-files=no'])).out;
      if (dirty) {
        state.step = 'guardando mudanças locais…';
        await git(['stash', 'push', '-m', `antes da atualização ${new Date().toLocaleString('pt-BR')}`]);
      }
      state.step = 'aplicando a versão nova…';
      const m = await git(['merge', '--ff-only', `origin/${BRANCH}`]);
      if (m.code) throw new Error(`não deu pra aplicar: ${m.out.split('\n').pop()}`);
      const changed = (await git(['diff', '--name-only', before, 'HEAD'])).out.split('\n');
      if (changed.some((x) => /(^|\/)package(-lock)?\.json$/.test(x))) {
        state.step = 'instalando dependências novas (pode levar uns minutos)…';
        const n = await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], { timeoutMs: 15 * 60_000 });
        if (n.code) throw new Error(`npm install falhou: ${n.out.split('\n').slice(-2).join(' ')}`);
      }
      if (changed.includes('requirements.txt')) {
        state.step = 'instalando bibliotecas Python novas…';
        await run('python', ['-m', 'pip', 'install', '-q', '-r', 'requirements.txt'], { timeoutMs: 15 * 60_000 });
      }
      state.step = '✔ atualizado — religando o servidor…';
      console.log(`[atualizar] ${before.slice(0, 8)} → ${(await git(['rev-parse', '--short', 'HEAD'])).out} — religando`);
      // o painel de controle (ícone) religa o servidor sozinho em 3 s, já na versão nova
      setTimeout(() => process.exit(0), 1500);
    } catch (e) {
      state.error = String((e as Error)?.message ?? e);
      state.step = '';
      state.applying = false;
    }
  });
}
