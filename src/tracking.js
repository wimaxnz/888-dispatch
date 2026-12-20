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

export function trackingEmail({ first, orderId, courier, numbers, url, changed }) {
  const many = numbers.length > 1, hi = first ? `Hi ${first},` : 'Hello,';
  const open = changed
    ? `Here is the correct tracking number for your order #${orderId}. Please use this one instead of the number we sent before. Sorry for the mix-up!`
    : `Good news: your order #${orderId} is on its way! The courier is ${courier}.`;
  const wait = 'It can take a day or so before the courier shows the first update, so please don\'t worry if nothing appears right away.';
  const photo = 'When the box arrives, we\'d love to see a photo or video of the big moment!';
  const end = 'If you have any questions, just reply to this email. Thank you for letting us be part of your family\'s day!';
  return {
    subject: changed ? `Correct tracking number for your 888 Grocery order #${orderId}` : `Your 888 Grocery order #${orderId} is on its way`,
    hi, open, wait, photo, end, label: many ? 'Your tracking numbers' : 'Your tracking number', numbers, courier, url,
    text: `${hi}\n\n${open}\n\n${many ? 'Your tracking numbers' : 'Your tracking number'} (${courier}): ${numbers.join(', ')}\nTrack your parcel: ${url}\n\n${wait}\n\n${photo}\n\n${end}\n\nWarm wishes,\n888 Grocery\n888grocery.com\n`,
  };
}

// Shopify answer -> which parts still need to be marked as shipped, and any shipment already made.
export function shopifyPlan(order, tracking) {
  const open = (order?.fulfillmentOrders?.nodes ?? []).filter((f) => ['OPEN', 'IN_PROGRESS'].includes(f.status)).map((f) => f.id);
  const made = (order?.fulfillments ?? []).filter((f) => f.status !== 'CANCELLED');
  const stale = made.filter((f) => (f.trackingInfo ?? []).map((t) => t.number).join(', ') !== tracking).map((f) => f.id);
  return { create: open, update: stale };
}
