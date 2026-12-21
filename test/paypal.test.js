import test from 'node:test';
import assert from 'node:assert/strict';
import { T, seed, call, ADMIN } from './local-server.mjs';
import { pickPayment, wanted, trackerFor, missingScopes } from '../src/paypal.js';
const J = (x, status = 200) => new Response(x === null ? null : JSON.stringify(x), { status });
const ID = 'A'.repeat(80), SEC = 'E'.repeat(80), ALL = 'openid https://uri.paypal.com/services/shipping/trackers/readwrite https://uri.paypal.com/services/reporting/search/read';
const AT = '2026-12-20T02:34:14+08:00';
const pay = (id, value = '8426.73', at = '2026-12-19T18:34:13+0000', x = {}) => ({ transaction_info: { transaction_id: id, transaction_status: 'S', transaction_event_code: 'T0006', transaction_initiation_date: at, transaction_amount: { currency_code: 'PHP', value }, ...x } });
const payload = (x = {}) => ({ email: 'buyer@example.com', customer: { first_name: 'Ana' }, payment_gateway_names: ['paypal'], total_price: '8426.73', currency: 'PHP', processed_at: AT, ...x });
async function start({ key = true, scope = ALL, order } = {}) {
  await seed(); T.shopify_orders = [{ shopify_id: 1, payload: payload(order) }];
  T.app_secrets.push({ name: 'resend_api_key', value: 'fake' }, { name: 'shopify_admin_token', value: 'fake' }, { name: 'cron_key', value: 'cron' });
  if (key) T.app_secrets.push({ name: 'paypal_client_id', value: ID }, { name: 'paypal_client_secret', value: SEC });
  const pp = { scope, list: [pay('TXN1')], trackers: [], login: 200, deny: false };
  globalThis.__reply = (u, b) => {
    if (u.includes('resend')) return J({ id: 'x' });
    if (u.includes('myshopify')) return J({ errors: [{ message: 'Access denied' }] });
    if (!u.includes('paypal.com')) return null;
    if (u.includes('oauth2')) return pp.login === 200 ? J({ access_token: 'tok', scope: pp.scope }) : J({}, pp.login);
    if (pp.deny) return J({ name: 'NOT_AUTHORIZED' }, 403);
    if (u.includes('reporting')) return J({ transaction_details: pp.list });
    if (u.includes('transaction_id=')) return J({ trackers: pp.trackers });
    const d = JSON.parse(b);
    if (d.trackers) { pp.trackers.push(...d.trackers); return J({ tracker_identifiers: d.trackers }); }
    pp.trackers.find((t) => t.tracking_number === d.tracking_number).status = d.status; return J(null, 204);
  };
  return pp;
}
const track = (n = 'JT0001112223') => call('/admin', { key: ADMIN, body: { act: 'track', orderId: 'T-1', courier: 'J&T Express', tracking: n } });
const tick = () => call('/tick', { cron: true, body: {} });
const order = async () => (await call('/admin', { key: ADMIN })).orders.find((o) => o.id === 'T-1');
const posts = () => globalThis.__outside.filter((x) => x.url.endsWith('/v1/shipping/trackers') && x.body).map((x) => JSON.parse(x.body));
const later = async (min, fn) => { const real = Date.now; Date.now = () => real() + min * 60000; try { return await fn(); } finally { Date.now = real; } };

test('paypal: the number goes to the right payment once, and PayPal does not email the customer', async () => {
  await start(); await track(); await tick(); await later(120, tick);
  assert.equal(posts().length, 1);
  assert.deepEqual(posts()[0].trackers, [{ transaction_id: 'TXN1', tracking_number: 'JT0001112223', status: 'SHIPPED', carrier: 'JTEXPRESS_PH', notify_buyer: false }]);
  assert.equal((await order()).track.paypal.state, 'ok');
});
test('paypal: a number added by hand is not added twice', async () => {
  const pp = await start(); pp.trackers = [{ tracking_number: 'JT0001112223', status: 'SHIPPED' }];
  await track(); await tick(); assert.equal(posts().length, 0); assert.equal((await order()).track.paypal.state, 'ok');
});
test('paypal: a corrected number is added and our old one cancelled', async () => {
  const pp = await start(); await track(); await tick(); await track('JT0009998887'); await tick();
  assert.deepEqual(pp.trackers.map((t) => [t.tracking_number, t.status]), [['JT0001112223', 'CANCELLED'], ['JT0009998887', 'SHIPPED']]);
});
test('paypal: payment not listed yet, tried again later', async () => {
  const pp = await start(); pp.list = []; await track(); await tick(); await tick();
  assert.equal(posts().length, 0); assert.match((await order()).track.paypal.error, /does not show/); assert.equal((await order()).track.paypal.tries, 1);
  pp.list = [pay('TXN1')]; await later(11, tick); assert.equal(posts().length, 1);
});
test('paypal: no key means nothing is sent; other payment methods are skipped', async () => {
  await start({ key: false }); await track(); await tick(); assert.equal(globalThis.__outside.filter((x) => x.url.includes('paypal')).length, 0);
  await start({ order: { payment_gateway_names: ['gift_card'] } }); await track(); await tick(); assert.equal(posts().length, 0); assert.equal((await order()).track.paypal.state, 'skip');
});
test('paypal: missing permission is explained, and stops in the end with one alert', async () => {
  const pp = await start(); pp.deny = true; T.dispatch_state[0].email = 'owner@example.com'; await track();
  for (let i = 0; i < 40; i++) await later(i * 61, tick);
  const o = await order(); assert.equal(o.track.paypal.state, 'failed'); assert.match(o.track.paypal.error, /permission/);
  assert.equal(globalThis.__outside.filter((x) => x.url.includes('resend') && /not in PayPal yet/.test(x.body)).length, 1);
});
test('paypal key: checked before saving, never shown again, needs the admin key', async () => {
  const pp = await start({ key: false }), save = (x = {}, key = ADMIN) => call('/admin', { key, body: { act: 'paypalKey', clientId: ID, secret: SEC, ...x } });
  assert.equal((await save({}, 'wrong')).status, 403); assert.equal((await save({ secret: 'short' })).result.ok, false);
  pp.login = 401; assert.match((await save()).result.reason, /Live tab/); assert.equal(T.app_secrets.some((x) => x.name.startsWith('paypal')), false);
  pp.login = 200; pp.scope = 'openid'; assert.deepEqual((await save()).result.missing, ['Tracking', 'Transaction search']);
  pp.scope = ALL; const r = await save(); assert.deepEqual(r.result, { ok: true, missing: [] });
  assert.equal(JSON.stringify([r, T.dispatch_state, T.event_log]).includes(SEC), false);
  await call('/admin', { key: ADMIN, body: { act: 'paypalOff' } }); assert.equal(T.app_secrets.some((x) => x.name.startsWith('paypal')), false);
});
test('paypal: picks a payment only when it is certain', () => {
  const w = wanted(payload());
  assert.equal(pickPayment([pay('A'), pay('B', '100.00')], w).id, 'A');
  assert.equal(pickPayment([pay('A'), pay('B', '8426.73', '2026-12-19T18:50:00+0000')], w).id, 'A');
  assert.match(pickPayment([pay('A'), pay('B')], w).error, /Two/);
  assert.match(pickPayment([pay('A', '-8426.73'), pay('B', '8426.73', undefined, { transaction_status: 'P' })], w).error, /not show/);
  assert.equal(trackerFor('T', 'N1', 'LBC Express').carrier_name_other, 'LBC Express');
  assert.deepEqual(missingScopes(ALL), []);
});
