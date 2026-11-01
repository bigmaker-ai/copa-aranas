/* BANCO DO SITE DOS TIMES (Cloudflare Worker + D1): guarda o que os treinadores alteram.
 * Cada time tem a sua senha (coluna codigos.codigo): com ela se vê e se altera só aquele time.
 * A senha dos técnicos da transmissão (engrenagem e lista de times) fica só como hash, no segredo SENHA_HASH. */
const ORIGENS = /^(https:\/\/bigmaker-ai\.github\.io|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/;
const MAX_REGISTRO = 300 * 1024;
const MAX_TENTATIVAS = 10;
const JANELA_TENTATIVAS = 15 * 60 * 1000;

const SLUG = /^[a-z0-9-]{1,60}$/;

async function sha256(texto) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
/* 6 números: fácil de digitar no celular; o limite de tentativas é que segura quem tenta adivinhar */
const novoCodigo = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000);

/* depois de muitos erros do mesmo endereço, para de aceitar qualquer senha por um tempo */
async function tentativas(req, env) {
  const ip = req.headers.get('CF-Connecting-IP') || 'local';
  const r = await env.DB.prepare('SELECT n, at FROM tentativas WHERE ip = ?').bind(ip).first();
  const n = r && Date.now() - r.at < JANELA_TENTATIVAS ? r.n : 0;
  return {
    bloqueado: n >= MAX_TENTATIVAS,
    errou: () => env.DB.prepare('INSERT INTO tentativas (ip, n, at) VALUES (?, ?, ?) ON CONFLICT(ip) DO UPDATE SET n = excluded.n, at = excluded.at').bind(ip, n + 1, Date.now()).run(),
    acertou: () => (n ? env.DB.prepare('DELETE FROM tentativas WHERE ip = ?').bind(ip).run() : null),
  };
}
const eSenhaTecnica = async (env, senha) => !!env.SENHA_HASH && (await sha256(String(senha ?? '').normalize('NFC'))) === env.SENHA_HASH;
const codigoDe = async (env, slug) => (await env.DB.prepare('SELECT codigo FROM codigos WHERE slug = ?').bind(slug).first())?.codigo;

async function senhaOk(req, env, senha) {
  const t = await tentativas(req, env);
  if (t.bloqueado) return { ok: false, bloqueado: true };
  if (await eSenhaTecnica(env, senha)) { await t.acertou(); return { ok: true }; }
  await t.errou();
  return { ok: false };
}
async function codigoOk(req, env, slug, c) {
  const t = await tentativas(req, env);
  if (t.bloqueado) return false;
  const certo = await codigoDe(env, slug);
  if (c && certo && String(c) === certo) return true;
  await t.errou();
  return false;
}

