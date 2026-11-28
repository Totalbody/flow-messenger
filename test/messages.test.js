import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { BUILTINS, messagesOf, normaliseRule, starterFor, cleanUrl } from "../src/messages.js";
import { normaliseSettings } from "../src/settings.js";

process.env.MESSENGER_SEAL_KEY ||= "test-key-0123456789-0123456789-0123456789";
const { tokenFor, idFrom, clickUrl, verifyClick } = await import("../src/track.js");
const { verifySvix } = await import("../api/resend.js");

test("a clinic with nothing saved gets every built-in, welcome/confirmation/reminder on", () => {
  const m = messagesOf(undefined);
  assert.deepEqual(m.map((x) => x.id), BUILTINS.map((b) => b.id));
  assert.deepEqual(m.filter((x) => x.on).map((x) => x.id), ["welcome", "confirmation", "reminder"]);
});

test("the old {welcome:{on}, reminder:{hour}} shape is migrated", () => {
  const m = messagesOf({ welcome: { on: false }, reminder: { on: true, hour: 15 } });
  assert.equal(m.find((x) => x.id === "welcome").on, false);
  assert.equal(m.find((x) => x.id === "reminder").timing.hour, 15);
});

test("saved lists keep their order and custom messages; junk ids are dropped; missing built-ins come back", () => {
  const m = messagesOf([{ id: "m_abcd1234", name: "Open day", trigger: "lapsed", on: true }, { id: "../x", name: "bad" }, { id: "reminder", on: false }]);
  assert.equal(m[0].id, "m_abcd1234");
  assert.ok(!m.some((x) => x.id === "../x"));
  assert.equal(m.find((x) => x.id === "reminder").on, false);
  assert.ok(m.some((x) => x.id === "welcome"));
});

test("timings are clamped to what the engine can do", () => {
  const r = normaliseRule({ id: "m_aaaa1111", trigger: "before", timing: { mode: "day", days: 99, hour: 3 } });
  assert.deepEqual(r.timing, { mode: "day", days: 14, hour: 6 });
  assert.deepEqual(normaliseRule({ id: "m_aaaa1111", trigger: "lapsed", timing: { weeks: "x" } }).timing, { weeks: 8, hour: 10 });
});

test("blocks: unknown types removed, links cleaned, ids in who lists must be numbers", () => {
  const r = normaliseRule({ id: "m_aaaa1111", trigger: "booked", who: { types: ["12", "1; drop", 5] }, content: { blocks: [{ t: "script" }, { t: "button", url: "javascript:x" }, { t: "image", src: "file:///etc/passwd", width: 500 }] } });
  assert.deepEqual(r.who.types, ["12", "5"]);
  assert.equal(r.content.blocks.length, 2);
  assert.equal(r.content.blocks[0].url, "");
  assert.equal(r.content.blocks[1].src, "");
  assert.equal(r.content.blocks[1].width, 100);
});

test("cleanUrl keeps http(s), mailto, tel and our tags; adds https to www.", () => {
  assert.equal(cleanUrl("www.example.nz"), "https://www.example.nz");
  assert.equal(cleanUrl("{booking_url}"), "{booking_url}");
  assert.equal(cleanUrl("tel:+64 9 123 4567"), "tel:+64 9 123 4567");
  assert.equal(cleanUrl("data:text/html,x"), "");
});

test("a new message starts off, with a fresh id and the trigger's own wording", () => {
  const s = starterFor("dna");
  assert.match(s.id, /^m_[a-z0-9]{4,16}$/);
  assert.equal(s.on, false);
  assert.equal(s.trigger, "dna");
  assert.ok(s.content.blocks.length > 0);
});

test("settings: colours must be hex, fonts must be known, test mode by default", () => {
  const s = normaliseSettings({ brand: { colour: "url(x)", headingFont: "comic", logo: "javascript:x" } });
  assert.match(s.brand.colour, /^#[0-9a-f]{6}$/i);
  assert.equal(s.mode, "test");
  assert.equal(s.brand.logo, "");
});

test("tracking tokens: a token names one row and can't be forged", () => {
  const t = tokenFor(42);
  assert.equal(idFrom(t), "42");
  assert.equal(idFrom("43" + t.slice(2)), null);
  assert.equal(idFrom("42.nope"), null);
});

test("click links can't be turned into an open redirect", () => {
  const t = tokenFor(7), u = clickUrl("https://m.example.nz", t, "https://book.example.nz");
  const q = new URL(u).searchParams;
  assert.deepEqual(verifyClick(q.get("c"), q.get("u"), q.get("h")), { id: "7", url: "https://book.example.nz" });
  assert.equal(verifyClick(q.get("c"), Buffer.from("https://evil.example").toString("base64url"), q.get("h")), null);
});

test("Resend webhooks are only accepted with a valid, fresh Svix signature", () => {
  const secret = "whsec_" + Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");
  const ts = String(Math.floor(Date.now() / 1000)), body = '{"type":"email.bounced"}';
  const sig = crypto.createHmac("sha256", Buffer.from("0123456789abcdef0123456789abcdef")).update(`msg_1.${ts}.${body}`).digest("base64");
  assert.equal(verifySvix(secret, "msg_1", ts, `v1,${sig}`, body), true);
  assert.equal(verifySvix(secret, "msg_1", ts, `v1,${sig}`, body + " "), false);
  assert.equal(verifySvix(secret, "msg_1", String(Number(ts) - 3600), `v1,${sig}`, body), false);
  assert.equal(verifySvix("", "msg_1", ts, `v1,${sig}`, body), false);
});
