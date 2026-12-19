import test from 'node:test';
import assert from 'node:assert/strict';
import { T, seed, call, ADMIN, TOK, TOK2 } from './local-server.mjs';
const A = (body) => call('/sadmin', { key: ADMIN, body }), S = (body, t = TOK) => call('/supplier', { body: { t, ...body } });
const fwd = (skus, supplierId = 's1') => A({ act: 'forward', orderId: 'T-1', supplierId, skus });

test('forward, answer, pack: full path', async () => {
  const { sku } = await seed();
  let f = await call('/sadmin?forward=T-1', { key: ADMIN });
  assert.equal(f.canForward, true); assert.equal(f.lines.length, 4);
  let r = await fwd(sku.slice(0, 3)); assert.equal(r.ok, true, r.error); assert.equal(r.sms, 'sent');
  const sardines = T.supplier_jobs[0].items.find((i) => i.sku === sku[0]);
  assert.deepEqual([sardines.pieces, sardines.price], [10, 21.5]);
  T.supplier_prices[0].price_php = 99; // later price changes don't touch the job
  const p = await call('/supplier?t=' + TOK); const j = p.jobs[0];
  assert.equal(j.items.find((i) => i.sku === sku[0]).price, 21.5); assert.equal(j.total, 21.5 * 10 + 360 + 130);
  assert.equal((await S({ act: 'jobPacked', jobId: j.id })).status, 409);
  assert.equal((await S({ act: 'jobAnswer', jobId: j.id, have: { [sku[0]]: true } })).status, 400);
  r = await S({ act: 'jobAnswer', jobId: j.id, have: { [sku[0]]: true, [sku[1]]: false, [sku[2]]: true } });
  assert.equal(r.jobs[0].status, 'confirmed'); assert.equal(r.jobs[0].total, 345);
  f = await call('/sadmin?forward=T-1', { key: ADMIN });
  assert.deepEqual(f.lines.map((l) => !!l.heldBy), [true, false, true, false]); // the missing item is free again
  assert.deepEqual(f.lines[1].refusedBy, ['s1']); // but not offered to the same supplier
  assert.equal((await S({ act: 'jobPacked', jobId: j.id })).jobs[0].status, 'packed');
  assert.equal((await A({ act: 'cancelForward', jobId: j.id })).status, 409);
});
test('a supplier never receives customer details, gift note or selling prices', async () => {
  const { sku } = await seed(); await fwd(sku.slice(0, 3));
  const seen = JSON.stringify(await call('/supplier?t=' + TOK)) + JSON.stringify(T.supplier_jobs) + JSON.stringify(globalThis.__outside);
  assert.doesNotMatch(seen, /SECRET|0917 ?555|Talisay|sellPrice/);
});
test('refuses: double send, no price, wrong key, other supplier, cancelled order', async () => {
  const { sku } = await seed();
  assert.equal((await fwd([sku[3]])).status, 400);
  assert.equal((await fwd([])).status, 400);
  assert.equal((await fwd([sku[0]])).ok, true);
  assert.equal((await fwd([sku[0]])).status, 400);
  assert.equal((await fwd([sku[1]])).status, 409);
  assert.equal((await fwd([sku[3]], 's2')).ok, true); // a second supplier can take the rest
  assert.equal((await call('/sadmin', { key: 'nope', body: { act: 'forward' } })).status, 403);
  const id = T.supplier_jobs[0].id;
  assert.equal((await S({ act: 'jobAnswer', jobId: id, have: { [sku[0]]: true } }, TOK2)).status, 400);
  T.dispatch_state[0].state.orders.find((o) => o.id === 'T-1').status = 'cancelled';
  assert.equal((await S({ act: 'jobAnswer', jobId: id, have: { [sku[0]]: true } })).status, 409);
  assert.equal((await call('/supplier?t=' + TOK)).jobs[0].status, 'cancelled');
});
test('cancel frees the items; all "no" is a decline; price list still saves', async () => {
  const { sku } = await seed(); await fwd([sku[0]]);
  let r = await A({ act: 'cancelForward', jobId: T.supplier_jobs[0].id }); assert.equal(r.forward.lines[0].heldBy, null);
  await fwd([sku[0]]);
  r = await S({ act: 'jobAnswer', jobId: T.supplier_jobs[1].id, have: { [sku[0]]: false } }); assert.equal(r.ok, true, r.error);
  assert.equal(T.supplier_jobs[1].status, 'declined');
  r = await S({ prices: [{ variantId: sku[1].slice(2), price: 185 }], confirm: true }); assert.equal(r.saved, 1);
});
