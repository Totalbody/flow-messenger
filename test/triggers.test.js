import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, looksLikeFirstVisit } from "../src/triggers.js";
import { settingsOf } from "../src/settings.js";
import { atLocal, localDay, outOfQuietHours } from "../src/time.js";

const tz = "Pacific/Auckland";
const settings = settingsOf({});
const now = atLocal("2026-11-23", 14, 0, tz); // Mon 2pm NZ
const since = new Date(now - 5 * 60e3);
const appt = (o) => ({ id: "1", startsAt: atLocal("2026-11-26", 9, 30, tz), createdAt: new Date(now - 60e3), typeName: "Follow-up", isFirstVisit: false, ...o });

test("a new booking gets a confirmation now and a reminder at 10am the day before", () => {
  const r = decide(appt(), { now, tz, settings, since });
  assert.deepEqual(r.map((x) => x.kind), ["confirmation", "reminder"]);
  assert.equal(r[0].sendAt.getTime(), now.getTime());
  assert.equal(r[1].sendAt.getTime(), atLocal("2026-11-25", 10, 0, tz).getTime());
});

test("a new patient's first visit gets a welcome instead of a confirmation", () => {
  const r = decide(appt({ typeName: "Initial consultation", isFirstVisit: true }), { now, tz, settings, since });
  assert.deepEqual(r.map((x) => x.kind), ["welcome", "reminder"]);
});

test("an initial type for a returning patient is just a confirmation", () => {
  const r = decide(appt({ typeName: "Initial consultation", isFirstVisit: false }), { now, tz, settings, since });
  assert.equal(r[0].kind, "confirmation");
});

test("an older booking that only shows up for tomorrow's reminders is not confirmed again", () => {
  const r = decide(appt({ createdAt: new Date(now - 10 * 864e5) }), { now, tz, settings, since });
  assert.equal(r.find((x) => x.kind === "welcome"), undefined);
});

test("a moved appointment is keyed by its new time", () => {
  const a = decide(appt(), { now, tz, settings, since });
  const b = decide(appt({ startsAt: atLocal("2026-11-27", 9, 30, tz) }), { now, tz, settings, since });
  assert.notEqual(a[0].ref, b[0].ref);
});

test("booked today for tomorrow, after 10am: no separate reminder (the confirmation covers it)", () => {
  const r = decide(appt({ startsAt: atLocal("2026-11-24", 9, 0, tz) }), { now, tz, settings, since });
  assert.deepEqual(r.map((x) => x.kind), ["confirmation"]);
});

test("same-day bookings get no reminder", () => {
  const r = decide(appt({ startsAt: atLocal("2026-11-23", 17, 0, tz) }), { now, tz, settings, since });
  assert.deepEqual(r.map((x) => x.kind), ["confirmation"]);
});

test("cancelled, missed or past visits queue nothing", () => {
  assert.equal(decide(appt({ cancelled: true }), { now, tz, settings, since }).length, 0);
  assert.equal(decide(appt({ dna: true }), { now, tz, settings, since }).length, 0);
  assert.equal(decide(appt({ startsAt: new Date(now - 1) }), { now, tz, settings, since }).length, 0);
});

test("switched-off messages are not queued", () => {
  const s = settingsOf({ settings: { messages: { reminder: { on: false } } } });
  assert.deepEqual(decide(appt(), { now, tz, settings: s, since }).map((x) => x.kind), ["confirmation"]);
});

test("a booking made at 11pm waits until 8am", () => {
  const late = atLocal("2026-11-23", 23, 0, tz);
  const r = decide(appt(), { now: late, tz, settings, since: new Date(late - 60e3) });
  assert.equal(r[0].sendAt.getTime(), atLocal("2026-11-24", 8, 0, tz).getTime());
});

test("first-visit words", () => {
  assert.ok(looksLikeFirstVisit("1. FREE initial ACC consultation", settings.firstVisitWords));
  assert.ok(!looksLikeFirstVisit("Initial follow up", settings.firstVisitWords));
  assert.ok(!looksLikeFirstVisit("Standard consult", settings.firstVisitWords));
});

test("clinic-local times hold across daylight saving", () => {
  assert.equal(atLocal("2026-07-01", 10, 0, tz).toISOString(), "2026-06-30T22:00:00.000Z"); // NZST +12
  assert.equal(atLocal("2026-12-01", 10, 0, tz).toISOString(), "2026-11-30T21:00:00.000Z"); // NZDT +13
  assert.equal(localDay(new Date("2026-11-30T21:00:00Z"), tz), "2026-12-01");
  assert.equal(atLocal("2026-12-01", 10, 0, "Australia/Sydney").toISOString(), "2026-11-30T23:00:00.000Z");
  assert.equal(outOfQuietHours(atLocal("2026-12-01", 6, 0, tz), tz).toISOString(), atLocal("2026-12-01", 8, 0, tz).toISOString());
});
