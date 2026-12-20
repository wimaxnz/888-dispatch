// Follows website parcels with 17TRACK and decides what each courier status means for us.
// Orders live in the dispatch state: o.track.watch (courier status) and o.review (thank-you email).
export const CARRIERS = { 'J&T Express': 100240, 'LBC Express': 100264, 'Ninja Van': 100126, 'Flash Express': 100480, '2GO Express': 100354, 'AP Cargo': 101075 };
export const REVIEW_LINK = 'https://search.google.com/local/writereview?placeid=ChIJR0GZdEoXlDMRjM5xZFSGwp8';
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const REVIEW_AFTER = DAY;

export const numbersOf = (o) => String(o.tracking ?? '').split(', ').filter(Boolean);
export const isWatched = (o) => o.source !== 'lazada' && o.status === 'shipped' && !!o.track?.url;
// Ask the courier again every 30 minutes; parcels that have gone quiet for 45 days are left alone.
export const needsCheck = (o, now) => isWatched(o) && now - (o.track.watch?.checkedAt ?? 0) >= 30 * MIN && now - (o.shippedAt ?? now) < 45 * DAY;
export const toRegister = (o) => numbersOf(o).filter((n) => !(o.track.watch?.registered ?? []).includes(n));

// One 17TRACK answer -> { status, sub, at, text, back }. "back" = it is returning or has returned to us:
// that can end as "Delivered" (to the sender), so it must never count as delivered to the family.
export function readTrack(info) {
  const s = info?.latest_status ?? {}, ev = info?.latest_event ?? {};
  const back = /^Exception_Return(ing|ed)$/.test(s.sub_status ?? '') || (info?.milestone ?? []).some((m) => ['Returning', 'Returned'].includes(m.key_stage) && (m.time_iso || m.time_utc));
  return { status: s.status ?? 'NotFound', sub: s.sub_status ?? '', at: ev.time_utc ?? ev.time_iso ?? null, text: String(ev.description ?? '').slice(0, 160), back };
}
const WORDS = { NotFound: 'No courier update yet', InfoReceived: 'Waiting for the courier', InTransit: 'On the way', AvailableForPickup: 'Ready for pickup at the courier branch',
  OutForDelivery: 'Out for delivery today', DeliveryFailure: 'Delivery attempt failed', Delivered: 'Delivered', Exception: 'Problem with the parcel', Expired: 'No courier update for a long time' };
export const trackWords = (t) => (t.back ? 'Coming back to us' : WORDS[t.status] ?? t.status);
const PROBLEM = new Set(['DeliveryFailure', 'Exception', 'Expired', 'AvailableForPickup']);

// All boxes together: delivered only when every box is; a problem in any box counts.
export function parcelState(o) {
  const all = numbersOf(o).map((n) => [n, o.track?.watch?.status?.[n]]);
  const bad = all.filter(([, t]) => t && (t.back || (PROBLEM.has(t.status) && t.sub !== 'Exception_Delayed')));
  return { delivered: all.length > 0 && all.every(([, t]) => t?.status === 'Delivered' && !t.back),
    problem: bad.map(([n, t]) => `${n}: ${trackWords(t)}${t.text ? ` (${t.text})` : ''}`).join('; '),
    key: bad.map(([n, t]) => `${n}:${t.back ? 'back' : t.status}`).join('|') };
}

// Every delivered website order is asked once, whoever the customer is: nobody is left out for being unhappy,
// and nothing is offered in return (Google's rules).
export const planReview = (o, now) => { if (o.source !== 'lazada' && o.shopifyId && !o.review) o.review = { state: 'waiting', due: now + REVIEW_AFTER }; };
export const reviewDue = (o, now) => o.status === 'delivered' && !!o.review && now >= o.review.due && now - o.review.due < 7 * DAY
  && (o.review.state === 'waiting' || (o.review.state === 'failed' && (o.review.tries ?? 1) < 3 && now - o.review.at > HOUR) || (o.review.state === 'sending' && (o.review.tries ?? 1) < 3 && now - o.review.at > HOUR));

export function reviewEmail({ first, orderId }) {
  const hi = first ? `Hi ${first},` : 'Hello,';
  const parts = [
    `Your order #${orderId} has been delivered. We hope your family loved it!`,
    'If you have a minute, would you share your experience on Google? We\'re a small shop, and it really helps other families find us.',
    'And if your family took a photo or video of opening the box, we\'d love to see it. Just reply to this email, or tag @888grocery on Instagram or @888grocery.ph on TikTok. We\'ll always ask you before we share it.',
    'If anything wasn\'t right, please reply and tell us, so we can fix it.',
  ];
  return { subject: 'How did we do? Your 888 Grocery order has arrived', hi, parts, link: REVIEW_LINK,
    text: `${hi}\n\n${parts[0]}\n\n${parts[1]}\n\nWrite a Google review: ${REVIEW_LINK}\n\n${parts[2]}\n\n${parts[3]}\n\nWarm wishes,\n888 Grocery\n888grocery.com\n` };
}
