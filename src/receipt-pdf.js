// The PDF copy of a receipt: one A4 page in the clinic's colour with its logo,
// for patients to keep or send to an insurer. Built from the same receipt data
// and the same lines as the email block (receiptLines), so the two always agree.
//
// The engine only imports this file when a receipt with a PDF is sent, so the
// cron's other work doesn't load pdfkit. The two fonts are imported by name
// (not looked up at runtime) so Vercel's bundler always ships them.
import PDFDocument, { registerStdFonts } from "pdfkit";
import Helvetica from "pdfkit/standard-fonts/Helvetica";
import HelveticaBold from "pdfkit/standard-fonts/HelveticaBold";
import { receiptLines, tagValues, shade } from "./templates.js";

registerStdFonts(Helvetica, HelveticaBold);

// The standard PDF fonts only have Western European letters. Anything else
// (a macron in "Māori", an emoji) is written as its plain letter, or left out,
// rather than printed as a blank box.
const WIN = new Set([..."€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ"].map((ch) => ch.codePointAt(0)));
export function pdfText(v) {
  let out = "";
  for (const ch of String(v ?? "").replace(/[\r\n\t]+/g, " ")) {
    const cp = ch.codePointAt(0);
    if ((cp >= 0x20 && cp < 0x7f) || (cp >= 0xa0 && cp <= 0xff) || WIN.has(cp)) { out += ch; continue; }
    const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
    if (base && [...base].every((c) => { const p = c.codePointAt(0); return (p >= 0x20 && p < 0x7f) || (p >= 0xa0 && p <= 0xff); })) out += base;
  }
  return out;
}

const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : d);

