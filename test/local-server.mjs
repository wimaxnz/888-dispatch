// Runs the REAL server/index.ts on this computer with an in-memory database. Nothing leaves the computer:
// texts and emails are only recorded. Run: node test/local-server.mjs  (http://localhost:8791)
import http from 'node:http';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Dispatcher } from '../src/engine.js';
import { config } from '../src/config.js';
import { buildCatalog } from '../src/catalog.js';
import { fromShopify, PAYOUT } from '../src/shopify.js';
import { snapshot } from '../src/store.js';

export const T = {};
const clone = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
class Q {
  constructor(t) { this.t = t; this.f = []; this.op = 'select'; }
  select(_c, o) { if (o?.head) this.head = true; return this; } insert(v) { this.op = 'insert'; this.v = v; return this; } update(v) { this.op = 'update'; this.v = v; return this; }
  upsert(v) { this.op = 'insert'; this.v = v; return this; } delete() { this.op = 'delete'; return this; }
  eq(k, v) { this.f.push((r) => r[k] === v); return this; } in(k, v) { this.f.push((r) => v.includes(r[k])); return this; }
  not(k, _op, v) { this.f.push((r) => (r[k] ?? null) !== v); return this; }
  gte(k, v) { this.f.push((r) => r[k] >= v); return this; } is(k, v) { this.f.push((r) => (r[k] ?? null) === v); return this; }
  order(k, o) { this.o = [k, o?.ascending === false ? -1 : 1]; return this; } limit(n) { this.n = n; return this; }
  single() { this.one = true; return this; } maybeSingle() { this.one = true; return this; }
  then(ok, bad) { return Promise.resolve().then(() => this.run()).then(ok, bad); }
  run() {
    const rows = (T[this.t] ??= []); let out;
    if (this.op === 'insert') {
      out = [this.v].flat().map((v) => ({ id: randomUUID(), created_at: new Date().toISOString(), at: new Date().toISOString(), ...(this.t === 'supplier_jobs' ? { status: 'sent' } : {}), ...clone(v) }));
      if (this.t === 'supplier_jobs' && out.some((n) => rows.some((r) => r.status === 'sent' && r.order_id === n.order_id && r.supplier_id === n.supplier_id))) return { data: null, error: { code: '23505' } };
      rows.push(...out);
    } else { out = rows.filter((r) => this.f.every((f) => f(r))); if (this.op === 'update') out.forEach((r) => Object.assign(r, clone(this.v))); if (this.op === 'delete') T[this.t] = rows.filter((r) => !out.includes(r)); }
    if (this.head) return { count: out.length, error: null };
    out = clone(out); if (this.o) out.sort((a, b) => (a[this.o[0]] > b[this.o[0]] ? 1 : -1) * this.o[1]); if (this.n) out = out.slice(0, this.n);
    return { data: this.one ? out[0] ?? null : out, error: null };
  }
}
globalThis.__db = { from: (t) => new Q(t), rpc: async () => ({ data: null, error: null }) };
globalThis.__outside = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => (/^http:\/\/(localhost|127\.0\.0\.1)/.test(String(u)) ? realFetch(u, o) : (globalThis.__outside.push({ url: String(u), body: String(o?.body ?? '') }), globalThis.__reply?.(String(u), String(o?.body ?? ''))) || (new Response('[{"status":"Queued"}]', { status: 200 })));
let handler; globalThis.Deno = { env: { get: () => 'x' }, serve: (h) => { handler = h; } };
registerHooks({ resolve(spec, ctx, next) {
  if (spec.startsWith('npm:@supabase')) return { url: 'data:text/javascript,export const createClient=()=>globalThis.__db', shortCircuit: true };
  if (ctx.parentURL?.endsWith('/server/index.ts') && spec.startsWith('./')) return next(new URL('../src/' + spec.slice(2), ctx.parentURL).href, ctx);
  return next(spec, ctx);
} });

