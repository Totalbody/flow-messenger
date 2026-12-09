// One email layout, built from a message's blocks and the clinic's branding.
// Tables + inline styles so it reads the same in Gmail, Outlook and Apple Mail.
// Everything a clinic or a patient typed is escaped here; nothing else is.
import { cleanUrl } from "./messages.js";
import { fontStack, fontLink } from "./fonts.js";
import { localDay, addDays } from "./time.js";
import { clickUrl, openUrl, scoreUrl } from "./track.js";
import { money } from "./receipt.js";

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const unesc = (s) => String(s).replace(/&(amp|lt|gt|quot|#39);/g, (m, k) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" }[k]));

const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : d);
export function shade(h, amt) {
  const n = parseInt(hex(h, "#1f6f55").slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt)));
  return "#" + [n >> 16, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, "0")).join("");
}
function lum(h) {
  const n = parseInt(hex(h, "#ffffff").slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
// White words on a dark colour, dark words on a light one.
export const onColour = (bg) => (lum(bg) > 0.4 ? "#16231e" : "#ffffff");

export function youtubeId(url) {
  const m = /(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(String(url || ""));
  return m ? m[1] : null;
}

// The words {tags} stand for, for one patient, one visit, at one moment.
const longDate = (iso, tz) => (iso ? new Intl.DateTimeFormat("en-NZ", { timeZone: tz, day: "numeric", month: "long", year: "numeric" }).format(new Date(iso)) : "");

export function tagValues(data, brand, now = new Date()) {
  const tz = data.tz || "Pacific/Auckland";
  const rc = data.receipt || null;
  const start = data.startsAt ? new Date(data.startsAt) : null;
  const day = start ? new Intl.DateTimeFormat("en-NZ", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(start).replace(",", "") : "";
  const time = start ? new Intl.DateTimeFormat("en-NZ", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).format(start).replace(/\s/g, "").toLowerCase() : "";
  let rel = day ? `on ${day}` : "soon";
  if (start) {
    const d = localDay(start, tz), today = localDay(now, tz);
    if (d === today) rel = "today"; else if (d === addDays(today, 1)) rel = "tomorrow";
  }
  return {
    first_name: data.firstName || "there", last_name: data.lastName || "",
    clinic: brand.displayName || data.clinic || "",
    when: data.when || (day ? `${day} at ${time}` : ""), date: day, time, day: rel,
    practitioner: data.practitioner || "", appointment_type: data.appointmentType || "",
    location: data.location || "", booking_url: data.bookingUrl || brand.bookingUrl || brand.website || "",
    clinic_booking_url: brand.bookingUrl || brand.website || "",
    review_url: data.reviewUrl || brand.reviewUrl || "", website: brand.website || "", phone: data.phone || brand.phone || "",
    invoice_number: rc?.number || "", amount: rc ? money(rc.total, rc.currency) : "", paid_date: longDate(rc?.paidAt || (rc?.issueDate ? rc.issueDate + "T00:00:00Z" : ""), rc?.paidAt ? tz : "UTC"),
  };
}

// The lines of a receipt, for the email block, its plain text and the PDF.
export function receiptLines(rc, vals = {}, brand = {}) {
  if (!rc) return null;
  const m = (n) => money(n, rc.currency);
  const sums = rc.tax > 0
    ? [[`Subtotal (excl. ${rc.taxName})`, m(rc.subtotal)], [rc.taxName, m(rc.tax)], ["Total paid", m(rc.total)]]
    : [["Total paid", m(rc.total)]];
  const visit = [rc.visit ? vals.when || "" : "", rc.appointmentType || ""].filter(Boolean).join(" · ");
  const facts = [["Patient", rc.patient], ["Billed to", rc.billedTo], ["Practitioner", [rc.practitioner, rc.designation].filter(Boolean).join(", ")], ["Visit", visit]].filter(([, v]) => v);
  const reg = rc.business?.registration || brand.taxNumber || "";
  const from = [rc.business?.name || vals.clinic, rc.business?.address || brand.address, reg].filter(Boolean);
  return { items: rc.items.map((i) => [i.qty > 1 ? `${i.name} × ${i.qty}` : i.name, m(i.total)]), sums, facts, from, reg };
}
// The appointment details panel: what, when, where, and the location's own notes.
const detailRows = (vals, data, b = {}) => [["When", vals.when], [b.headings?.practitioner || "With", vals.practitioner], ["Type", b.type ? vals.appointment_type : ""],
  [b.headings?.location || "Where", vals.location], [b.headings?.parking || "Parking", data.parking], [b.headings?.access || "Getting in", data.access]].filter(([, v]) => v);
export const fillPlain = (s, vals) => String(s ?? "").replace(/\{([a-z_]+)\}/g, (m, k) => (k in vals ? vals[k] : m));

// Clinic text with **bold**, *italic* and [links](https://…). Escaped first;
// patient values go in last so a name can never become formatting or a link.
function inline(raw, vals, link, linkColour) {
  let h = esc(raw);
  h = h.replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,1000})\)/g, (m, text, url) => {
    const u = cleanUrl(fillPlain(unesc(url), vals));
    return u ? `<a href="${esc(link(u))}" style="color:${linkColour};text-decoration:underline">${text}</a>` : text;
  });
  h = h.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*\w])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  return h.replace(/\{([a-z_]+)\}/g, (m, k) => (k in vals ? esc(vals[k]) : m)).replace(/\n/g, "<br>");
}
const plainText = (raw, vals) => fillPlain(String(raw || "").replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, "$1 ($2)").replace(/\*\*?([^*\n]+)\*\*?/g, "$1"), vals);

