import { test } from "node:test";
import assert from "node:assert/strict";
import { renderEmail, youtubeId, tagValues } from "../src/templates.js";
import { BUILTINS, normaliseRule } from "../src/messages.js";
import { settingsOf, normaliseBrand, normaliseSettings, bookingUrlFor } from "../src/settings.js";
import { atLocal } from "../src/time.js";

process.env.MESSENGER_SEAL_KEY ||= "test-key-0123456789-0123456789-0123456789";
const tz = "Pacific/Auckland";
const now = atLocal("2026-11-30", 9, 0, tz);
const brand = settingsOf({ settings: { brand: { displayName: "Harbour Physio", address: "12 Example Rd", bookingUrl: "https://book.example.nz" } } }).brand;
const d = { tz, firstName: "Sam", lastName: "Taylor", startsAt: atLocal("2026-12-01", 9, 30, tz).toISOString(), practitioner: "Riley Morgan", location: "12 Example Rd", appointmentType: "Follow-up", parking: null };
const rule = (blocks, over = {}) => normaliseRule({ id: "m_test01", name: "T", trigger: "booked", content: { subject: "Hi {first_name}", blocks }, ...over });

test("every built-in renders with subject, html and plain text, tags filled", () => {
  for (const b of BUILTINS) {
    const m = renderEmail(normaliseRule(b, b), d, brand, { now });
    assert.ok(!/\{[a-z_]+\}/.test(m.subject), b.id + " subject " + m.subject);
    assert.ok(m.html.includes("Harbour Physio"), b.id);
    assert.ok(!m.text.includes("<"), b.id);
  }
});

test("{day} says tomorrow, {when} names the day and time", () => {
  const v = tagValues(d, brand, now);
  assert.equal(v.day, "tomorrow");
  assert.equal(v.when, "Tuesday 1 December at 9:30am");
});

test("patient values are escaped and never become formatting or links", () => {
  const m = renderEmail(rule([{ t: "text", text: "Hello {first_name}" }]), { ...d, firstName: "<script>x</script>**bold**" }, brand, { now });
  assert.ok(!m.html.includes("<script>"));
  assert.ok(!m.html.includes("<strong>bold</strong>"));
});

test("clinic text gets bold, italic and safe links; javascript: links are dropped", () => {
  const m = renderEmail(rule([{ t: "text", text: "**Big** and *small* [book](https://book.example.nz) [bad](javascript:alert(1))" }]), d, brand, { now });
  assert.ok(m.html.includes("<strong>Big</strong>") && m.html.includes("<em>small</em>"));
  assert.ok(m.html.includes('href="https://book.example.nz"'));
  assert.ok(!m.html.includes("javascript:"));
});

test("buttons follow {booking_url}; a button with no link is left out", () => {
  const m = renderEmail(rule([{ t: "button", text: "Book", url: "{booking_url}" }, { t: "button", text: "Review", url: "{review_url}" }]), d, brand, { now });
  assert.ok(m.html.includes("https://book.example.nz"));
  assert.ok(!m.html.includes(">Review<"));
});

test("booking links: the practitioner's own, else the location's, else the clinic's", () => {
  const s = normaliseSettings({
    brand: { bookingUrl: "https://book.example.nz", website: "https://example.nz" },
    practitioners: { "1001": { bookingUrl: "https://book.example.nz/riley" }, "1002": { bookingUrl: "javascript:alert(1)" }, bad: { bookingUrl: "https://x.nz" } },
    locations: { "2001": { parking: "Out the back", bookingUrl: "www.book.example.nz/south" }, "2002": { parking: "Street" } },
  });
  assert.deepEqual(Object.keys(s.practitioners), ["1001"], "junk links and ids are dropped");
  assert.equal(s.locations["2001"].bookingUrl, "https://www.book.example.nz/south");
  assert.equal(s.locations["2002"].bookingUrl, "");
  assert.equal(bookingUrlFor(s, { practitionerId: "1001", businessId: "2001" }), "https://book.example.nz/riley");
  assert.equal(bookingUrlFor(s, { practitionerId: "1003", businessId: "2001" }), "https://www.book.example.nz/south");
  assert.equal(bookingUrlFor(s, { practitionerId: "1003", businessId: "2002" }), "https://book.example.nz");
  assert.equal(bookingUrlFor(s, {}), "https://book.example.nz");
  assert.equal(bookingUrlFor(normaliseSettings({ brand: { website: "https://example.nz" } }), { practitionerId: "1001" }), "https://example.nz");
  const m = renderEmail(rule([{ t: "button", text: "Book again", url: "{booking_url}" }, { t: "button", text: "Clinic", url: "{clinic_booking_url}" }]),
    { ...d, bookingUrl: bookingUrlFor(s, { practitionerId: "1001" }) }, s.brand, { now });
  assert.ok(m.html.includes("https://book.example.nz/riley"));
  assert.ok(m.html.includes('href="https://book.example.nz"'), "{clinic_booking_url} is always the clinic's");
});

test("tracking: links go through the click route, a pixel is added, unsubscribe shows", () => {
  const m = renderEmail(rule([{ t: "button", text: "Book", url: "https://book.example.nz" }]), d, brand, { now, appUrl: "https://msg.example.nz", token: "5.abc", unsubscribeUrl: "https://msg.example.nz/api/unsubscribe?t=5.abc" });
  assert.ok(m.html.includes("https://msg.example.nz/api/t?c="));
  assert.ok(m.html.includes("/api/t?o="));
  assert.ok(m.html.includes("Unsubscribe") && m.text.includes("Unsubscribe:"));
});

test("pictures: our own assets resolve to /api/img, other https pictures are kept", () => {
  const m = renderEmail(rule([{ t: "image", src: "12.0123456789abcdef", alt: "Team", width: 60 }, { t: "image", src: "https://cdn.example.nz/a.jpg" }]), d, brand, { now, appUrl: "https://msg.example.nz" });
  assert.ok(m.html.includes("https://msg.example.nz/api/img?i=12.0123456789abcdef"));
  assert.ok(m.html.includes("https://cdn.example.nz/a.jpg"));
  assert.ok(m.html.includes('width="326"'));
});

test("a YouTube link shows its picture and a play button", () => {
  assert.equal(youtubeId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10"), "dQw4w9WgXcQ");
  const m = renderEmail(rule([{ t: "video", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", text: "Watch" }]), d, brand, { now });
  assert.ok(m.html.includes("i.ytimg.com/vi/dQw4w9WgXcQ"));
  assert.ok(m.text.includes("Watch: https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
});

test("the details block leaves out what it doesn't have", () => {
  const m = renderEmail(rule([{ t: "details" }]), d, brand, { now });
  assert.ok(m.html.includes("Riley Morgan") && !m.html.includes(">Parking<"));
});

test("a bad brand colour or font falls back instead of reaching the email", () => {
  const b = normaliseBrand({ colour: "red;background:url(x)", headingFont: "evil", bodyFont: "lato" });
  const m = renderEmail(rule([{ t: "heading", text: "Hi" }]), d, b, { now });
  assert.ok(!m.html.includes("url(x)"));
  assert.ok(m.html.includes("Lato"));
});

test("subject lines can't carry a line break", () => {
  const m = renderEmail(rule([], { content: { subject: "Hi {first_name}", blocks: [] } }), { ...d, firstName: "Sam\r\nBcc: x@y" }, brand, { now });
  assert.ok(!/[\r\n]/.test(m.subject));
});
