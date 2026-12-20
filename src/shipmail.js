// The design of our automatic parcel emails (shipped, arriving today, delivered): logo, progress bar, details.
// Personal letters from the shop keep their own plain look, so customers can tell the two apart.
const LOGO = 'https://888grocery.com/cdn/shop/files/888-grocery-logo-green-on-dark.png?v=1795404725&width=500';
const STEPS = ['Shipped', 'Arriving today', 'Delivered'];
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const para = (x) => `<p style="margin:0 0 16px">${esc(x)}</p>`;
const bar = (step) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px"><tr>${STEPS.map((s, i) => {
  const on = i < step;
  return `<td width="33%" style="padding:0 3px;vertical-align:top"><div style="height:6px;line-height:6px;font-size:0;border-radius:3px;background:${on ? '#1f8a45' : '#e6dccb'}">&nbsp;</div><div style="padding-top:8px;font-size:12px;text-align:center;color:${on ? '#1a6e38' : '#7d7268'};font-weight:${i === step - 1 ? 'bold' : 'normal'}">${s}</div></td>`;
}).join('')}</tr></table>`;
const card = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#faf6f0;border:1px solid #e6dccb;border-radius:10px"><tr><td style="padding:6px 18px">${rows.map(([k, v, big], i) =>
  `<div style="padding:12px 0;${i ? 'border-top:1px solid #e6dccb' : ''}"><div style="font-size:12px;color:#6b625a">${esc(k)}</div><div style="padding-top:3px;font-weight:bold;font-size:${big ? 20 : 15}px;word-break:break-all">${[].concat(v).map(esc).join('<br>')}</div></div>`).join('')}</td></tr></table>`;

// step 1-3 · rows [label, value(s), big] · before / after: paragraphs around the button
export function shipMail({ step, title, hi, before = [], rows = [], button, after = [], auto }) {
  return `<div style="background:#efe8de;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2b2b2b">
  <table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden">
    <tr><td bgcolor="#4a2e1c" align="center" style="background:#4a2e1c;padding:22px 24px"><img src="${esc(LOGO)}" width="230" alt="888 Grocery" style="display:block;width:230px;max-width:80%;height:auto;border:0;color:#ffffff;font-size:22px;font-weight:bold"></td></tr>
    <tr><td style="padding:28px 24px 8px"><h1 style="margin:0 0 20px;font-size:23px;line-height:1.25;color:#4a2e1c;text-align:center">${esc(title)}</h1>
      ${bar(step)}${para(hi)}${before.map(para).join('')}${rows.length ? card(rows) : ''}
      ${button ? `<a href="${esc(button.url)}" style="display:block;margin:0 0 20px;padding:16px 20px;border-radius:10px;text-align:center;font-weight:bold;font-size:16px;text-decoration:none;background:#1a6e38;color:#ffffff">${esc(button.label)}</a>` : ''}
      ${after.map(para).join('')}</td></tr>
    <tr><td style="padding:16px 24px 22px;border-top:1px solid #e6dccb;font-size:12px;line-height:1.6;color:#6b625a;text-align:center">${esc(auto)}<br><a href="https://888grocery.com" style="color:#4a2e1c">888grocery.com</a></td></tr>
  </table></div>`;
}
