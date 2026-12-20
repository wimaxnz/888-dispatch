// Follows website parcels with 17TRACK and decides what each courier status means for us.
// Orders live in the dispatch state: o.track.watch (courier status) and o.review (delivered email), o.heads (arriving-today email).
export const CARRIERS = { 'J&T Express': 100240, 'LBC Express': 100264, 'Ninja Van': 100126, 'Flash Express': 100480, '2GO Express': 100354, 'AP Cargo': 101075 };
export const REVIEW_LINK = 'https://search.google.com/local/writereview?placeid=ChIJR0GZdEoXlDMRjM5xZFSGwp8';
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const REVIEW_AFTER = 2 * HOUR;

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

// "Arriving today" goes once per tracking number, when the courier says a box is out for delivery. A failed send is tried again twice.
export const headsDue = (o) => !!o.shopifyId && numbersOf(o).some((n) => { const t = o.track?.watch?.status?.[n]; return t?.status === 'OutForDelivery' && !t.back; })
  && (o.heads?.tracking !== o.tracking || (o.heads.state === 'failed' && o.heads.tries < 3));
export function headsEmail({ first, orderId, url, numbers = [] }) {
  const hi = first ? `Hi ${first},` : 'Hello,';
  const parts = [
    `Your order #${orderId} is out for delivery and should arrive today.`,
    'When it arrives, please ask your family to take a few photos of the outside of the box before opening it: all sides, and the label. No need to photograph the items inside.',
    'If the box looks damaged, reply to this email with the photos and we will help.',
  ];
  const auto = 'This is an automatic message from 888 Grocery.';
  return { subject: `Order #${orderId} should arrive today`,
    mail: { step: 2, title: 'Arriving today', hi, before: parts, auto, rows: [['Order', `#${orderId}`], ['Tracking number', numbers, true]], button: { url, label: 'Track your parcel' } },
    text: `${hi}\n\n${parts.join('\n\n')}\n\nTrack your parcel: ${url}\n\n${auto}\n` };
}

// Every delivered website order gets one "delivered" email. Each customer is asked for a Google review once, whoever they are:
// nobody is left out for being unhappy, and nothing is offered in return (Google's rules).
export const planReview = (o, now) => { if (o.source !== 'lazada' && o.shopifyId && !o.review) o.review = { state: 'waiting', due: now + REVIEW_AFTER }; };
export const reviewDue = (o, now) => o.status === 'delivered' && !!o.review && now >= o.review.due && now - o.review.due < 7 * DAY
  && (o.review.state === 'waiting' || (o.review.state === 'failed' && (o.review.tries ?? 1) < 3 && now - o.review.at > HOUR) || (o.review.state === 'sending' && (o.review.tries ?? 1) < 3 && now - o.review.at > HOUR));

export function reviewEmail({ first, orderId, ask = true }) {
  const hi = first ? `Hi ${first},` : 'Hello,';
  const open = `We're glad your order #${orderId} has been delivered. We hope your family loves it!`;
  const photo = 'Did your family take photos of the box when it arrived? Please reply and send them to us. The outside of the box is all we need.';
  const review = ask ? 'If you have a minute, a Google review really helps our small shop.' : '';
  const end = 'If anything wasn\'t right, please tell us so we can fix it.';
  const auto = 'This is an automatic message from 888 Grocery. Need help? Just reply.';
  return { subject: `Order #${orderId} has been delivered`,
    mail: { step: 3, title: 'Your order has been delivered', hi, before: [open, photo, ...(ask ? [review] : [])], auto, after: [end], button: ask ? { url: REVIEW_LINK, label: 'Write a Google review' } : null },
    text: `${hi}\n\n${open}\n\n${photo}\n\n${ask ? `${review}\nWrite a Google review: ${REVIEW_LINK}\n\n` : ''}${end}\n\n${auto}\n` };
}