async function trata(req, env, url) {
  const json = (o, status = 200) => ({ o, status });
  const partes = url.pathname.split('/').filter(Boolean);

  if (req.method === 'POST' && partes[0] === 'admin') {
    const b = await req.json().catch(() => ({}));
    const s = await senhaOk(req, env, b.senha);
    if (!s.ok) return json({ ok: false, error: s.bloqueado ? 'muitas tentativas: espere 15 minutos' : 'senha errada' }, s.bloqueado ? 429 : 403);
    if (partes[1] === 'ok') return json({ ok: true });
    if (partes[1] === 'codigos') {
      const slugs = (Array.isArray(b.slugs) ? b.slugs : []).map(String).filter((x) => SLUG.test(x)).slice(0, 100);
      if (slugs.length) await env.DB.batch(slugs.map((slug) => env.DB.prepare('INSERT OR IGNORE INTO codigos (slug, codigo) VALUES (?, ?)').bind(slug, novoCodigo())));
      const { results } = await env.DB.prepare('SELECT slug, codigo FROM codigos').all();
      const codigos = {};
      for (const r of results) if (slugs.includes(r.slug)) codigos[r.slug] = r.codigo;
      return json({ ok: true, codigos });
    }
  }

  if (partes[0] === 't' && SLUG.test(partes[1] ?? '')) {
    const slug = partes[1];
    if (req.method === 'POST' && partes[2] === 'entrar') {
      // a senha do time, ou a dos técnicos, que entram em qualquer time
      const b = await req.json().catch(() => ({}));
      const t = await tentativas(req, env);
      if (t.bloqueado) return json({ ok: false, error: 'muitas tentativas: espere 15 minutos' }, 429);
      const certo = await codigoDe(env, slug);
      const senha = String(b.senha ?? '').trim();
      if (certo && (senha === certo || (await eSenhaTecnica(env, senha)))) { await t.acertou(); return json({ ok: true, c: certo }); }
      await t.errou();
      return json({ ok: false, error: 'senha errada' }, 403);
    }
    if (req.method === 'GET' && !partes[2]) {
      if (!(await codigoOk(req, env, slug, url.searchParams.get('c')))) return json({ ok: false, error: 'senha inválida' }, 403);
      const desde = Number(url.searchParams.get('desde')) || 0;
      const { results } = await env.DB.prepare('SELECT id, dados, at FROM jogadores WHERE slug = ? AND at > ?').bind(slug, desde).all();
      const esc = await env.DB.prepare('SELECT dados, at FROM escalacao WHERE slug = ? AND at > ?').bind(slug, desde).first();
      return json({ ok: true, agora: Date.now(), jogadores: results.map((r) => ({ id: r.id, dados: JSON.parse(r.dados), at: r.at })), esc: esc ? JSON.parse(esc.dados) : null });
    }
    if (req.method === 'POST' && partes[2] === 'salvar') {
      const b = await req.json().catch(() => null);
      if (!b || !(await codigoOk(req, env, slug, b.c))) return json({ ok: false, error: 'senha inválida' }, 403);
      const at = Date.now();
      const comandos = [];
      for (const j of Array.isArray(b.jogadores) ? b.jogadores.slice(0, 100) : []) {
        const dados = JSON.stringify(j.dados ?? {});
        const id = String(j.id ?? '').slice(0, 200);
        if (!id || dados.length > MAX_REGISTRO) return json({ ok: false, error: 'dados grandes demais' }, 413);
        comandos.push(env.DB.prepare('INSERT INTO jogadores (slug, id, dados, at) VALUES (?, ?, ?, ?) ON CONFLICT(slug, id) DO UPDATE SET dados = excluded.dados, at = excluded.at').bind(slug, id, dados, at));
        comandos.push(env.DB.prepare('INSERT INTO historico (slug, tipo, chave, dados, at) VALUES (?, ?, ?, ?, ?)').bind(slug, 'jogador', id, dados, at));
      }
      if (b.esc) {
        const dados = JSON.stringify(b.esc);
        if (dados.length > MAX_REGISTRO) return json({ ok: false, error: 'dados grandes demais' }, 413);
        comandos.push(env.DB.prepare('INSERT INTO escalacao (slug, dados, at) VALUES (?, ?, ?) ON CONFLICT(slug) DO UPDATE SET dados = excluded.dados, at = excluded.at').bind(slug, dados, at));
        comandos.push(env.DB.prepare('INSERT INTO historico (slug, tipo, chave, dados, at) VALUES (?, ?, ?, ?, ?)').bind(slug, 'escalacao', '', dados, at));
      }
      if (comandos.length) await env.DB.batch(comandos);
      return json({ ok: true, at });
    }
  }
  return json({ ok: false, error: 'não encontrado' }, 404);
}

export default {
  async fetch(req, env) {
    const origem = req.headers.get('Origin') || '';
    const cors = ORIGENS.test(origem) ? { 'Access-Control-Allow-Origin': origem, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    let r;
    try { r = await trata(req, env, new URL(req.url)); } catch (e) { console.error(e); r = { o: { ok: false, error: 'erro no servidor' }, status: 500 }; }
    return new Response(JSON.stringify(r.o), { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } });
  },
};
