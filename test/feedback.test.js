import { test } from "node:test";
import assert from "node:assert/strict";
import { birthdayDates, isBirthday, decideBirthday, describe, startOfRef } from "../src/triggers.js";
import { messagesOf, normaliseRule, BUILTINS, SCORE_DEFAULTS } from "../src/messages.js";
import { renderEmail } from "../src/templates.js";
import { tokenFor, scoreUrl, verifyScore } from "../src/track.js";
import { nps } from "../src/nps.js";

process.env.MESSENGER_SEAL_KEY ||= "x".repeat(40);
const tz = "Pacific/Auckland";
const rule = (over = {}) => normaliseRule({ ...BUILTINS.find((m) => m.id === "birthday"), on: true, ...over }, BUILTINS.find((m) => m.id === "birthday"));

test("birthdays: one lookup per birth year, 29 February on the 28th when there's no 29th", () => {
  const d = birthdayDates("2026-06-15");
  assert.equal(d.length, 105);
  assert.equal(d[0], "2025-06-15");
  assert.ok(d.includes("1930-06-15"));
  const feb = birthdayDates("2027-02-28");
  assert.ok(feb.includes("2024-02-29") && feb.includes("2000-02-29") && !feb.includes("1900-02-29"));
  assert.ok(!birthdayDates("2028-02-28").some((x) => x.endsWith("02-29")));
  assert.ok(birthdayDates("2028-02-29").every((x) => ["2024", "2020", "2000"].includes(x.slice(0, 4)) || Number(x.slice(0, 4)) % 4 === 0));
  assert.ok(isBirthday("1990-06-15", "2026-06-15"));
  assert.ok(!isBirthday("1990-06-16", "2026-06-15"));
  assert.ok(isBirthday("2000-02-29", "2027-02-28"));
  assert.ok(!isBirthday("2000-02-29", "2028-02-28"));
  assert.ok(!isBirthday("2026-06-15", "2026-06-15"), "born today is not a birthday");
  assert.ok(!isBirthday("", "2026-06-15"));
});

test("birthdays: seen lately, consent when asked, once a year, at the hour", () => {
  const now = new Date("2026-06-14T20:00:00Z"); // 8am 15 June in Auckland
  const ctx = { now, tz, quiet: { from: 21, to: 8 } };
  const p = { id: "7", dob: "1980-06-15", lastVisit: "2026-01-10T01:00:00Z", acceptsMarketing: false };
  const { picks } = decideBirthday(p, "2026-06-15", [rule()], ctx);
  assert.equal(picks.length, 1);
  assert.equal(picks[0].ref, "b7@2026");
  assert.equal(picks[0].sendAt.toISOString(), "2026-06-14T21:00:00.000Z"); // 9am local
  assert.equal(decideBirthday({ ...p, lastVisit: "2023-01-10T01:00:00Z" }, "2026-06-15", [rule()], ctx).picks.length, 0);
  assert.equal(decideBirthday({ ...p, lastVisit: null }, "2026-06-15", [rule()], ctx).picks.length, 0);
  assert.equal(decideBirthday({ ...p, lastVisit: null }, "2026-06-15", [rule({ who: { seenMonths: 0 } })], ctx).picks.length, 1);
  assert.equal(decideBirthday(p, "2026-06-15", [rule({ options: { consentOnly: true } })], ctx).picks.length, 0);
  assert.equal(decideBirthday({ ...p, acceptsMarketing: true }, "2026-06-15", [rule({ options: { consentOnly: true } })], ctx).picks.length, 1);
  assert.equal(decideBirthday({ ...p, archived: true }, "2026-06-15", [rule()], ctx).picks.length, 0);
  // Noticed after the hour: sent now.
  const late = new Date("2026-06-15T02:00:00Z");
  assert.equal(decideBirthday(p, "2026-06-15", [rule()], { ...ctx, now: late }).picks[0].sendAt.toISOString(), late.toISOString());
  // Found in the evening's quiet hours: not wished tomorrow instead.
  assert.equal(decideBirthday(p, "2026-06-15", [rule()], { ...ctx, now: new Date("2026-06-15T10:30:00Z") }).picks.length, 0);
  assert.equal(startOfRef("b7@2026"), null);
});

test("birthday and feedback messages: built in, off, described in words", () => {
  const list = messagesOf([]);
  const b = list.find((m) => m.id === "birthday"), f = list.find((m) => m.id === "feedback");
  assert.equal(b.on, false); assert.equal(f.on, false);
  assert.equal(b.options.marketing, true);
  assert.deepEqual(b.timing, { hour: 9 });
  assert.equal(b.who.seenMonths, 24);
  assert.equal(describe(b), "On their birthday, at 9am · Seen in the past 24 months");
  assert.equal(f.trigger, "after");
  assert.equal(f.options.askEveryMonths, 3);
  assert.equal(f.options.alertLow, true);
  assert.match(describe(f), /At most once every 3 months/);
  const blank = normaliseRule({ trigger: "after", content: { blocks: [{ t: "score", question: "", low: "<b>", high: "" }] } });
  assert.deepEqual(blank.content.blocks[0], { t: "score", question: SCORE_DEFAULTS.question, low: "<b>", high: SCORE_DEFAULTS.high });
  assert.equal(blank.options.alertLow, true);
  assert.equal(normaliseRule({ trigger: "booked" }).options.askEveryMonths, undefined);
});

test("feedback email: eleven signed numbers; a changed link or number is refused", () => {
  const f = messagesOf([]).find((m) => m.id === "feedback");
  const token = tokenFor(42);
  const mail = renderEmail(f, { firstName: "Sam", tz }, { displayName: "Kowhai Physio" }, { appUrl: "https://m.example", token });
  const links = [...mail.html.matchAll(/href="(https:\/\/m\.example\/api\/feedback\?[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  assert.equal(links.length, 11);
  const u = new URL(links[9]);
  assert.deepEqual(verifyScore(u.searchParams.get("t"), u.searchParams.get("s"), u.searchParams.get("h")), { id: "42", score: 9 });
  assert.equal(verifyScore(u.searchParams.get("t"), "10", u.searchParams.get("h")), null);
  assert.equal(verifyScore(tokenFor(43), "9", u.searchParams.get("h")), null);
  assert.equal(verifyScore(token, "11", "x"), null);
  assert.equal(scoreUrl("https://m.example", token, 9), links[9]);
  assert.match(mail.html, /How likely are you to recommend Kowhai Physio/);
  assert.match(mail.text, /10: https:\/\/m\.example\/api\/feedback/);
  // A preview (no tracking) links nowhere.
  assert.ok(!renderEmail(f, { tz }, {}, {}).html.includes("/api/feedback"));
});

test("NPS: promoters less detractors, as a whole percentage", () => {
  assert.equal(nps([]).score, null);
  const r = nps([10, 9, 9, 8, 7, 6, 0, 10, 10, 3]);
  assert.deepEqual([r.responses, r.promoters, r.passives, r.detractors, r.score, r.average], [10, 5, 2, 3, 20, 7.2]);
  assert.equal(nps([6, 5]).score, -100);
});
