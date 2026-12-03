// Receipts: what a paid Cliniko invoice says, in one shape the email block and
// the PDF both read. Pure (no I/O), so the sums and the "who is it billed to"
// rules are tested in test/receipt.test.js.
//
// Cliniko (api docs + what tbp-cliniko-proxy ran on): an invoice's status 20 is
// Paid and closed_at is when it became paid; issue_date is "YYYY-MM-DD";
// invoice_to is free text (a name and address); line items come from
// /invoices/:id/invoice_items with total_including_tax, tax_rate and tax_name.
// A business carries business_registration_name / _value ("ABN", "GST number").

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const near = (a, b) => Math.abs(a - b) < 0.015;
const line = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

const EURO = new Set(["IE", "FR", "DE", "NL", "BE", "ES", "IT", "PT", "AT", "FI", "LU", "MT", "CY", "SK", "SI", "EE", "LV", "LT", "GR", "HR"]);
// The money sign from the location's country, else from the Cliniko shard.
export function currencyFor(countryCode, shard) {
  const cc = String(countryCode || "").toUpperCase();
  if (cc === "GB" || cc === "UK") return "£";
  if (EURO.has(cc)) return "€";
  if (!cc && /^uk/.test(shard || "")) return "£";
  if (!cc && /^eu/.test(shard || "")) return "€";
  return "$";
}

export const money = (n, sym = "$") =>
  `${num(n) < 0 ? "-" : ""}${sym}${Math.abs(num(n)).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// The lines, the tax in them and the total. Each line's total_including_tax is
// what was charged for it; its tax is worked out from its rate. When the
// invoice's own total matches the lines, Cliniko's own tax figure is used.
export function amounts(items, invoice) {
  const live = (Array.isArray(items) ? items : []).filter((i) => i && !i.deleted_at);
  if (!live.length) return null;
  let total = 0, tax = 0, taxName = "";
  const rows = live.map((i) => {
    const t = round2(num(i.total_including_tax));
    const rate = num(i.tax_rate);
    if (rate > 0) { tax += (t * rate) / (100 + rate); if (!taxName && i.tax_name) taxName = line(i.tax_name, 30); }
    total += t;
    const q = num(i.quantity);
    return { name: line(i.name, 200) || "Item", qty: q > 0 ? q : 1, total: t };
  });
  total = round2(total); tax = round2(tax);
  if (invoice && invoice.tax_amount != null && invoice.tax_amount !== "") {
    const it = num(invoice.tax_amount);
    if (near(num(invoice.total_amount), total) || near(num(invoice.net_amount) + it, total)) tax = round2(it);
  }
  if (tax < 0 || tax > Math.abs(total)) tax = 0;
  return { items: rows.slice(0, 60), total, tax, subtotal: round2(total - tax), taxName: tax > 0 ? taxName || "Tax" : "" };
}

// Lower case, no accents or punctuation: "O'Brien", "OBrien" and "Ōbrien" match.
export function plain(v) {
  return String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Is the invoice made out to someone other than the patient? invoice_to is free
// text, so: blank counts as the patient's own, and any of their names in it
// (3+ letters, so initials don't count) means it's theirs.
export function billedToSomeoneElse(invoiceTo, names) {
  const to = plain(invoiceTo);
  if (!to) return false;
  const mine = (names || []).map(plain).filter((n) => n.length >= 3);
  if (!mine.length) return false;
  const squash = (x) => x.replace(/ /g, "");
  return !mine.some((n) => to.includes(n) || squash(to).includes(squash(n)));
}

// A name the clinic listed ("ACC", "Southern Cross") as whole words of invoice_to.
export function billedToListed(invoiceTo, payers) {
  const to = ` ${plain(invoiceTo)} `;
  return (payers || []).some((p) => { const w = plain(p); return w && to.includes(` ${w} `); });
}

// Should this rule's receipt go, given who the invoice is billed to?
export function payerOk(who, inv) {
  if (who.skipPayers?.length && billedToListed(inv.invoiceTo, who.skipPayers)) return false;
  if (who.billedTo !== "any" && billedToSomeoneElse(inv.invoiceTo, inv.patientNames)) return false;
  return true;
}

const fullName = (p) => [p?.first_name, p?.last_name].map((x) => line(x, 60)).filter(Boolean).join(" ");

// Everything a receipt shows. null when the invoice has no lines to show.
export function receiptFrom({ invoice, items, business, patient, practitioner, appointment, typeName, currency = "$" }) {
  const a = amounts(items, invoice);
  if (!a || !invoice) return null;
  const to = String(invoice.invoice_to || "").split(/\r?\n/)[0].trim();
  const reg = line(business?.business_registration_value, 60);
  return {
    number: line(invoice.number ?? invoice.id, 30),
    issueDate: /^\d{4}-\d{2}-\d{2}$/.test(invoice.issue_date || "") ? invoice.issue_date : null,
    paidAt: invoice.closed_at ? new Date(invoice.closed_at).toISOString() : null,
    currency,
    ...a,
    patient: fullName(patient),
    billedTo: to && billedToSomeoneElse(to, [patient?.first_name, patient?.last_name, patient?.preferred_first_name]) ? line(to, 120) : null,
    practitioner: practitioner ? [practitioner.title, practitioner.first_name, practitioner.last_name].map((x) => line(x, 60)).filter(Boolean).join(" ") : null,
    designation: line(practitioner?.designation, 80) || null,
    visit: appointment?.starts_at ? new Date(appointment.starts_at).toISOString() : null,
    appointmentType: line(typeName, 120) || null,
    business: business ? {
      name: line(business.business_name || business.display_name, 120),
      address: [business.address_1, business.address_2, business.city, business.post_code].map((x) => line(x, 80)).filter(Boolean).join(", "),
      registration: reg ? `${line(business.business_registration_name, 40) || "Tax number"} ${reg}` : "",
    } : null,
  };
}

// A receipt refreshed from the invoice as it stands just before it sends.
export function refreshReceipt(prev, invoice, items) {
  const a = amounts(items, invoice);
  if (!a) return null;
  return { ...prev, ...a, number: line(invoice.number ?? prev?.number, 30), paidAt: invoice.closed_at ? new Date(invoice.closed_at).toISOString() : prev?.paidAt || null };
}
