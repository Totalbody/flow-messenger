import { test } from "node:test";
import assert from "node:assert/strict";
import { amounts, money, currencyFor, billedToSomeoneElse, billedToListed, payerOk, receiptFrom, refreshReceipt } from "../src/receipt.js";
import { decidePaid, describe } from "../src/triggers.js";
import { BUILTINS, normaliseRule, messagesOf, starterFor } from "../src/messages.js";
import { renderEmail, tagValues } from "../src/templates.js";
import { settingsOf } from "../src/settings.js";
import { receiptPdf, pdfText } from "../src/receipt-pdf.js";
import { atLocal } from "../src/time.js";

const tz = "Pacific/Auckland";
const now = atLocal("2026-12-03", 14, 0, tz);
const ctx = { now, tz, quiet: { from: 21, to: 8 } };
const builtin = BUILTINS.find((m) => m.id === "receipt");
const receiptRule = (over = {}) => normaliseRule({ ...builtin, on: true, ...over }, builtin);
const gst = { tax_rate: "15.0", tax_name: "GST" };
const items = [{ name: "Initial consultation", quantity: 1, total_including_tax: "95.0", ...gst }, { name: "Exercise band", quantity: 2, total_including_tax: "25.0", ...gst }];
const inv = (o = {}) => ({ id: "9001", closedAt: new Date(now - 60e3), patientId: "77", typeId: "10", typeName: "Initial consultation", practitionerId: "20", businessId: "30", invoiceTo: "Sam Taylor\r\n12 Example Rd", patientNames: ["Sam", "Taylor", null], ...o });

test("amounts: each line as charged, tax worked out from its rate", () => {
  const a = amounts(items);
  assert.deepEqual(a.items, [{ name: "Initial consultation", qty: 1, total: 95 }, { name: "Exercise band", qty: 2, total: 25 }]);
  assert.equal(a.total, 120);
  assert.equal(a.tax, 15.65);
  assert.equal(a.subtotal, 104.35);
  assert.equal(a.taxName, "GST");
});

test("amounts: Cliniko's own tax is used when its total matches the lines; deleted lines don't count", () => {
  const a = amounts([...items, { name: "Gone", total_including_tax: "50", deleted_at: "2026-12-01T00:00:00Z" }], { total_amount: "120.0", tax_amount: "15.66" });
  assert.equal(a.total, 120);
  assert.equal(a.tax, 15.66);
  assert.equal(amounts([...items], { total_amount: "999", tax_amount: "1" }).tax, 15.65, "a total that doesn't match is ignored");
});

test("amounts: no tax means no tax lines, and an invoice with no lines has no receipt", () => {
  const a = amounts([{ name: "Physio", quantity: 1, total_including_tax: "80.0", tax_rate: "0" }]);
  assert.equal(a.tax, 0);
  assert.equal(a.taxName, "");
  assert.equal(amounts([]), null);
  assert.equal(amounts(null), null);
});

test("money and the currency sign", () => {
  assert.equal(money(1234.5, "$"), "$1,234.50");
  assert.equal(money(-5, "£"), "-£5.00");
  assert.equal(currencyFor("NZ"), "$");
  assert.equal(currencyFor("GB"), "£");
  assert.equal(currencyFor("IE"), "€");
  assert.equal(currencyFor(null, "uk1"), "£");
  assert.equal(currencyFor(null, "au2"), "$");
});

test("billed to someone else: blank or any of the patient's names counts as theirs", () => {
  assert.equal(billedToSomeoneElse("", ["Sam", "Taylor"]), false);
  assert.equal(billedToSomeoneElse("Mrs S. Taylor\n12 Example Rd", ["Sam", "Taylor"]), false);
  assert.equal(billedToSomeoneElse("O'Brien family", ["Seán", "OBrien"]), false);
  assert.equal(billedToSomeoneElse("Accident Compensation Corporation", ["Sam", "Taylor"]), true);
  assert.equal(billedToSomeoneElse("Jo Smith", ["Li", "Wu"]), false, "names too short to match never block");
});

