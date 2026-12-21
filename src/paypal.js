// Sends the tracking number of a website order to its PayPal payment, so Seller Protection has it.
// PayPal does not email the customer (notify_buyer false): our own email already did.
// The payment is found by exact amount, currency and time. If that is not certain, nothing is sent.
import { numbersOf } from './parcels.js';
const MIN = 60000, DAY = 24 * 60 * MIN;
const CARRIERS = { 'J&T Express': 'JTEXPRESS_PH', '2GO Express': 'TWO_GO' }; // PayPal has no Philippine code for the others
export const SCOPES = { 'https://uri.paypal.com/services/shipping/trackers/readwrite': 'Tracking', 'https://uri.paypal.com/services/reporting/search/read': 'Transaction search' };
export const ALERT_AT = 6, GIVE_UP = 30;

export const missingScopes = (scope) => Object.entries(SCOPES).filter(([s]) => !String(scope ?? '').split(/\s+/).includes(s)).map(([, name]) => name);
export const paidWithPaypal = (p) => (p?.payment_gateway_names ?? []).some((g) => /paypal/i.test(g));

export const needsPaypal = (o, now) => {
  if (o.source === 'lazada' || !o.shopifyId || !o.track?.url || !['shipped', 'delivered'].includes(o.status) || !numbersOf(o).length) return false;
  if (now - (o.shippedAt ?? now) > 30 * DAY) return false;
  const pp = o.track.paypal;
  if (!pp || pp.tracking !== o.tracking) return true;
  return pp.state === 'waiting' && now >= (pp.nextAt ?? 0);
};
export const waitAfter = (tries) => (tries <= 1 ? 10 : tries === 2 ? 30 : 60) * MIN; // PayPal's list can be 3 hours behind

const cents = (x) => Math.round(Number(x) * 100);
// Shopify order -> what to look for in PayPal.
export function wanted(p) {
  const at = Date.parse(p?.processed_at ?? p?.created_at ?? ''), set = p?.total_price_set ?? {};
  const sums = [{ amount: p?.total_price, currency: p?.currency }, { amount: set.presentment_money?.amount, currency: set.presentment_money?.currency_code }]
    .filter((x) => cents(x.amount) > 0 && x.currency);
  return { at, sums, ok: Number.isFinite(at) && sums.length > 0 };
}
export function pickPayment(details, want) {
  const fits = (details ?? []).map((x) => x.transaction_info ?? {}).filter((t) => t.transaction_id && t.transaction_status === 'S' && /^T00/.test(t.transaction_event_code ?? '')
    && want.sums.some((s) => s.currency === t.transaction_amount?.currency_code && cents(s.amount) === cents(t.transaction_amount?.value)));
  const ids = (l) => [...new Set(l.map((t) => t.transaction_id))];
  let found = ids(fits);
  if (found.length > 1) found = ids(fits.filter((t) => Math.abs(Date.parse(String(t.transaction_initiation_date).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) - want.at) <= 2 * MIN));
  if (found.length === 1) return { id: found[0] };
  return { error: found.length || fits.length ? 'Two PayPal payments have this same amount.' : 'The payment does not show in PayPal yet.' };
}
export function trackerFor(txn, number, courier, status = 'SHIPPED') {
  const c = CARRIERS[courier];
  return { transaction_id: txn, tracking_number: number, status, carrier: c ?? 'OTHER', ...(c ? {} : { carrier_name_other: String(courier || 'Courier').slice(0, 64) }), notify_buyer: false };
}
