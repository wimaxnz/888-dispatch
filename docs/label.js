// A6 shipping label (100 x 150 mm) for 203 dpi thermal sticker printers such as the Officom ZJ9200.
// Drawn 800 x 1200 dots, pure black on white, so one picture works for Print and for the printer's phone app.
// Only the sender and the receiver are printed (owner's choice), plus "Box 1 of 3" when there is more than one box.
// Website orders only: Lazada orders use the J&T label from Lazada. The buyer's private note is never printed.
export const W = 800, H = 1200, M = 36;
const SENDER = { name: '888 Grocery', web: '888grocery.com', address: 'Santo Rosario, Masinloc, Zambales 2211', phone: '0945 702 3369' };
const FONT = 'Arial, Helvetica, sans-serif';

export function wrap(g, text, width) {
  const out = []; let line = '';
  for (let word of String(text ?? '').trim().split(/\s+/)) {
    while (g.measureText(word).width > width) { // one very long word: cut it so it never runs off the sticker
      let n = word.length - 1; while (n > 1 && g.measureText(word.slice(0, n)).width > width) n--;
      if (line) { out.push(line); line = ''; } out.push(word.slice(0, n)); word = word.slice(n);
    }
    const next = line ? line + ' ' + word : word;
    if (g.measureText(next).width > width && line) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line); return out;
}
// Biggest size that fits the space; always returns every line, never cuts an address short.
export function fit(g, text, width, height, max, min, weight = 700) {
  for (let s = max; ; s -= 2) {
    g.font = `${weight} ${s}px ${FONT}`; const lines = wrap(g, text, width);
    if (lines.length * s * 1.16 <= height || s <= min) return { s, lines };
  }
}
export function drawLabel(canvas, o, box, boxes) {
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d'), r = o.recipient || {}, IN = W - 2 * M;
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#000'; g.textBaseline = 'top';
  const put = (t, x, y, s, w = 700, align = 'left') => { g.font = `${w} ${s}px ${FONT}`; g.textAlign = align; g.fillText(t, x, y); g.textAlign = 'left'; };
  const rule = (y, h = 4) => g.fillRect(M, y, IN, h);
  const block = (t, y, height, max, min, weight) => { const f = fit(g, t, IN, height, max, min, weight); f.lines.forEach((l, i) => put(l, M, y + i * f.s * 1.16, f.s, weight)); return y + f.lines.length * f.s * 1.16; };

  put('FROM', M, 40, 30, 700); if (boxes > 1) put(`Box ${box} of ${boxes}`, W - M, 36, 40, 900, 'right');
  put(SENDER.name.toUpperCase(), M, 82, 64, 900); put(SENDER.web, M, 158, 40, 700);
  put(SENDER.address, M, 214, 32, 400); put(SENDER.phone, M, 256, 32, 400); rule(318, 6);

  put('TO', M, 350, 30, 700);
  let y = block(r.name || '', 396, 190, 80, 40, 900) + 18;
  put(r.phone || '', M, y, 56, 700); y += 92;
  const place = [r.city, r.province].filter(Boolean).join(', ');
  block([r.address, [place, r.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '), y, H - M - y, 58, 24, 700);
  return canvas;
}

const css = `#lbl888{position:fixed;inset:0;z-index:99;background:#f4efe8;color:#222;overflow:auto;padding:16px;font:16px/1.4 Arial,sans-serif}
#lbl888 .bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;max-width:560px;margin:0 auto 12px} #lbl888 button{font-size:16px;padding:11px 15px;border-radius:9px;border:1px solid #4a2e1c;background:#fff;color:#4a2e1c}
#lbl888 button.main{background:#4a2e1c;color:#fff} #lbl888 input{font-size:18px;width:64px;padding:8px;background:#fff;color:#222;border:1px solid #4a2e1c;border-radius:9px;color-scheme:light} #lbl888 .num{min-width:52px;font-weight:700} #lbl888 .num[aria-pressed=true]{background:#4a2e1c;color:#fff}
#lbl888 img{display:block;width:min(100%,360px);margin:0 auto 14px;border:1px solid #999;background:#fff}
@media print{@page{size:100mm 150mm;margin:0} html,body{margin:0!important;padding:0!important;background:#fff!important} body>*:not(#lbl888){display:none!important}
#lbl888{position:static;padding:0;background:#fff;overflow:visible} #lbl888 .bar{display:none} #lbl888 img{width:100mm;height:150mm;border:0;margin:0;break-after:page;break-inside:avoid} #lbl888 img:last-child{break-after:auto}}`;

export function openLabels(orders, say = alert) {
  document.getElementById('lbl888')?.remove();
  const el = document.createElement('div'); el.id = 'lbl888'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Shipping labels');
  el.innerHTML = `<style>${css}</style><div class="bar"><b>How many boxes${orders.length > 1 ? ' per order' : ''}?</b>
      ${[1, 2, 3].map((x) => `<button class="num" data-n="${x}">${x}</button>`).join('')}<label>More <input type="number" min="1" max="30" inputmode="numeric" aria-label="Number of boxes"></label></div>
    <div class="bar"><button class="main" data-l="print"></button><button data-l="share">Send to printer app</button><button data-l="close">Close</button></div><div data-l="out"></div>`;
  document.body.append(el);
  const out = el.querySelector('[data-l=out]'), n = el.querySelector('input'); let files = [], boxes = 1;
  const draw = () => {
    files = []; out.textContent = ''; const t = boxes * orders.length;
    el.querySelectorAll('[data-n]').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.n) === boxes));
    el.querySelector('[data-l=print]').textContent = `Print ${t} label${t > 1 ? 's' : ''}`;
    for (const o of orders) for (let b = 1; b <= boxes; b++) {
      const url = drawLabel(document.createElement('canvas'), o, b, boxes).toDataURL('image/png');
      const img = new Image(); img.src = url; img.alt = `Label for order ${o.id}, box ${b} of ${boxes}`; out.append(img);
      const bin = atob(url.split(',')[1]); files.push(new File([Uint8Array.from(bin, (c) => c.charCodeAt(0))], `888-label-${String(o.id).replace(/[^\w-]/g, '')}-box${b}.png`, { type: 'image/png' }));
    }
  };
  n.addEventListener('input', () => { boxes = Math.min(30, Math.max(1, Math.floor(Number(n.value)) || 1)); draw(); }); draw();
  el.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button'); if (!btn) return; ev.stopPropagation();
    if (btn.dataset.n) { boxes = Number(btn.dataset.n); n.value = ''; return draw(); }
    const k = btn.dataset.l;
    if (k === 'close') return el.remove();
    if (k === 'print') return window.print();
    if (navigator.canShare?.({ files })) { try { await navigator.share({ files }); } catch (e) { if (e.name !== 'AbortError') say('Could not open the share menu. Use Print.'); } return; }
    say('This device cannot share pictures. Use Print.');
  });
}
