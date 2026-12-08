import { test } from "node:test";
import assert from "node:assert/strict";
import { decideAppointment, decideLapsed, decidePaid, decideBirthday } from "../src/triggers.js";
import { BUILTINS, normaliseRule } from "../src/messages.js";
import { atLocal } from "../src/time.js";

// Switching sending on starts clean (owner, 9 Dec: "if I turn on the emails again … will it start
// randomly firing off?"): an email whose own time was before sending went on is never sent late.
const tz = "Pacific/Auckland";
const now = atLocal("2026-12-09", 14, 0, tz); // 2pm
const rule = (id, over = {}) => normaliseRule({ ...BUILTINS.find((m) => m.id === id), on: true, ...over }, BUILTINS.find((m) => m.id === id));
const old = { now, tz, quiet: { from: 21, to: 8 } };
const fresh = { ...old, startedAt: new Date(now - 60e3) }; // switched on a minute ago
// An older booking for tomorrow 9am: its reminder (10am today) has passed.
const tomorrow = { id: "1", patientId: "7", startsAt: atLocal("2026-12-10", 9, 0, tz), isNew: false, prevStarts: [], isFirstVisit: false };
const kinds = (r) => r.picks.map((p) => p.rule.id);

test("a reminder whose time passed while sending was off is not sent late", () => {
  assert.deepEqual(kinds(decideAppointment(tomorrow, [rule("reminder")], old)), ["reminder"]); // as before: caught up
  assert.deepEqual(kinds(decideAppointment(tomorrow, [rule("reminder")], fresh)), []);
});

test("a reminder still to come is queued as usual after switching on", () => {
  const friday = { ...tomorrow, startsAt: atLocal("2026-12-11", 9, 0, tz) };
  const r = decideAppointment(friday, [rule("reminder")], fresh);
  assert.equal(r.picks[0].sendAt.getTime(), atLocal("2026-12-10", 10, 0, tz).getTime());
});

test("no thank-you, recall, receipt or birthday from before switching on", () => {
  const morning = { ...tomorrow, startsAt: atLocal("2026-12-09", 9, 0, tz), endsAt: atLocal("2026-12-09", 9, 30, tz) };
  assert.equal(decideAppointment(morning, [rule("after", { timing: { hours: 2 } })], fresh).picks.length, 0);
  assert.equal(decideAppointment(morning, [rule("after", { timing: { hours: 2 } })], old).picks.length, 1);
  const lapsed = rule("lapsed");
  const visit = { ...tomorrow, startsAt: atLocal("2026-12-09", 9, 0, tz) };
  visit.startsAt = new Date(atLocal("2026-12-09", 9, 0, tz) - lapsed.timing.weeks * 7 * 864e5);
  assert.equal(decideLapsed(visit, [lapsed], fresh).picks.length, 0);
  const inv = { id: "5", patientId: "7", closedAt: new Date(now - 3600e3) };
  assert.equal(decidePaid(inv, [rule("receipt")], fresh).picks.length, 0);
  assert.equal(decidePaid(inv, [rule("receipt")], old).picks.length, 1);
  const p = { id: "7", dob: "1980-12-09", archived: false, acceptsMarketing: true, lastVisit: new Date(now - 864e5).toISOString() };
  assert.equal(decideBirthday(p, "2026-12-09", [rule("birthday")], fresh).picks.length, 0);
  assert.equal(decideBirthday(p, "2026-12-09", [rule("birthday")], old).picks.length, 1);
});