export const ADMIN = 'local-admin-key', TOK = 'a'.repeat(40), TOK2 = 'b'.repeat(40);
export async function seed() {
  for (const k of Object.keys(T)) delete T[k]; globalThis.__outside.length = 0;
  const catalog = buildCatalog(), V = (t) => [...catalog.byVariant.values()].find((v) => v.title === t).variantId;
  const d = new Dispatcher({ packages: [...catalog.packs.values()], config: structuredClone(config), shops: [{ id: 'hub', name: '888 Hub', city: 'Manila', island: 'Luzon', lat: 14.6, lng: 120.98, hub: true, stock: {} }] });
  const items = [['Mega Sardines in Tomato Sauce 155g (10 pcs)', 1], ['Spam Luncheon Meat Classic 340g', 2], ['M.Y. San SkyFlakes Crackers 25g x 24', 1], ['Magnolia Queso de Bola 350g', 1]];
  const r = fromShopify({ id: 1, name: '#T-1', note: 'SECRET GIFT NOTE', shipping_address: { name: 'SECRET NAME', phone: '0917 555 0142', address1: 'SECRET STREET', city: 'Talisay City', province: 'Cebu', country_code: 'PH' }, billing_address: { country: 'New Zealand' },
    line_items: items.map(([t, q]) => ({ variant_id: Number(V(t)), title: t, quantity: q, price: '1' })) }, catalog, PAYOUT);
  d.packages.set(r.package.id, r.package); d.placeOrder({ ...r.order, paidAt: Date.now() });
  T.dispatch_state = [{ id: 1, version: 0, state: clone(snapshot(d, { manual: [], payments: [], seenShopify: [], payout: { ...PAYOUT } })) }];
  T.app_secrets = [{ name: 'admin_key', value: ADMIN }, { name: 'semaphore_api_key', value: 'fake' }];
  T.shop_catalog_cache = [{ id: 1, products: [...catalog.byVariant.values()].filter((v) => v.kind === 'item').map((v) => ({ title: v.title, product_type: 'Groceries', tags: [], images: [], variants: [{ id: Number(v.variantId), sku: '', price: String(v.price), title: 'Default Title' }] })) }];
  const sup = (id, name, tok) => ({ id, name, location: 'Masinloc', contact: '09171234567', active: true, link_token: tok, token_hash: createHash('sha256').update(tok).digest('hex'), created_at: id });
  T.suppliers = [sup('s1', 'Test Minimart', TOK), sup('s2', 'Other Shop', TOK2)];
  T.supplier_prices = [[0, 21.5], [1, 180], [2, 130]].map(([i, p]) => ({ supplier_id: 's1', variant_id: V(items[i][0]), price_php: p, updated_at: new Date().toISOString() })).concat([{ supplier_id: 's2', variant_id: V(items[3][0]), price_php: 300, updated_at: new Date().toISOString() }]);
  return { sku: items.map(([t]) => `v:${V(t)}`) };
}
await import(pathToFileURL(new URL('../server/index.ts', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')).href);
export const call = async (path, { key, body, cron } = {}) => { const res = await handler(new Request(`http://x/api${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(key ? { 'x-admin-key': key } : {}), ...(cron ? { 'x-cron-key': 'cron' } : {}) }, body: body ? JSON.stringify(body) : undefined })); return { status: res.status, ...(await res.json()) }; };
if (process.argv[1]?.endsWith('local-server.mjs')) {
  await seed(); T.shopify_orders = [{ shopify_id: 1, payload: { email: 'buyer@example.com', customer: { first_name: 'Ana' } } }]; T.app_secrets.push({ name: 'resend_api_key', value: 'fake' });
  http.createServer(async (q, s) => {
    const u = new URL(q.url, 'http://localhost:8791');
    if (/\.(html|css|png|js)$/.test(u.pathname)) { try { const f = readFileSync(new URL('../docs' + u.pathname, import.meta.url)); s.writeHead(200, { 'content-type': { html: 'text/html; charset=utf-8', css: 'text/css', png: 'image/png', js: 'text/javascript' }[u.pathname.split('.').pop()] }); return s.end(f); } catch { s.writeHead(404); return s.end(); } }
    let b = ''; for await (const c of q) b += c;
    const r = await handler(new Request('http://x/api' + u.pathname + u.search, { method: q.method, headers: q.headers, body: b || undefined }));
    s.writeHead(r.status, Object.fromEntries(r.headers)); s.end(Buffer.from(await r.arrayBuffer()));
  }).listen(8791, '127.0.0.1', () => console.log('http://localhost:8791'));
}