test("invoices billed to a listed payer are left out, by whole words", () => {
  assert.equal(billedToListed("ACC\nPO Box 242", ["ACC"]), true);
  assert.equal(billedToListed("Southern Cross Health Society", ["southern cross"]), true);
  assert.equal(billedToListed("Accounts payable, Sam Taylor", ["ACC"]), false);
  const who = receiptRule().who;
  assert.equal(payerOk(who, inv()), true);
  assert.equal(payerOk(who, inv({ invoiceTo: "Employer Ltd" })), false);
  assert.equal(payerOk({ ...who, billedTo: "any" }, inv({ invoiceTo: "Employer Ltd" })), true);
  assert.equal(payerOk({ ...who, skipPayers: ["ACC"] }, inv({ invoiceTo: "ACC (claim 123) Sam Taylor" })), false);
});

test("a paid invoice gets one receipt per rule, keyed by the invoice", () => {
  const r = decidePaid(inv(), [receiptRule()], ctx);
  assert.equal(r.picks.length, 1);
  assert.equal(r.picks[0].ref, "i9001");
  assert.equal(r.picks[0].sendAt.getTime(), now.getTime());
});

test("receipts wait out quiet hours, follow a delay, and are never days late", () => {
  const late = atLocal("2026-12-03", 22, 30, tz);
  const r = decidePaid(inv({ closedAt: late }), [receiptRule()], { ...ctx, now: late });
  assert.equal(r.picks[0].sendAt.getTime(), atLocal("2026-12-04", 8, 0, tz).getTime());
  const delayed = decidePaid(inv(), [receiptRule({ timing: { delayMins: 60 } })], ctx);
  assert.equal(delayed.picks[0].sendAt.getTime(), inv().closedAt.getTime() + 3600e3);
  assert.equal(decidePaid(inv({ closedAt: new Date(now - 4 * 864e5) }), [receiptRule()], ctx).picks.length, 0);
});

test("who a receipt is for: billed-to, practitioners, locations and type words", () => {
  assert.equal(decidePaid(inv({ invoiceTo: "Insurer Ltd" }), [receiptRule()], ctx).picks.length, 0);
  assert.equal(decidePaid(inv(), [receiptRule({ who: { practitioners: ["99"] } })], ctx).picks.length, 0);
  assert.equal(decidePaid(inv(), [receiptRule({ who: { locations: ["30"] } })], ctx).picks.length, 1);
  assert.equal(decidePaid(inv({ typeName: "Telehealth follow-up" }), [receiptRule({ who: { skipWords: ["telehealth"] } })], ctx).picks.length, 0);
  assert.equal(decidePaid(inv({ patientId: null }), [receiptRule()], ctx).picks.length, 0);
  assert.equal(decidePaid(inv(), [normaliseRule(BUILTINS[0], BUILTINS[0])], ctx).picks.length, 0, "only paid rules");
});

test("the receipt rule's shape: off by default, PDF on, never marketing, every patient", () => {
  const list = messagesOf([]);
  const r = list.find((m) => m.id === "receipt");
  assert.equal(r.on, false);
  assert.equal(r.trigger, "paid");
  assert.equal(r.options.pdf, true);
  assert.equal(r.who.billedTo, "patient");
  const odd = normaliseRule({ id: "m_abcd1234", trigger: "paid", who: { patients: "new", billedTo: "x", skipPayers: "ACC, acc , Southern  Cross" }, options: { marketing: true, pdf: false } });
  assert.equal(odd.who.patients, "all");
  assert.equal(odd.who.billedTo, "patient");
  assert.deepEqual(odd.who.skipPayers, ["ACC", "Southern Cross"]);
  assert.equal(odd.options.marketing, false);
  assert.equal(odd.options.pdf, false);
  assert.equal(normaliseRule({ trigger: "booked", who: { billedTo: "any" } }).who.billedTo, undefined, "only receipts carry billed-to");
  assert.equal(starterFor("paid").trigger, "paid");
  assert.equal(describe(receiptRule({ who: { skipPayers: ["ACC"] } })), "When an invoice is paid, straight away · Billed to the patient · Not billed to ACC");
});

