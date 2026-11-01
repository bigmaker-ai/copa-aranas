/* BANCO DO SITE DOS TIMES (Cloudflare Worker + D1): guarda o que os treinadores alteram.
 * Cada time tem um código, que vai no link: quem tem o link vê e altera aquele time.
 * A senha da engrenagem é conferida aqui (só o hash fica guardado, como segredo SENHA_HASH). */
const ORIGENS = /^(https:\/\/bigmaker-ai\.github\.io|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/;
const MAX_REGISTRO = 300 * 1024;
const MAX_TENTATIVAS = 10;
const JANELA_TENTATIVAS = 15 * 60 * 1000;

const SLUG = /^[a-z0-9-]{1,60}$/;

async function sha256(texto) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const novoCodigo = () => [...crypto.getRandomValues(new Uint8Array(6))].map((x) => x.toString(16).padStart(2, '0')).join('');

/* senha certa? Depois de muitos erros do mesmo endereço, para de aceitar por um tempo */
async function senhaOk(req, env, senha) {
  const ip = req.headers.get('CF-Connecting-IP') || 'local';
  const agora = Date.now();
  const r = await env.DB.prepare('SELECT n, at FROM tentativas WHERE ip = ?').bind(ip).first();
  const n = r && agora - r.at < JANELA_TENTATIVAS ? r.n : 0;
  if (n >= MAX_TENTATIVAS) return { ok: false, bloqueado: true };
  if (env.SENHA_HASH && (await sha256(String(senha ?? '').normalize('NFC'))) === env.SENHA_HASH) {
    if (n) await env.DB.prepare('DELETE FROM tentativas WHERE ip = ?').bind(ip).run();
    return { ok: true };
  }
  await env.DB.prepare('INSERT INTO tentativas (ip, n, at) VALUES (?, ?, ?) ON CONFLICT(ip) DO UPDATE SET n = excluded.n, at = excluded.at').bind(ip, n + 1, agora).run();
  return { ok: false };
}
const codigoOk = async (env, slug, c) => {
  if (!c) return false;
  const r = await env.DB.prepare('SELECT codigo FROM codigos WHERE slug = ?').bind(slug).first();
  return r?.codigo === c;
};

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
    if (req.method === 'GET' && !partes[2]) {
      if (!(await codigoOk(env, slug, url.searchParams.get('c')))) return json({ ok: false, error: 'link inválido' }, 403);
      const desde = Number(url.searchParams.get('desde')) || 0;
      const { results } = await env.DB.prepare('SELECT id, dados, at FROM jogadores WHERE slug = ? AND at > ?').bind(slug, desde).all();
      const esc = await env.DB.prepare('SELECT dados, at FROM escalacao WHERE slug = ? AND at > ?').bind(slug, desde).first();
      return json({ ok: true, agora: Date.now(), jogadores: results.map((r) => ({ id: r.id, dados: JSON.parse(r.dados), at: r.at })), esc: esc ? JSON.parse(esc.dados) : null });
    }
    if (req.method === 'POST' && partes[2] === 'salvar') {
      const b = await req.json().catch(() => null);
      if (!b || !(await codigoOk(env, slug, b.c))) return json({ ok: false, error: 'link inválido' }, 403);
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
