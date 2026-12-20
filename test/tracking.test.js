import test from 'node:test';
import assert from 'node:assert/strict';
import { T, seed, call, ADMIN } from './local-server.mjs';
import { cleanTracking } from '../src/tracking.js';
const track = (x = {}) => call('/admin', { key: ADMIN, body: { act: 'track', orderId: 'T-1', courier: 'J&T Express', tracking: '820176191545', ...x } });
const J = (x, status = 200) => new Response(JSON.stringify(x), { status });
const mails = () => globalThis.__outside.filter((x) => x.url.includes('resend')).map((x) => JSON.parse(x.body));
const muts = (n) => globalThis.__outside.filter((x) => x.url.includes('myshopify') && x.body.includes(`mutation`) && x.body.includes(n)).map((x) => JSON.parse(x.body).variables);
async function start({ scope = true, mailOk = true } = {}) {
  await seed();
  T.shopify_orders = [{ shopify_id: 1, payload: { email: 'buyer@example.com', customer: { first_name: 'Ana' } } }];
  T.app_secrets.push({ name: 'resend_api_key', value: 'fake' }, { name: 'shopify_admin_token', value: 'fake' });
  const shop = { made: [], open: true, scope, mailOk };
  globalThis.__reply = (u, b) => {
    if (u.includes('resend')) return shop.mailOk ? J({ id: 'x' }) : J({ message: 'down' }, 500);
    if (!u.includes('myshopify')) return null;
    if (!shop.scope) return J({ errors: [{ message: 'Access denied for order field. Required access: `read_orders` access scope.' }] });
    const v = JSON.parse(b).variables;
    if (b.includes('fulfillmentCreate')) { shop.made = [{ id: 'f1', status: 'SUCCESS', trackingInfo: [{ number: v.f.trackingInfo.number }] }]; shop.open = false; return J({ data: { fulfillmentCreate: { fulfillment: { id: 'f1' }, userErrors: [] } } }); }
    if (b.includes('fulfillmentTrackingInfoUpdate')) { shop.made[0].trackingInfo = [{ number: v.t.number }]; return J({ data: { fulfillmentTrackingInfoUpdate: { fulfillment: { id: 'f1' }, userErrors: [] } } }); }
    return J({ data: { order: { fulfillments: shop.made, fulfillmentOrders: { nodes: [{ id: 'fo1', status: shop.open ? 'OPEN' : 'CLOSED' }] } } } });
  };
  return shop;
}
const order = (r) => r.view.orders.find((o) => o.id === 'T-1');

test('tracking: shipped, customer emailed once, Shopify updated silently', async () => {
  await start(); let r = await track();
  assert.equal(r.result.ok, true); assert.equal(r.result.emailed, true); assert.equal(r.result.shopify.ok, true);
  assert.equal(order(r).status, 'shipped'); assert.equal(order(r).tracking, '820176191545'); assert.equal(order(r).track.email.state, 'sent');
  const [m] = mails(); assert.deepEqual(m.to, ['buyer@example.com']); assert.deepEqual(m.bcc, ['888g2026@gmail.com']);
  assert.match(m.from, /hello@mail\.888grocery\.com/); assert.match(m.text, /Hi Ana/); assert.match(m.text, /820176191545/);
  assert.equal(muts('fulfillmentCreate')[0].f.notifyCustomer, false);
  r = await track(); // pressed again
  assert.equal(r.result.ok, true); assert.equal(mails().length, 1); assert.equal(muts('fulfillmentCreate').length, 1);
});
test('tracking: two presses at the same moment send one email', async () => {
  await start(); await Promise.all([track(), track()]); assert.equal(mails().length, 1);
});
test('tracking: a corrected number sends a correction and updates the same Shopify shipment', async () => {
  await start(); await track(); const r = await track({ tracking: '820176191999' });
  assert.equal(order(r).tracking, '820176191999'); assert.match(mails()[1].subject, /Correct tracking number/);
  assert.equal(muts('fulfillmentCreate').length, 1); assert.equal(muts('fulfillmentTrackingInfoUpdate').length, 1);
});
test('tracking: Shopify refusing does not stop the email', async () => {
  await start({ scope: false }); const r = await track();
  assert.equal(r.result.emailed, true); assert.equal(r.result.shopify.ok, false); assert.match(order(r).track.shopify.error, /not allowed/);
});
test('tracking: a failed email says so and can be sent again', async () => {
  const s = await start({ mailOk: false }); let r = await track();
  assert.equal(r.result.emailFailed, true); assert.equal(order(r).track.email.state, 'failed'); assert.equal(order(r).status, 'shipped');
  s.mailOk = true; r = await track(); assert.equal(r.result.emailed, true); assert.doesNotMatch(mails()[1].subject, /Correct/);
});
test('tracking: bad input changes nothing; needs the admin key', async () => {
  await start();
  for (const x of [{ tracking: '' }, { tracking: 'hello' }, { tracking: '<b>123456</b>' }, { courier: '' }, { link: 'javascript:alert(1)' }]) assert.equal((await track(x)).result.ok, false);
  assert.equal(mails().length, 0); assert.equal(order(await track({ tracking: '' })).status, 'assigned');
  assert.equal((await call('/admin', { key: 'wrong', body: { act: 'track', orderId: 'T-1' } })).status, 403);
});
test('tracking: one number per box', () => {
  const t = cleanTracking({ courier: 'LBC', tracking: ' 8201 7619 1545, jt-0001234 ' });
  assert.deepEqual(t.numbers, ['820176191545', 'JT-0001234']); assert.match(t.url, /nums=820176191545,JT-0001234/);
});