// rule: a normalised message rule. data: what was captured when it was queued.
// opt: { appUrl, token (tracking; omit to send untracked), now, unsubscribeUrl, reason }
export function renderEmail(rule, data, brand, opt = {}) {
  const now = opt.now || new Date();
  const vals = tagValues(data, brand, now);
  const app = opt.appUrl || "";
  const track = !!(app && opt.token);
  const link = (u) => (track && /^https?:/i.test(u) ? clickUrl(app, opt.token, u) : u);
  const img = (v) => (/^\d{1,12}\.[0-9a-f]{16}$/.test(v || "") ? (app ? `${app}/api/img?i=${v}` : "") : /^https:\/\//i.test(v || "") ? v : "");

  const c = hex(brand.colour, "#1f6f55"), deep = shade(c, -0.3), soft = shade(c, 0.9);
  const btn = hex(brand.buttonColour, c), bg = hex(brand.background, "#f3f5f4"), card = hex(brand.card, "#ffffff");
  const ink = hex(brand.text, "#34433d"), head = hex(brand.heading, "#16231e"), muted = shade(ink, 0.35);
  const hf = fontStack(brand.headingFont), bf = fontStack(brand.bodyFont);
  const r = brand.corners === "square" ? 0 : 12, br = { rounded: 9, pill: 999, square: 0 }[brand.buttonShape] ?? 9;
  const name = esc(vals.clinic);
  const space = ({compact: {pad:24,gap:14,detail:16,row:9}, comfortable:{pad:30,gap:20,detail:22,row:12}, spacious:{pad:36,gap:26,detail:26,row:16}})[brand.spacing] || {pad:36,gap:26,detail:26,row:16};
  const W = 600 - 2 * space.pad;

  const subject = fillPlain(rule.content.subject, vals).replace(/[\r\n]+/g, " ").trim();
  const preheader = fillPlain(rule.content.preheader, vals);

  // Header: logo (or an initial tile) and the clinic name.
  const lh = { s: 32, m: 44, l: 64 }[brand.logoSize] || 44;
  const logo = img(brand.logo), darkLogo = img(brand.logoDark);
  const mark = (headerBg) => {
    const onDark = lum(headerBg) < 0.4;
    const fg = onDark ? "#ffffff" : (lum(deep) < 0.4 ? deep : "#16231e");
    const selected = onDark ? (darkLogo || logo) : (logo || darkLogo);
    const fallbackBg = onDark && !darkLogo && logo ? "#ffffff" : !onDark && !logo && darkLogo ? "#193d33" : "";
    const imageTag = `<img src="${esc(selected)}" alt="${name}" height="${lh}" style="display:block;height:${lh}px;width:auto;max-width:220px;border:0">`;
    const first = selected
      ? (fallbackBg ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${fallbackBg}" style="background:${fallbackBg};padding:8px 12px;border-radius:6px">${imageTag}</td></tr></table>` : imageTag)
      : `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="width:${Math.round(lh * 0.8)}px;height:${Math.round(lh * 0.8)}px;border-radius:9px;background:${onDark ? fg : c};color:${onDark ? c : "#ffffff"};font:700 ${Math.round(lh * 0.42)}px ${hf};text-align:center">${esc((vals.clinic || "C").trim()[0] || "C")}</td></tr></table>`;
    const words = brand.showName !== false || !selected ? `<td style="padding-left:12px;font:700 18px ${hf};color:${fg}">${name}</td>` : "";
    return `<table role="presentation" cellpadding="0" cellspacing="0" align="${brand.logoAlign === "center" ? "center" : "left"}"><tr><td>${first}</td>${words}</tr></table>`;
  };
  const header = {
    light: `<tr><td style="background:${card};padding:22px 28px;border-bottom:3px solid ${c};border-radius:${r}px ${r}px 0 0">${mark(card)}</td></tr>`,
    banner: `<tr><td style="background:${c};background-image:linear-gradient(135deg,${c},${deep});padding:26px 28px 74px;border-radius:${r}px ${r}px 0 0">${mark(c)}</td></tr>`,
    plain: `<tr><td style="padding:26px 28px 16px">${mark(bg)}</td></tr>`,
    solid: `<tr><td style="background:${c};padding:22px 28px;border-radius:${r}px ${r}px 0 0">${mark(c)}</td></tr>`,
  }[brand.header] || "";
  const cardStyle = brand.header === "banner" ? `margin-top:-50px;border-radius:${r}px` : brand.header === "plain" ? `border-radius:${r}px` : `border-radius:0 0 ${r}px ${r}px`;
  const pad = brand.header === "banner" ? "0 16px" : brand.header === "plain" ? "0" : "0";

  // Blocks
  let firstHeading = true;
  const details = (b) => {
    const rows = detailRows(vals, data, b);
    if (!rows.length) return "";
    const map = (addr) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`;
    const ruleLine = shade(c, 0.78);
    const date = vals.date || vals.when;
    const group = (label, content, border = false) => `<tr><td style="padding:${space.row}px 0;${border ? "border-top:1px solid " + ruleLine + ";" : ""}font:16px/1.6 ${bf};color:${ink}"><div style="font:700 12px/1.5 ${bf};color:${deep};margin-bottom:5px">${label}</div>${content}</td></tr>`;
    const label = (key, fallback) => esc(b.headings?.[key] || fallback);
    const who = [vals.practitioner, b.type ? vals.appointment_type : ""].filter(Boolean);
    const location = vals.location ? group(label("location", "CLINIC LOCATION"), `${esc(vals.location)}<br><a href="${esc(link(map(vals.location)))}" style="display:inline-block;margin-top:6px;color:${deep};font:600 14px/1.5 ${bf};text-decoration:underline">Get directions</a>`, !who.length) : "";
    const access = [data.parking ? group(label("parking", "PARKING"), esc(data.parking), true) : "", data.access ? group(label("access", "GETTING HERE"), esc(data.access), !data.parking) : ""].join("");
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${soft};border:1px solid ${ruleLine};border-radius:${Math.min(r,12)}px;margin:8px 0 ${space.gap}px"><tr><td style="padding:${space.detail}px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="font:700 12px/1.5 ${bf};letter-spacing:.07em;color:${deep};padding-bottom:${space.row}px">${label("title", "YOUR APPOINTMENT")}</td></tr>${date ? `<tr><td style="font:700 23px/1.4 ${hf};color:${head};padding-bottom:8px">${esc(date)}</td></tr>` : ""}${vals.time ? `<tr><td style="font:700 28px/1.35 ${bf};color:${deep};padding-bottom:${space.row + 6}px">${esc(vals.time.replace(/(am|pm)$/," $1"))}</td></tr>` : ""}${who.length ? group(label("practitioner", "YOUR PRACTITIONER"), who.map(esc).join("<br>"), true) : ""}${location}${access}</table></td></tr></table>`;
  };
  // The receipt: number and date, each line, tax and total, who and what it was for.
  const receipt = () => {
    const L = receiptLines(data.receipt, vals, brand);
    if (!L) return "";
    const rc = data.receipt, line = shade(ink, 0.82), cell = `font:14px/1.45 ${bf};color:${ink}`;
    const items = L.items.map(([k, v]) => `<tr><td style="padding:${space.row}px 0;border-bottom:1px solid ${line};${cell}">${esc(k)}</td><td align="right" style="padding:${space.row}px 0 ${space.row}px 14px;border-bottom:1px solid ${line};${cell};white-space:nowrap">${esc(v)}</td></tr>`).join("");
    const sums = L.sums.map(([k, v], i, all) => {
      const last = i === all.length - 1;
      const st = last ? `font:700 16px ${bf};color:${head};padding-top:10px` : `font:13px ${bf};color:${muted};padding-top:8px`;
      return `<tr><td style="${st}">${esc(k)}</td><td align="right" style="${st};white-space:nowrap${last ? `;color:${deep}` : ""}">${esc(v)}</td></tr>`;
    }).join("");
    const facts = L.facts.map(([k, v]) => `<b style="color:${deep};font-weight:600;white-space:nowrap">${esc(k)}</b> ${esc(v)}`).join(" &nbsp;&middot;&nbsp; ");
    const pdf = rule.options?.pdf ? `<p style="margin:12px 0 0;font:13px ${bf};color:${muted}">A PDF copy is attached.</p>` : "";
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${soft};border-radius:${Math.min(r, 10)}px;margin:8px 0 ${space.gap}px"><tr><td style="padding:${space.detail}px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="font:700 13px ${bf};color:${deep};letter-spacing:.06em;text-transform:uppercase">Receipt ${esc(rc.number ? "#" + rc.number : "")}</td><td align="right" style="font:13px ${bf};color:${muted}">${vals.paid_date ? "Paid " + esc(vals.paid_date) : ""}</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px"><tr><td style="padding:12px 0;font:700 12px ${bf};letter-spacing:.06em;color:${deep}">TOTAL PAID<br><span style="font:700 28px ${hf};letter-spacing:0;color:${head}">${esc(vals.amount)}</span></td></tr></table><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px">${items}${sums}</table>
${facts ? `<p style="margin:14px 0 0;font:13px/1.7 ${bf};color:${ink}">${facts}</p>` : ""}
<p style="margin:8px 0 0;font:12px/1.5 ${bf};color:${muted}">${L.from.map(esc).join(" &middot; ")}</p>${pdf}
</td></tr></table>`;
  };
  const button = (text, url, align, raw = false) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%"><tr><td align="${align === "center" ? "center" : "left"}" style="padding:8px 0 ${space.gap}px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${btn};border-radius:${br}px"><a href="${esc(raw ? url : link(url))}" style="display:inline-block;padding:16px 26px;font:600 16px ${bf};color:${onColour(btn)};text-decoration:none">${text}</a></td></tr></table></td></tr></table>`;
  // Patient feedback: 0 to 10, each a signed link to our feedback page. Untracked
  // (a preview) the numbers link nowhere.
  const scoreLink = (n) => (track ? scoreUrl(app, opt.token, n) : "#");
  const score = (b) => {
    const cells = Array.from({ length: 11 }, (_, n) => `<td width="9%" align="center" style="padding:0 2px"><a href="${esc(scoreLink(n))}" style="display:block;padding:11px 0;border:1px solid ${shade(c, 0.6)};border-radius:${Math.min(br, 8)}px;background:${card};font:700 16px ${bf};color:${deep};text-decoration:none;text-align:center">${n}</a></td>`).join("");
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 ${space.gap}px"><tr><td style="font:700 17px/1.45 ${hf};color:${head};padding-bottom:12px">${inline(b.question, vals, link, c)}</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed"><tr>${cells}</tr></table></td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding-top:8px;font:13px ${bf};color:${muted}">0 = ${esc(fillPlain(b.low, vals))}</td><td align="right" style="padding-top:8px;font:13px ${bf};color:${muted}">10 = ${esc(fillPlain(b.high, vals))}</td></tr></table></td></tr></table>`;
  };
  // The form button's link: the patient's own (data.form), else the clinic's plain form address; none when
  // Flow Forms said they've filled it in already (data.form.skip).
  const formFor = (b) => {
    const f = data.form;
    if (f?.skip) return null;
    if (f?.url && /^https:\/\//.test(f.url)) return { url: f.url, own: !!f.own };
    const u = cleanUrl(b.url);
    return u.startsWith("http") ? { url: u, own: false } : null;
  };
  const blocks = rule.content.blocks.map((b) => {
    const al = b.align === "center" ? "center" : "left";
    switch (b.t) {
      case "heading": {
        const big = firstHeading; firstHeading = false;
        return `<h${big ? 1 : 2} style="margin:${big ? `0 0 ${space.gap}px` : `12px 0 ${Math.round(space.gap * .7)}px`};font:700 ${big ? 28 : 20}px/1.25 ${hf};color:${head};text-align:${al}">${inline(b.text, vals, link, c)}</h${big ? 1 : 2}>`;
      }
      case "text":
        return String(b.text || "").split(/\n{2,}/).filter((p) => p.trim()).map((p) => `<p style="margin:0 0 ${space.gap}px;font:16px/1.7 ${bf};color:${ink};text-align:${al}">${inline(p.trim(), vals, link, c)}</p>`).join("");
      case "button": {
        const u = cleanUrl(fillPlain(b.url, vals));
        return u ? button(esc(fillPlain(b.text, vals)), u, al) : "";
      }
      case "image": {
        const src = img(b.src);
        if (!src) return "";
        const w = Math.round((W * (b.width || 100)) / 100);
        const tag = `<img src="${esc(src)}" alt="${esc(fillPlain(b.alt, vals))}" width="${w}" style="display:block;width:100%;max-width:${w}px;height:auto;border:0;border-radius:${Math.min(r, 10)}px">`;
        const u = b.url ? cleanUrl(fillPlain(b.url, vals)) : "";
        return `<table role="presentation" cellpadding="0" cellspacing="0" align="${b.align === "left" ? "left" : "center"}" style="margin:4px 0 16px;width:${w}px;max-width:100%"><tr><td>${u ? `<a href="${esc(link(u))}">${tag}</a>` : tag}</td></tr></table><div style="clear:both;line-height:0;height:0"></div>`;
      }
      case "video": {
        if (!b.url) return "";
        const id = youtubeId(b.url);
        const thumb = id ? `<a href="${esc(link(b.url))}"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="${esc(b.text)}" width="${W}" style="display:block;width:100%;max-width:${W}px;height:auto;border:0;border-radius:${Math.min(r, 10)}px"></a>` : "";
        return `<div style="margin:4px 0 6px">${thumb}</div>${button("&#9654;&nbsp; " + esc(fillPlain(b.text, vals)), b.url, "center")}`;
      }
      case "details": return details(b);
      case "receipt": return receipt();
      case "score": return score(b);
      case "form": {
        // The patient's own link (data.form.url, made by Flow Forms as the email goes) is used as it is:
        // never sent through our click tracking, so it isn't kept anywhere but the email.
        const f = formFor(b);
        if (!f) return "";
        const lead = b.lead ? `<p style="margin:0 0 ${space.gap}px;font:16px/1.7 ${bf};color:${ink};text-align:${al}">${inline(b.lead, vals, link, c)}</p>` : "";
        const note = f.own && b.note ? `<p style="margin:-${Math.round(space.gap / 2)}px 0 ${space.gap}px;font:13px/1.6 ${bf};color:${muted};text-align:${al}">${esc(fillPlain(b.note, vals))}</p>` : "";
        return lead + button(esc(fillPlain(b.text, vals)), f.url, al, f.own) + note;
      }
      case "divider": return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 18px"><tr><td style="border-top:1px solid ${shade(ink, 0.82)};font-size:0;line-height:0">&nbsp;</td></tr></table>`;
      case "spacer": return `<div style="height:${b.size || 20}px;line-height:${b.size || 20}px;font-size:0">&nbsp;</div>`;
      default: return "";
    }
  }).join("\n");

  const contact = [brand.showName !== false || !(logo || darkLogo) ? `<b style="color:${ink}">${name}</b>` : "", esc(brand.address), esc(vals.phone),
    brand.website ? `<a href="${esc(link(brand.website))}" style="color:${muted}">${esc(brand.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))}</a>` : ""].filter(Boolean).join(" &middot; ");
  const note = brand.footerNote ? `<p style="margin:8px 0 0">${esc(fillPlain(brand.footerNote, vals)).replace(/\n/g, "<br>")}</p>` : "";
  // A newsletter goes to patients who said yes to marketing emails in Cliniko, not to a booking (9 Dec).
  const why = opt.reason || (rule.trigger === "campaign" ? `You're receiving this because you agreed to hear from ${vals.clinic}.`
    : ["lapsed", "birthday", "after"].includes(rule.trigger) ? `You're receiving this because you've visited ${vals.clinic}.`
    : rule.trigger === "paid" ? `You're receiving this because you made a payment to ${vals.clinic}.`
    : ["cancelled", "dna"].includes(rule.trigger) ? `You're receiving this because you had an appointment booked with ${vals.clinic}.`
    : `You're receiving this because you have an appointment with ${vals.clinic}.`);
  const unsub = opt.unsubscribeUrl ? ` <a href="${esc(opt.unsubscribeUrl)}" style="color:${muted};text-decoration:underline">Unsubscribe</a>` : "";
  const pixel = track ? `<img src="${esc(openUrl(app, opt.token))}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0">` : "";
  const filler = "&#847;&zwnj;&nbsp;".repeat(40);

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="x-apple-disable-message-reformatting">${fontLink([brand.headingFont, brand.bodyFont])}<title>${esc(subject)}</title><style>@media only screen and (max-width:480px){.email-body{padding:22px 18px!important}.email-outer{padding:14px 8px!important}}</style></head>
<body style="margin:0;padding:0;background:${bg};font-family:${bf}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(preheader)}${filler}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${bg}"><tr><td align="center" class="email-outer" style="padding:30px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">${header}
<tr><td style="padding:${pad}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${card};${cardStyle}"><tr><td class="email-body" style="padding:${space.pad}px">
${blocks}
</td></tr></table></td></tr>
<tr><td style="padding:26px 24px 12px;font:13px/1.7 ${bf};color:${muted};text-align:center">${contact}${note}<p style="margin:10px 0 0">${esc(why)}${unsub}</p>${pixel}</td></tr>
</table></td></tr></table></body></html>`;

  const text = rule.content.blocks.map((b) => {
    switch (b.t) {
      case "heading": return plainText(b.text, vals) + "\n";
      case "text": return plainText(b.text, vals) + "\n";
      case "button": { const u = cleanUrl(fillPlain(b.url, vals)); return u ? `${fillPlain(b.text, vals)}: ${u}\n` : ""; }
      case "video": return b.url ? `${fillPlain(b.text, vals)}: ${b.url}\n` : "";
      case "image": return b.alt ? `[${fillPlain(b.alt, vals)}]\n` : "";
      case "details": {
        const rows = detailRows(vals, data, b);
        return rows.length ? [b.headings?.title, ...rows.map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join("\n") + "\n" : "\n";
      }
      case "receipt": {
        const L = receiptLines(data.receipt, vals, brand);
        if (!L) return "";
        const rc = data.receipt;
        return [`Receipt${rc.number ? " #" + rc.number : ""}${vals.paid_date ? " — paid " + vals.paid_date : ""}`, ...L.items.map(([k, v]) => `${k}: ${v}`), ...L.sums.map(([k, v]) => `${k}: ${v}`), "", ...L.facts.map(([k, v]) => `${k}: ${v}`), L.from.join(" · "), rule.options?.pdf ? "A PDF copy is attached." : ""].filter((x, i, a) => x !== "" || (i > 0 && a[i - 1] !== "")).join("\n") + "\n";
      }
      case "form": { const f = formFor(b); return f ? [b.lead && plainText(b.lead, vals), `${fillPlain(b.text, vals)}: ${f.url}`, f.own && b.note && fillPlain(b.note, vals)].filter(Boolean).join("\n") + "\n" : ""; }
      case "score": return `${plainText(b.question, vals)}\n${track ? Array.from({ length: 11 }, (_, n) => `${n}: ${scoreLink(n)}`).join("\n") : "(0 to 10)"}\n0 = ${fillPlain(b.low, vals)}, 10 = ${fillPlain(b.high, vals)}\n`;
      case "divider": return "---\n";
      default: return "";
    }
  }).filter(Boolean).join("\n") + `\n--\n${[vals.clinic, brand.address, vals.phone, brand.website].filter(Boolean).join(" · ")}\n${why}${opt.unsubscribeUrl ? `\nUnsubscribe: ${opt.unsubscribeUrl}` : ""}\n`;

  return { subject, preheader, html, text };
}
