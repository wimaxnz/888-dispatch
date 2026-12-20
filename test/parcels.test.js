import test from 'node:test';
import assert from 'node:assert/strict';
import { T, seed, call, ADMIN } from './local-server.mjs';
import { readTrack, reviewEmail } from '../src/parcels.js';
const A = (body) => call('/admin', { key: ADMIN, body }), N = 'JT0029852039781', N2 = 'JT0029852039782';
const track = (tracking = N) => A({ act: 'track', orderId: 'T-1', courier: 'J&T Express', tracking });
const J = (x, status = 200) => new Response(JSON.stringify(x), { status });
const mails = (re) => globalThis.__outside.filter((x) => x.url.includes('resend')).map((x) => JSON.parse(x.body)).filter((m) => re.test(m.subject));
const reviews = () => mails(/has been delivered/), calls17 = (p) => globalThis.__outside.filter((x) => x.url.includes('17track.net') && x.url.endsWith(p));
const state = () => T.dispatch_state[0].state, ord = () => state().orders.find((o) => o.id === 'T-1');
const tick = async () => { const r = await call('/tick', { key: undefined, body: { x: 1 }, cron: true }); assert.equal(r.status, 200); };
const st = (status, sub = '', milestone = []) => ({ latest_status: { status, sub_status: sub }, latest_event: { time_utc: '2026-12-22T05:00:00Z', description: 'x' }, milestone });
async function start({ key = true, email = 'buyer@example.com' } = {}) {
  await seed(); const w = { info: {}, registerError: null, mailOk: true };
  T.shopify_orders = [{ shopify_id: 1, payload: { email, customer: { first_name: 'Ana' } } }];
  T.app_secrets.push({ name: 'resend_api_key', value: 'fake' }, { name: 'cron_key', value: 'cron' }); if (key) T.app_secrets.push({ name: 'track17_key', value: 'k17' });
  globalThis.__reply = (u, b) => {
    if (u.includes('resend')) return w.mailOk ? J({ id: 'x' }) : J({ message: 'down' }, 500);
    if (!u.includes('17track.net')) return null;
    const items = JSON.parse(b);
    if (u.endsWith('register')) return w.registerError ? J({ code: 0, data: { accepted: [], rejected: items.map((i) => ({ number: i.number, error: w.registerError })) } }) : J({ code: 0, data: { accepted: items, rejected: [] } });
    return J({ code: 0, data: { accepted: items.filter((i) => w.info[i.number]).map((i) => ({ number: i.number, track_info: w.info[i.number] })), rejected: [] } });
  };
  return w;
}
const again = () => { ord().track.watch.checkedAt = 0; };
const later = () => { ord().review.due = Date.now() - 1000; };