// rc: the receipt (src/receipt.js). data: the email's data (clinic, tz, phone,
// when …). logo: { bytes, mime } for a PNG or JPEG, or null.
export function receiptPdf({ receipt: rc, data = {}, brand = {}, logo = null }) {
  const vals = tagValues({ ...data, receipt: rc }, brand);
  const L = receiptLines(rc, vals, brand);
  if (!L) return Promise.reject(new Error("nothing to put on the receipt"));
  const c = hex(brand.colour, "#1f6f55"), deep = shade(c, -0.3), soft = shade(c, 0.92);
  const ink = "#26322d", muted = "#6b7570", rule = "#e2e7e4";
  const T = pdfText;

  const doc = new PDFDocument({ size: "A4", margins: { top: 50, bottom: 20, left: 50, right: 50 },
    info: { Title: T(`Receipt ${rc.number || ""}`.trim()), Author: T(vals.clinic), Subject: "Payment receipt" } });
  const chunks = [];
  doc.on("data", (b) => chunks.push(b));
  const done = new Promise((ok, no) => { doc.on("end", () => ok(Buffer.concat(chunks))); doc.on("error", no); });

  const PW = doc.page.width, PH = doc.page.height, M = 50, W = PW - 2 * M;
  const label = (text, x, y, w) => doc.font("Helvetica-Bold").fontSize(7.5).fillColor(muted).text(T(text).toUpperCase(), x, y, { width: w, characterSpacing: 0.8, lineBreak: false });

  // Header: a band of the brand colour, the logo (or the name) and RECEIPT.
  doc.rect(0, 0, PW, 6).fill(c);
  let drewLogo = false;
  if (logo?.bytes && /^image\/(png|jpeg)$/.test(logo.mime || "")) {
    try { doc.image(logo.bytes, M, 34, { fit: [190, 58] }); drewLogo = true; } catch { drewLogo = false; }
  }
  if (!drewLogo) doc.font("Helvetica-Bold").fontSize(19).fillColor(deep).text(T(vals.clinic), M, 50, { width: W / 2 + 40 });
  doc.font("Helvetica-Bold").fontSize(22).fillColor(deep).text("RECEIPT", M, 36, { width: W, align: "right", characterSpacing: 1.5 });
  doc.font("Helvetica").fontSize(10.5).fillColor(ink).text(T(rc.number ? `No. ${rc.number}` : ""), M, 66, { width: W, align: "right" });
  if (vals.paid_date) doc.fillColor(muted).text(T(`Paid ${vals.paid_date}`), M, 81, { width: W, align: "right" });
  doc.moveTo(M, 112).lineTo(M + W, 112).lineWidth(1).strokeColor(rule).stroke();

  // Who it's from (left) and who it's for (right).
  const colW = W / 2 - 12, rx = M + W / 2 + 12;
  let ly = 128, ry = 128;
  label("From", M, ly, colW); ly += 13;
  const [fromName, ...fromRest] = L.from;
  doc.font("Helvetica-Bold").fontSize(10.5).fillColor(ink).text(T(fromName || vals.clinic), M, ly, { width: colW }); ly = doc.y + 2;
  doc.font("Helvetica").fontSize(9.5).fillColor(ink);
  for (const x of [...fromRest.filter((v) => v !== L.reg), vals.phone, brand.email].filter(Boolean)) { doc.text(T(x), M, ly, { width: colW }); ly = doc.y + 1; }
  if (L.reg) { doc.font("Helvetica-Bold").text(T(L.reg), M, ly, { width: colW }); ly = doc.y + 1; }
  for (const [k, v] of L.facts) {
    label(k, rx, ry, colW); ry += 12;
    doc.font(k === "Patient" ? "Helvetica-Bold" : "Helvetica").fontSize(k === "Patient" ? 10.5 : 9.5).fillColor(ink).text(T(v), rx, ry, { width: colW });
    ry = doc.y + 9;
  }

  // The lines.
  let y = Math.max(ly, ry) + 22;
  const amtW = 110, nameW = W - amtW - 24;
  const startHead = () => {
    doc.rect(M, y, W, 24).fill(soft);
    label("Description", M + 12, y + 8.5, nameW);
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor(muted).text("AMOUNT", M + W - amtW - 12, y + 8.5, { width: amtW, align: "right", characterSpacing: 0.8, lineBreak: false });
    y += 24;
  };
  startHead();
  doc.font("Helvetica").fontSize(10);
  for (const [name, amt] of L.items) {
    const h = Math.max(14, doc.heightOfString(T(name), { width: nameW }));
    if (y + h + 16 > PH - 190) { doc.addPage(); y = M; startHead(); doc.font("Helvetica").fontSize(10); }
    doc.fillColor(ink).text(T(name), M + 12, y + 8, { width: nameW });
    doc.text(T(amt), M + W - amtW - 12, y + 8, { width: amtW, align: "right", lineBreak: false });
    y += h + 16;
    doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.6).strokeColor(rule).stroke();
  }

  // Totals, right-aligned under the amounts.
  const sumX = M + W - 300, sumW = 300 - amtW - 24;
  y += 12;
  L.sums.forEach(([k, v], i) => {
    const last = i === L.sums.length - 1;
    if (last && L.sums.length > 1) { doc.moveTo(sumX, y - 3).lineTo(M + W, y - 3).lineWidth(0.6).strokeColor(rule).stroke(); y += 5; }
    doc.font(last ? "Helvetica-Bold" : "Helvetica").fontSize(last ? 12.5 : 10).fillColor(last ? ink : muted)
      .text(T(k), sumX, y, { width: sumW, align: "right", lineBreak: false });
    doc.fillColor(last ? deep : ink).text(T(v), M + W - amtW - 12, y, { width: amtW, align: "right", lineBreak: false });
    y += last ? 22 : 17;
  });

  // Paid.
  y += 10;
  doc.roundedRect(M, y, W, 34, 6).fill(soft);
  doc.font("Helvetica-Bold").fontSize(11).fillColor(deep).text("Paid in full - thank you", M, y + 11.5, { width: W, align: "center", lineBreak: false });

  // Footer: how to reach the clinic.
  const site = brand.website ? brand.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") : "";
  const foot = [vals.clinic, vals.phone, brand.email, site].filter(Boolean).join("   ·   ");
  doc.moveTo(M, PH - 52).lineTo(M + W, PH - 52).lineWidth(0.6).strokeColor(rule).stroke();
  doc.font("Helvetica").fontSize(8.5).fillColor(muted).text(T(foot), M, PH - 42, { width: W, align: "center", lineBreak: false });

  doc.end();
  return done;
}

// What the email carries: "Receipt-1042.pdf".
export async function receiptAttachment(args) {
  const bytes = await receiptPdf(args);
  const n = String(args.receipt?.number || "").replace(/[^A-Za-z0-9-]+/g, "") || "receipt";
  return { filename: `Receipt-${n}.pdf`, content: bytes.toString("base64") };
}
