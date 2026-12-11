// Caixa Raquel Arte Tattoo — API (Cloudflare Pages Functions + D1)
// Variáveis no projeto da Cloudflare:
//   DB           -> ligação (binding) com o banco D1
//   APP_PASSWORD -> senha de acesso da Raquel (Secret)

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS lancamentos (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('entrada','saida','retirada')),
    valor INTEGER NOT NULL CHECK (valor >= 0),
    categoria TEXT,
    forma TEXT,
    descricao TEXT,
    cliente TEXT,
    origem TEXT,
    parte TEXT,
    atendimento_id TEXT,
    criado_em TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_lanc_data ON lancamentos(data)`,
  `CREATE TABLE IF NOT EXISTS atendimentos (
    id TEXT PRIMARY KEY,
    cliente TEXT NOT NULL,
    servico TEXT,
    origem TEXT,
    data_sessao TEXT,
    valor_total INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'agendado' CHECK (status IN ('agendado','concluido','cancelado')),
    obs TEXT,
    criado_em TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS config (chave TEXT PRIMARY KEY, valor TEXT)`
];

// colunas novas em bancos já existentes
const MIGRACOES = [`ALTER TABLE lancamentos ADD COLUMN horas REAL`];

let schemaPronto = false;
async function garantirSchema(db) {
  if (schemaPronto) return;
  await db.batch(SCHEMA.map(s => db.prepare(s)));
  for (const m of MIGRACOES) { try { await db.prepare(m).run(); } catch (e) { /* coluna já existe */ } }
  schemaPronto = true;
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

/* ---------- sessão: cookie assinado com HMAC da própria senha ---------- */
const enc = new TextEncoder();
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode('caixa-raquel:' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c]));
}
function iguais(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const DIAS_SESSAO = 90;
async function criarCookie(secret) {
  const exp = Date.now() + DIAS_SESSAO * 864e5;
  const v = `${exp}.${await hmac(secret, String(exp))}`;
  return `sessao=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DIAS_SESSAO * 86400}`;
}
async function sessaoValida(request, secret) {
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)sessao=([^;]+)/);
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return iguais(sig, await hmac(secret, exp));
}

/* ---------- validação ---------- */
const TXT = (v, max = 200) => (v == null ? null : String(v).slice(0, max));
const DATA = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const CENTS = v => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && n < 1e10 ? n : null; };
const ID = v => (/^[A-Za-z0-9-]{8,64}$/.test(String(v || '')) ? String(v) : null);

function limparLanc(b) {
  const l = {
    id: ID(b.id), data: DATA(b.data), tipo: ['entrada', 'saida', 'retirada'].includes(b.tipo) ? b.tipo : null,
    valor: CENTS(b.valor), categoria: TXT(b.categoria, 60), forma: TXT(b.forma, 20), descricao: TXT(b.descricao, 300),
    cliente: TXT(b.cliente, 120), origem: TXT(b.origem, 40), parte: TXT(b.parte, 20), atendimento_id: b.atendimento_id ? ID(b.atendimento_id) : null,
    horas: Number.isFinite(+b.horas) && +b.horas > 0 && +b.horas <= 24 ? +b.horas : null
  };
  if (!l.id || !l.data || !l.tipo || l.valor === null) return null;
  return l;
}
function limparAtend(b) {
  const a = {
    id: ID(b.id), cliente: TXT(b.cliente, 120), servico: TXT(b.servico, 60), origem: TXT(b.origem, 40),
    data_sessao: b.data_sessao ? DATA(b.data_sessao) : null, valor_total: CENTS(b.valor_total) ?? 0,
    status: ['agendado', 'concluido', 'cancelado'].includes(b.status) ? b.status : 'agendado', obs: TXT(b.obs, 300)
  };
  if (!a.id || !a.cliente) return null;
  return a;
}
const salvarLanc = (db, l) => db.prepare(
  `INSERT INTO lancamentos (id,data,tipo,valor,categoria,forma,descricao,cliente,origem,parte,atendimento_id,horas)
   VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
   ON CONFLICT(id) DO UPDATE SET data=?2,tipo=?3,valor=?4,categoria=?5,forma=?6,descricao=?7,cliente=?8,origem=?9,parte=?10,atendimento_id=?11,horas=?12`
).bind(l.id, l.data, l.tipo, l.valor, l.categoria, l.forma, l.descricao, l.cliente, l.origem, l.parte, l.atendimento_id, l.horas);
const salvarAtend = (db, a) => db.prepare(
  `INSERT INTO atendimentos (id,cliente,servico,origem,data_sessao,valor_total,status,obs)
   VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
   ON CONFLICT(id) DO UPDATE SET cliente=?2,servico=?3,origem=?4,data_sessao=?5,valor_total=?6,status=?7,obs=?8`
).bind(a.id, a.cliente, a.servico, a.origem, a.data_sessao, a.valor_total, a.status, a.obs);

/* ---------- rotas ---------- */
export async function onRequest({ request, env, params }) {
  const secret = env.APP_PASSWORD;
  if (!env.DB || !secret) return json({ erro: 'App não configurado: falta o banco (DB) ou a senha (APP_PASSWORD).' }, 500);
  const path = '/' + [].concat(params.path || []).join('/');
  const method = request.method;
  const body = async () => { try { return await request.json(); } catch { return {}; } };

  if (path === '/login' && method === 'POST') {
    const { senha } = await body();
    if (!iguais(String(senha || ''), secret)) {
      await new Promise(r => setTimeout(r, 1200));
      return json({ erro: 'Senha incorreta' }, 401);
    }
    return json({ ok: true }, 200, { 'set-cookie': await criarCookie(secret) });
  }
  if (path === '/logout' && method === 'POST') {
    return json({ ok: true }, 200, { 'set-cookie': 'sessao=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' });
  }
  if (!(await sessaoValida(request, secret))) return json({ erro: 'Faça login' }, 401);

  const db = env.DB;
  await garantirSchema(db);

  if (path === '/tudo' && method === 'GET') {
    const [l, a, c] = await db.batch([
      db.prepare('SELECT * FROM lancamentos ORDER BY data DESC, criado_em DESC'),
      db.prepare('SELECT * FROM atendimentos ORDER BY data_sessao ASC'),
      db.prepare('SELECT * FROM config')
    ]);
    const config = {};
    for (const r of c.results) { try { config[r.chave] = JSON.parse(r.valor); } catch { config[r.chave] = r.valor; } }
    return json({ lancamentos: l.results, atendimentos: a.results, config });
  }

  // grava vários de uma vez: { lancamentos:[], atendimentos:[] }
  if (path === '/salvar' && method === 'POST') {
    const b = await body();
    const stm = [];
    for (const x of [].concat(b.atendimentos || [])) { const a = limparAtend(x); if (!a) return json({ erro: 'Atendimento inválido' }, 400); stm.push(salvarAtend(db, a)); }
    for (const x of [].concat(b.lancamentos || [])) { const l = limparLanc(x); if (!l) return json({ erro: 'Lançamento inválido' }, 400); stm.push(salvarLanc(db, l)); }
    if (stm.length) await db.batch(stm);
    return json({ ok: true });
  }

  let m;
  if ((m = path.match(/^\/lancamentos\/([A-Za-z0-9-]+)$/)) && method === 'DELETE') {
    await db.prepare('DELETE FROM lancamentos WHERE id = ?').bind(m[1]).run();
    return json({ ok: true });
  }
  if ((m = path.match(/^\/atendimentos\/([A-Za-z0-9-]+)$/)) && method === 'DELETE') {
    await db.batch([
      db.prepare('DELETE FROM lancamentos WHERE atendimento_id = ?').bind(m[1]),
      db.prepare('DELETE FROM atendimentos WHERE id = ?').bind(m[1])
    ]);
    return json({ ok: true });
  }
  if (path === '/config' && method === 'PUT') {
    const b = await body();
    const permitidas = ['meta_mensal', 'custo_fixo_mensal', 'saldo_inicial', 'nome', 'calc'];
    const stm = Object.entries(b).filter(([k]) => permitidas.includes(k)).map(([k, v]) =>
      db.prepare('INSERT INTO config (chave, valor) VALUES (?1, ?2) ON CONFLICT(chave) DO UPDATE SET valor = ?2').bind(k, JSON.stringify(v)));
    if (stm.length) await db.batch(stm);
    return json({ ok: true });
  }
  return json({ erro: 'Não encontrado' }, 404);
}