test("receiptFrom: number, lines, who it was for, the location's registration", () => {
  const rc = receiptFrom({
    invoice: { id: "9001", number: 1042, issue_date: "2026-12-03", closed_at: "2026-12-03T00:59:00Z", invoice_to: "Insurer Ltd\r\nPO Box 1", total_amount: "120.0", tax_amount: "15.65" },
    items, business: { business_name: "Harbour Physio", address_1: "12 Example Rd", city: "Auckland", business_registration_name: "GST number", business_registration_value: "12-345-678" },
    patient: { first_name: "Sam", last_name: "Taylor" }, practitioner: { first_name: "Riley", last_name: "Morgan", designation: "Physiotherapist" },
    appointment: { starts_at: "2026-12-02T20:30:00Z" }, typeName: "Initial consultation", currency: "$",
  });
  assert.equal(rc.number, "1042");
  assert.equal(rc.total, 120);
  assert.equal(rc.billedTo, "Insurer Ltd");
  assert.equal(rc.practitioner, "Riley Morgan");
  assert.equal(rc.business.registration, "GST number 12-345-678");
  assert.equal(receiptFrom({ invoice: { id: "1" }, items: [] }), null);
  const fresh = refreshReceipt(rc, { number: 1042, closed_at: "2026-12-03T01:00:00Z" }, [items[0]]);
  assert.equal(fresh.total, 95);
  assert.equal(fresh.patient, "Sam Taylor");
});

const brand = settingsOf({ settings: { brand: { displayName: "Harbour Physio", address: "12 Example Rd", taxNumber: "GST 99-999-999" } } }).brand;
const sample = (o = {}) => ({
  tz, firstName: "Sam", lastName: "Taylor", startsAt: "2026-12-02T20:30:00Z",
  receipt: { number: "1042", paidAt: "2026-12-03T00:59:00Z", currency: "$", ...amounts(items), patient: "Sam <b>Taylor</b>", billedTo: null,
    practitioner: "Riley Morgan", designation: null, visit: "2026-12-02T20:30:00Z", appointmentType: "Initial consultation", business: null, ...o },
});

test("the receipt block: lines, tax, total, escaped names, the tax number and the PDF note", () => {
  const m = renderEmail(receiptRule(), sample(), brand, { now });
  assert.match(m.subject, /^Your receipt from Harbour Physio$/);
  assert.match(m.preheader, /Receipt 1042 · \$120\.00 paid 3 December 2026/);
  for (const s of ["Initial consultation", "Exercise band × 2", "$95.00", "$25.00", "Subtotal (excl. GST)", "$104.35", "$15.65", "Total paid", "$120.00", "Receipt #1042", "Paid 3 December 2026", "GST 99-999-999", "A PDF copy is attached."]) assert.ok(m.html.includes(s), s);
  assert.ok(m.html.includes("Sam &lt;b&gt;Taylor&lt;/b&gt;"));
  assert.ok(m.html.includes("you made a payment to Harbour Physio"));
  assert.match(m.text, /Total paid: \$120\.00/);
  assert.match(m.text, /Exercise band × 2: \$25\.00/);
  assert.ok(!renderEmail(receiptRule({ options: { pdf: false } }), sample(), brand, { now }).html.includes("PDF copy"));
});

test("the receipt block shows nothing in a message that isn't about a payment", () => {
  const r = normaliseRule({ id: "m_test02", trigger: "booked", content: { subject: "x", blocks: [{ t: "receipt" }] } });
  const m = renderEmail(r, { tz, firstName: "Sam" }, brand, { now });
  assert.ok(!m.html.includes("Total paid"));
  assert.equal(tagValues({ tz }, brand).amount, "");
});

test("the PDF: a real PDF, and letters it can't print become plain ones", async () => {
  const bytes = await receiptPdf({ receipt: sample().receipt, data: { tz, clinic: "Harbour Physio" }, brand });
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(bytes.length > 1500);
  assert.equal(pdfText("Kōwhai café ☺\nnext"), "Kowhai café  next");
  await assert.rejects(receiptPdf({ receipt: null, brand }));
});
