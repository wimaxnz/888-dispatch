// Forwarding an order from the 888 hub to a supplier. The supplier packs items and sends the box to 888
// (Janet), who labels and ships it. A supplier is NOT a partner shop: nothing is offered automatically, and
// they never see the customer's name, phone, address, gift note or our selling prices.
export const variantOf = (sku) => (String(sku).startsWith('v:') ? String(sku).slice(2) : null);
export const OPEN = ['sent', 'confirmed', 'packed']; // these jobs hold their items
const holds = (job, sku) => OPEN.includes(job.status) && job.items.some((i) => i.sku === sku && i.have !== false);

// What the order still needs, with who already has each item. `singles` = singleItems(), `need` = engine need().
export function forwardLines(need, singles, jobs) {
  const byV = new Map(singles.map((i) => [i.variantId, i]));
  return need.map((n) => {
    const v = variantOf(n.sku), s = v ? byV.get(v) : null, job = jobs.find((j) => holds(j, n.sku));
    return { sku: n.sku, variantId: s ? v : null, name: n.name, qty: n.qty, pcs: s?.pcs ?? 1, unit: s?.unit ?? null, heldBy: job?.supplier_id ?? null,
      refusedBy: [...new Set(jobs.filter((j) => j.items.some((i) => i.sku === n.sku && i.have === false)).map((j) => j.supplier_id))] };
  });
}

// Items for a new job at the supplier's price right now. Returns { items } or { error }.
export function planJob(lines, skus, prices) {
  const want = [...new Set((Array.isArray(skus) ? skus : []).map(String))];
  if (!want.length) return { error: 'Pick at least one item.' };
  const items = [];
  for (const sku of want) {
    const l = lines.find((x) => x.sku === sku);
    if (!l) return { error: 'This order has changed. Refresh and try again.' };
    if (l.heldBy) return { error: `${l.name} is already with a supplier.` };
    const price = l.variantId ? prices.get(l.variantId) : null;
    if (price == null) return { error: `${l.name}: this supplier has no price for it.` };
    // Suppliers price ONE piece, so a "(10 pcs)" listing means 10 pieces.
    items.push({ sku, name: l.unit ? l.unit.replace(/^1 (piece|whole pack): /, '') : l.name, pack: /^1 whole pack/.test(l.unit ?? ''), pieces: l.qty * l.pcs, price, have: null });
  }
  return { items };
}
export const jobTotal = (items) => Math.round(items.filter((i) => i.have !== false).reduce((t, i) => t + i.price * i.pieces, 0) * 100) / 100;

// The supplier's answer: yes or no for every item. All "no" = declined.
export function answerJob(job, have) {
  if (job.status !== 'sent') return { error: 'This order was already answered or cancelled.' };
  if (!have || job.items.some((i) => typeof have[i.sku] !== 'boolean')) return { error: 'Please answer Yes or No for every item.' };
  const items = job.items.map((i) => ({ ...i, have: have[i.sku] }));
  return { items, status: items.some((i) => i.have) ? 'confirmed' : 'declined' };
}

// Only these fields ever reach a supplier.
export function supplierJob(job, order) {
  const closed = !order || order.status === 'cancelled' ? 'cancelled' : ['shipped', 'delivered'].includes(order.status) ? 'done' : null;
  return {
    id: job.id, order: job.order_id, at: job.created_at, deadline: job.deadline, note: job.note ?? '', status: closed === 'cancelled' && job.status !== 'packed' ? 'cancelled' : job.status, closed: !!closed,
    items: job.items.map((i) => ({ sku: i.sku, name: i.name, pack: !!i.pack, pieces: i.pieces, price: i.price, have: i.have })), total: jobTotal(job.items),
  };
}