test('parcel: followed, delivered by itself, then one delivered email soon after', async () => {
  const w = await start(); w.info[N] = st('InTransit'); await track(); await tick();
  assert.deepEqual(JSON.parse(calls17('register')[0].body)[0], { number: N, carrier: 100240, tag: 'T-1' });
  assert.equal(ord().track.watch.status[N].status, 'InTransit'); assert.equal(ord().status, 'shipped');
  await tick(); assert.equal(calls17('gettrackinfo').length, 1); // not asked again within 30 minutes
  w.info[N] = st('Delivered', 'Delivered_Other'); again(); await tick();
  assert.equal(calls17('register').length, 1); assert.equal(ord().status, 'delivered'); assert.equal(ord().review.state, 'waiting');
  assert.ok(ord().review.due - Date.now() > 3600e3); assert.equal(reviews().length, 0);
  later(); await tick(); await tick();
  assert.equal(reviews().length, 1); const [m] = reviews(); assert.deepEqual(m.to, ['buyer@example.com']); assert.match(m.html, /writereview\?placeid=ChIJ/); assert.equal(ord().review.state, 'sent');
});
test('parcel: two boxes wait for each other', async () => {
  const w = await start(); w.info[N] = st('Delivered'); w.info[N2] = st('InTransit'); await track(`${N}, ${N2}`); await tick();
  assert.equal(ord().status, 'shipped'); w.info[N2] = st('Delivered'); again(); await tick(); assert.equal(ord().status, 'delivered');
});
test('parcel: coming back to us is never "delivered", and the owner hears once', async () => {
  const w = await start(); T.dispatch_state[0].email = 'owner@example.com'; w.info[N] = st('Exception', 'Exception_Returning'); await track(); await tick(); again(); await tick();
  assert.equal(mails(/needs a look/).length, 1);
  w.info[N] = st('Delivered', 'Delivered_Other', [{ key_stage: 'Returned', time_utc: '2026-12-24T01:00:00Z' }]); again(); await tick();
  assert.equal(ord().status, 'shipped'); assert.equal(ord().review, undefined);
  assert.equal(readTrack(st('Delivered', '', [{ key_stage: 'Returned', time_iso: null, time_utc: null }])).back, false);
});
test('parcel: no 17TRACK key yet, nothing is called; Mark delivered still works and asks once', async () => {
  await start({ key: false }); await track(); await tick(); assert.equal(calls17('').length + calls17('register').length, 0);
  await A({ act: 'deliver', orderId: 'T-1' }); later(); await tick(); assert.equal(reviews().length, 1);
});
test('parcel: already registered is fine; a refused number is shown', async () => {
  const w = await start(); w.registerError = { code: -18019901, message: 'already' }; w.info[N] = st('InTransit'); await track(); await tick();
  assert.deepEqual(ord().track.watch.registered, [N]); assert.equal(ord().track.watch.error, null);
  const x = await start(); x.registerError = { code: -18019908, message: 'Your quotas have run out.' }; await track(); await tick(); assert.match(ord().track.watch.error, /quotas/);
});
test('thank-you: a customer asked before is not asked again; can be stopped; a failure is retried later', async () => {
  await start(); (T.sms_log ??= []).push({ to_number: 'buyer@example.com', kind: 'email', message: 'x', ok: true, ref: 'review-old' });
  await track(); await A({ act: 'deliver', orderId: 'T-1' }); later(); await tick(); assert.equal(reviews().length, 1); assert.doesNotMatch(reviews()[0].html, /writereview/); assert.match(reviews()[0].text, /outside of the box/);
  await start(); await track(); await A({ act: 'deliver', orderId: 'T-1' }); assert.equal((await A({ act: 'reviewSkip', orderId: 'T-1' })).result.ok, true); ord().review.due = 0; await tick(); assert.equal(reviews().length, 0);
  const w = await start(); await track(); await A({ act: 'deliver', orderId: 'T-1' }); later(); w.mailOk = false; await tick(); await tick(); assert.equal(reviews().length, 1); assert.equal(ord().review.state, 'failed');
  w.mailOk = true; ord().review.at = Date.now() - 2 * 3600e3; await tick(); assert.equal(reviews().length, 2); assert.equal(ord().review.state, 'sent');
});
test('arriving today: one email when out for delivery, asks for outside photos; retried if it fails', async () => {
  const heads = () => mails(/should arrive today/);
  const w = await start(); w.info[N] = st('InTransit'); await track(); await tick(); assert.equal(heads().length, 0);
  w.info[N] = st('OutForDelivery'); w.mailOk = false; again(); await tick(); assert.equal(ord().heads.state, 'failed');
  w.mailOk = true; again(); await tick(); again(); await tick(); assert.equal(heads().length, 2); assert.equal(ord().heads.state, 'sent');
  assert.match(heads()[1].text, /outside of the box/); assert.deepEqual(heads()[1].to, ['buyer@example.com']);
});
test('tracking email is short and asks for nothing', async () => {
  await start(); await track(); const [m] = mails(/on its way/); assert.match(m.text, /automatic message/); assert.doesNotMatch(m.text + m.html, /photo|video|review/i);
});
test('changing the tracking number follows the new parcel', async () => {
  const w = await start(); w.info[N] = st('InTransit'); await track(); await tick(); await track(N2); await tick();
  assert.deepEqual(ord().track.watch.registered, [N2]); assert.deepEqual(Object.keys(ord().track.watch.status), []);
});
