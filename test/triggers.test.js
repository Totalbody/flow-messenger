import { test } from "node:test";
import assert from "node:assert/strict";
import { decideAppointment, decideCancelled, decideDna, decideLapsed, matchesWho, describe, startOfRef } from "../src/triggers.js";
import { BUILTINS, normaliseRule } from "../src/messages.js";
import { atLocal } from "../src/time.js";

const tz = "Pacific/Auckland";
const quiet = { from: 21, to: 8 };
const now = atLocal("2026-11-23", 14, 0, tz); // Mon 2pm NZ
const ctx = { now, tz, quiet, since: new Date(now - 5 * 60e3) };
const rule = (id, over = {}) => normaliseRule({ ...BUILTINS.find((m) => m.id === id), on: true, ...over }, BUILTINS.find((m) => m.id === id));
const defaults = BUILTINS.filter((m) => m.on).map((m) => normaliseRule(m, m));
const appt = (o) => ({ id: "1", patientId: "77", startsAt: atLocal("2026-11-26", 9, 30, tz), createdAt: new Date(now - 60e3), typeId: "10", practitionerId: "20", businessId: "30", isNew: true, prevStarts: [], isFirstVisit: false, ...o });
const kinds = (r) => r.picks.map((p) => p.rule.id);

test("a new booking from a returning patient: confirmation now, reminder at 10am the day before", () => {
  const r = decideAppointment(appt(), defaults, ctx);
  assert.deepEqual(kinds(r), ["confirmation", "reminder"]);
  assert.equal(r.picks[0].sendAt.getTime(), now.getTime());
  assert.equal(r.picks[1].sendAt.getTime(), atLocal("2026-11-25", 10, 0, tz).getTime());
});

test("a new patient gets the welcome and not a confirmation as well", () => {
  const r = decideAppointment(appt({ isFirstVisit: true }), defaults, ctx);
  assert.deepEqual(kinds(r), ["welcome", "reminder"]);
});

test("until we know whether it's a first visit, new/returning rules wait for the lookup", () => {
  const r = decideAppointment(appt({ isFirstVisit: undefined }), defaults, ctx);
  assert.equal(r.needsFirstVisit, true);
  assert.ok(!kinds(r).includes("welcome"));
});

test("an older booking we only notice now is reminded, not confirmed again", () => {
  const r = decideAppointment(appt({ isNew: false, startsAt: atLocal("2026-11-24", 9, 0, tz) }), defaults, ctx);
  assert.deepEqual(kinds(r), ["reminder"]);
  assert.equal(r.picks[0].sendAt.getTime(), now.getTime());
});

test("a moved appointment is confirmed again and keyed by its new time", () => {
  const first = decideAppointment(appt(), defaults, ctx);
  const moved = decideAppointment(appt({ isNew: false, prevStarts: [atLocal("2026-11-26", 9, 30, tz).toISOString()], startsAt: atLocal("2026-11-27", 9, 30, tz) }), defaults, ctx);
  assert.ok(kinds(moved).includes("confirmation"));
  assert.notEqual(first.picks[0].ref, moved.picks.find((p) => p.rule.id === "confirmation").ref);
  assert.equal(startOfRef(moved.picks[0].ref), atLocal("2026-11-27", 9, 30, tz).toISOString());
});

test("a welcome is keyed to the appointment, so moving it doesn't welcome them twice", () => {
  const r = decideAppointment(appt({ isFirstVisit: true }), defaults, ctx);
  assert.equal(r.picks.find((p) => p.rule.id === "welcome").ref, "1");
});

test("booked today for tomorrow after 10am: no reminder on top of the confirmation", () => {
  const r = decideAppointment(appt({ startsAt: atLocal("2026-11-24", 9, 0, tz) }), defaults, ctx);
  assert.deepEqual(kinds(r), ["confirmation"]);
});

test("hours-before reminders: 2 hours before the visit", () => {
  const r = decideAppointment(appt({ startsAt: atLocal("2026-11-26", 14, 0, tz) }), [rule("reminder", { timing: { mode: "hours", hours: 2 } })], ctx);
  assert.equal(r.picks[0].sendAt.getTime(), atLocal("2026-11-26", 12, 0, tz).getTime());
});

test("quiet hours hold a message for the morning unless that would miss the visit", () => {
  const late = atLocal("2026-11-23", 22, 0, tz);
  const r = decideAppointment(appt({ createdAt: late }), defaults, { ...ctx, now: late });
  assert.equal(r.picks[0].sendAt.getTime(), atLocal("2026-11-24", 8, 0, tz).getTime());
  const early = decideAppointment(appt({ isNew: false, startsAt: atLocal("2026-11-24", 7, 0, tz) }), [rule("reminder", { timing: { mode: "hours", hours: 3 } })], { ...ctx, now: late });
  assert.ok(early.picks[0].sendAt < atLocal("2026-11-24", 7, 0, tz));
});

