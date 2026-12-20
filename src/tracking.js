// Tracking numbers for website orders: what Janet types in the portal, checked and cleaned,
// and the email that tells the customer. Lazada orders get theirs from Lazada.
export const COURIERS = ['J&T Express', 'LBC Express', 'Ninja Van', 'Flash Express', '2GO Express', 'AP Cargo'];

// "jt 123-456, 789" -> ['JT123-456', '789']. One parcel can have one number, or one per box.
export function cleanTracking(body) {
  const courier = String(body.courier ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const numbers = [...new Set(String(body.tracking ?? '').split(/[,;\n]+/).map((x) => x.replace(/\s+/g, '').toUpperCase()).filter(Boolean))];
  const link = String(body.link ?? '').trim();
  if (courier.length < 2) return { ok: false, reason: 'Choose the courier first.' };
  if (!numbers.length) return { ok: false, reason: 'Type the tracking number first.' };
  if (numbers.length > 10) return { ok: false, reason: 'That is more than 10 tracking numbers. Please check them.' };
  const bad = numbers.find((n) => !/^[A-Z0-9-]{6,40}$/.test(n) || !/\d/.test(n));
  if (bad) return { ok: false, reason: `"${bad.slice(0, 30)}" does not look like a tracking number. Use only letters and numbers.` };
  if (link && !/^https:\/\/[^\s"'<>]{4,290}$/i.test(link)) return { ok: false, reason: 'The tracking link must start with https://' };
  return { ok: true, courier, numbers, tracking: numbers.join(', '), url: link || trackLink(courier, numbers) };
}

// J&T's own page opens with the number filled in. The others go through 17TRACK, which finds any courier's parcel.
function trackLink(courier, numbers) {
  if (courier === 'J&T Express') return `https://www.jtexpress.ph/trajectoryQuery?${numbers.length === 1 ? `waybillNo=${numbers[0]}&` : ''}flag=1`;
  return `https://t.17track.net/en#nums=${numbers.join(',')}`;
}

// Has this exact number already gone to the customer, or is it on its way right now?
export const alreadyEmailed = (o, tracking, now) => o.track?.email?.tracking === tracking
  && (o.track.email.state === 'sent' || (o.track.email.state === 'sending' && now - o.track.email.at < 60000));

// A plain system notice: the number, the button, nothing else. Photos and reviews are asked for in later emails (parcels.js).
export function trackingEmail({ first, orderId, courier, numbers, url, changed }) {
  const hi = first ? `Hi ${first},` : 'Hello,', label = numbers.length > 1 ? 'Tracking numbers' : 'Tracking number';
  const open = changed
    ? `Here is the correct tracking number for your order #${orderId}. Please ignore the one we sent before.`
    : `Just a heads-up: your order #${orderId} is on its way.`;
  const wait = 'The first update can take a day or so to show.';
  const auto = 'This is an automatic message from 888 Grocery. Need help? Just reply.';
  return {
    subject: changed ? `Correct tracking number for order #${orderId}` : `Order #${orderId} is on its way: tracking number`,
    hi, open, wait, auto, label, numbers, courier, url,
    mail: { step: 1, title: changed ? 'Your correct tracking number' : 'Your order is on its way', hi, before: [open], auto, after: [wait], button: { url, label: 'Track your parcel' },
      rows: [['Order', `#${orderId}`], ['Courier', courier], [label, numbers, true]] },
    text: `${hi}\n\n${open}\n\nCourier: ${courier}\n${label}: ${numbers.join(', ')}\nTrack your parcel: ${url}\n\n${wait}\n\n${auto}\n`,
  };
}

// Shopify answer -> which parts still need to be marked as shipped, and any shipment already made.
export function shopifyPlan(order, tracking) {
  const open = (order?.fulfillmentOrders?.nodes ?? []).filter((f) => ['OPEN', 'IN_PROGRESS'].includes(f.status)).map((f) => f.id);
  const made = (order?.fulfillments ?? []).filter((f) => f.status !== 'CANCELLED');
  const stale = made.filter((f) => (f.trackingInfo ?? []).map((t) => t.number).join(', ') !== tracking).map((f) => f.id);
  return { create: open, update: stale };
}
