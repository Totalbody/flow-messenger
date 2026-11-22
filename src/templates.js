// One shared email layout; each message only supplies words and a details card.
// Tables + inline styles so it renders the same in Gmail, Outlook and Apple Mail.

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function shade(hex, amt) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  const n = parseInt(m ? m[1] : "1f6f55", 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt)));
  return "#" + [n >> 16, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, "0")).join("");
}

const FONTS = { serif: "Georgia,'Times New Roman',serif", sans: "Arial,Helvetica,sans-serif" };

// d: { clinic, firstName, when, practitioner, location, parking, cta: {text,url} }
export const MESSAGES = {
  welcome: (d) => ({
    subject: `Welcome to ${d.clinic}, ${d.firstName}`,
    preheader: "Everything you need for your first visit",
    heading: `Welcome, ${d.firstName}`,
    paras: [
      `We're looking forward to meeting you on <b>${esc(d.when)}</b>${d.practitioner ? ` with ${esc(d.practitioner)}` : ""}.`,
      "Please arrive 5 minutes early and wear clothes you can move in.",
    ],
    card: [["When", d.when], ["With", d.practitioner], ["Where", d.location], ["Parking", d.parking]],
  }),
  confirmation: (d) => ({
    subject: `You're booked in, ${d.firstName}`,
    preheader: d.when,
    heading: "You're booked in",
    paras: [`Thanks ${esc(d.firstName)}, your appointment is confirmed.`],
    card: [["When", d.when], ["With", d.practitioner], ["Where", d.location]],
  }),
  reminder: (d) => ({
    subject: `See you tomorrow, ${d.firstName}`,
    preheader: `Tomorrow: ${d.when}`,
    heading: "See you tomorrow",
    paras: ["Just a reminder about your appointment. If you can't make it, please let us know so someone else can have the time."],
    card: [["When", d.when], ["With", d.practitioner], ["Where", d.location]],
  }),
};

export function renderEmail(kind, data, brand) {
  const m = MESSAGES[kind](data);
  const c = /^#[0-9a-f]{6}$/i.test(brand.colour || "") ? brand.colour : "#1f6f55";
  const deep = shade(c, -0.3), soft = shade(c, 0.9);
  const hf = FONTS[brand.font] || FONTS.serif;
  const clinic = esc(data.clinic);
  const initial = esc((data.clinic || "C").trim()[0]);
  const mark = (dark) => brand.logo
    ? `<img src="${esc(brand.logo)}" alt="${clinic}" height="40" style="display:block;height:40px;width:auto;border:0">`
    : `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="width:34px;height:34px;border-radius:9px;background:${dark ? "#ffffff" : c};color:${dark ? c : "#ffffff"};font:700 17px ${hf};text-align:center">${initial}</td><td style="padding-left:10px;font:700 17px ${hf};color:${dark ? "#ffffff" : deep}">${clinic}</td></tr></table>`;
  const header = brand.header === "light"
    ? `<tr><td style="background:#ffffff;padding:22px 28px;border-bottom:3px solid ${c}">${mark(false)}</td></tr>`
    : brand.header === "banner"
      ? `<tr><td style="background:${c};background-image:linear-gradient(135deg,${c},${deep});padding:26px 28px 70px">${mark(true)}</td></tr>`
      : `<tr><td style="background:${c};padding:22px 28px">${mark(true)}</td></tr>`;
  const lift = brand.header === "banner" ? "margin-top:-48px;" : "";
  const rows = m.card.filter(([, v]) => v);
  const card = rows.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${soft};border-radius:10px;margin:18px 0">${rows.map(([k, v]) => `<tr><td style="padding:10px 16px;font:600 13px Arial,sans-serif;color:${deep};width:90px;vertical-align:top">${k}</td><td style="padding:10px 16px;font:14px Arial,sans-serif;color:#1f2a26">${esc(v)}</td></tr>`).join("")}</table>` : "";
  const cta = data.cta?.url ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 6px"><tr><td style="background:${c};border-radius:9px"><a href="${esc(data.cta.url)}" style="display:inline-block;padding:13px 26px;font:600 15px Arial,sans-serif;color:#ffffff;text-decoration:none">${esc(data.cta.text)}</a></td></tr></table>` : "";
  const foot = [clinic && `<b style="color:#34433d">${clinic}</b>`, esc(brand.address), esc(brand.phone)].filter(Boolean).join(" · ");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(m.subject)}</title></head>
<body style="margin:0;background:#f3f5f4;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(m.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f4"><tr><td align="center" style="padding:0 0 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">${header}
<tr><td style="padding:0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${lift}background:#ffffff;border-radius:12px"><tr><td style="padding:28px">
<h1 style="margin:0 0 14px;font:700 26px/1.2 ${hf};color:#16231e">${esc(m.heading)}</h1>
${m.paras.map((p) => `<p style="margin:0 0 12px;font:15px/1.6 Arial,sans-serif;color:#34433d">${p}</p>`).join("")}
${card}${cta}
</td></tr></table></td></tr>
<tr><td style="padding:20px 28px;font:12px/1.6 Arial,sans-serif;color:#6b7a74;text-align:center">${foot}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [m.heading, "", ...m.paras.map((p) => p.replace(/<[^>]+>/g, "")), "", ...rows.map(([k, v]) => `${k}: ${v}`), data.cta?.url ? `\n${data.cta.text}: ${data.cta.url}` : ""].join("\n");
  return { subject: m.subject, html, text };
}