test("a thank-you goes the set hours after the visit ends, never stale", () => {
  const after = rule("after");
  const done = appt({ isNew: false, startsAt: atLocal("2026-11-23", 10, 0, tz), endsAt: atLocal("2026-11-23", 10, 45, tz) });
  const r = decideAppointment(done, [after], ctx);
  assert.equal(r.picks[0].sendAt.getTime(), now.getTime(), "ended 10:45 + 3h is already past, so it goes now");
  const later = decideAppointment({ ...done, startsAt: atLocal("2026-11-23", 12, 0, tz), endsAt: atLocal("2026-11-23", 12, 30, tz) }, [after], ctx);
  assert.equal(later.picks[0].sendAt.getTime(), atLocal("2026-11-23", 15, 30, tz).getTime());
  const old = decideAppointment(appt({ isNew: false, startsAt: atLocal("2026-11-20", 10, 0, tz) }), [after], ctx);
  assert.equal(old.picks.length, 0);
});

test("who: appointment types only / except, practitioners and locations", () => {
  const a = appt();
  assert.equal(matchesWho({ patients: "all", types: ["10"], typesMode: "only", practitioners: [], locations: [] }, a), true);
  assert.equal(matchesWho({ patients: "all", types: ["10"], typesMode: "except", practitioners: [], locations: [] }, a), false);
  assert.equal(matchesWho({ patients: "all", types: [], practitioners: ["99"], locations: [] }, a), false);
  assert.equal(matchesWho({ patients: "all", types: [], practitioners: [], locations: ["30"] }, a), true);
  assert.equal(matchesWho({ patients: "new", types: [], practitioners: [], locations: [] }, a), false);
});

test("a cancelled visit: only once, only a real cancellation of a future visit, delay honoured", () => {
  const c = rule("cancelled");
  const cancelledAt = new Date(now - 60e3);
  const r = decideCancelled(appt({ cancelledAt }), [c], ctx);
  assert.equal(r.picks.length, 1);
  assert.equal(r.picks[0].sendAt.getTime(), cancelledAt.getTime() + 60 * 60e3);
  assert.equal(decideCancelled(appt({ cancelledAt: new Date(now - 10 * 60e3) }), [c], ctx).picks.length, 0, "seen last check");
  assert.equal(decideCancelled(appt({ cancelledAt, startsAt: new Date(now - 864e5) }), [c], ctx).picks.length, 0, "past visit tidied up");
});

test("a missed visit is followed up, but not one from last week", () => {
  const d = rule("dna");
  assert.equal(decideDna(appt({ dna: true, startsAt: new Date(now - 3600e3) }), [d], ctx).picks.length, 1);
  assert.equal(decideDna(appt({ dna: true, startsAt: new Date(now - 6 * 864e5) }), [d], ctx).picks.length, 0);
  assert.equal(decideDna(appt({ dna: false, startsAt: new Date(now - 3600e3) }), [d], ctx).picks.length, 0);
});

test("haven't been back: picks the visit exactly N weeks ago, keyed per patient and visit day", () => {
  const l = rule("lapsed");
  const visit = atLocal("2026-09-28", 11, 0, tz); // 8 weeks before 23 Nov
  const r = decideLapsed(appt({ isNew: false, startsAt: visit }), [l], { ...ctx, now: atLocal("2026-11-23", 7, 0, tz) });
  assert.equal(r.picks.length, 1);
  assert.equal(r.picks[0].ref, "p77@2026-09-28");
  assert.equal(r.picks[0].sendAt.getTime(), atLocal("2026-11-23", 10, 0, tz).getTime());
  assert.equal(decideLapsed(appt({ isNew: false, startsAt: atLocal("2026-09-29", 11, 0, tz) }), [l], ctx).picks.length, 0);
  assert.equal(startOfRef(r.picks[0].ref), null);
});

test("describe() reads like a sentence", () => {
  assert.equal(describe(rule("reminder")), "The day before, at 10am · Everyone");
  assert.equal(describe(rule("welcome")), "When booked, straight away · New patients");
  assert.equal(describe(rule("lapsed")), "8 weeks after their last visit, at 10am · Everyone");
  const typed = rule("confirmation", { who: { patients: "all", types: ["10"], typesMode: "except" } });
  assert.equal(describe(typed, { 10: "Massage" }), "When booked, straight away · Not Massage");
});
