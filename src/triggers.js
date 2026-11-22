// Pure trigger rules. Given what Cliniko says changed, decide which messages to
// queue and when. No I/O here, so every rule is tested in test/triggers.test.js.

import { localDay, addDays, atLocal, outOfQuietHours } from "./time.js";

// appt: { id, startsAt (Date), createdAt (Date), cancelled (bool), dna (bool),
//         typeName, isFirstVisit (bool) }
// ctx:  { now (Date), tz, settings, since (Date|null) — last check }
export function decide(appt, ctx) {
  const { now, tz, settings } = ctx;
  const out = [];
  if (appt.cancelled || appt.dna) return out;
  if (appt.startsAt <= now) return out; // nothing to say about a visit that has started

  const on = (k) => settings.messages[k]?.on;
  const isNew = !ctx.since || appt.createdAt > ctx.since;
  const first = appt.isFirstVisit && looksLikeFirstVisit(appt.typeName, settings.firstVisitWords);

  // Welcome replaces the confirmation for a brand-new patient's first visit.
  if (isNew && first && on("welcome")) {
    out.push({ kind: "welcome", ref: appt.id, sendAt: outOfQuietHours(now, tz, settings.quiet) });
  } else if (on("confirmation")) {
    // Keyed by the start time, so a moved appointment is confirmed again.
    out.push({ kind: "confirmation", ref: `${appt.id}@${appt.startsAt.toISOString()}`, sendAt: outOfQuietHours(now, tz, settings.quiet) });
  }

  // Reminder: at the clinic's hour on the local day before the visit.
  if (on("reminder")) {
    const dayBefore = addDays(localDay(appt.startsAt, tz), -1);
    let at = atLocal(dayBefore, settings.messages.reminder.hour ?? 10, 0, tz);
    // Booked after reminder time (e.g. today for tomorrow): remind now, if it
    // would still arrive before the visit and not as the confirmation lands.
    const booked = at < now;
    if (booked) at = outOfQuietHours(now, tz, settings.quiet);
    const sameDayAsBooking = localDay(appt.startsAt, tz) === localDay(now, tz);
    if (at < appt.startsAt && !sameDayAsBooking && !(booked && isNew)) {
      out.push({ kind: "reminder", ref: `${appt.id}@${appt.startsAt.toISOString()}`, sendAt: at });
    }
  }
  return out;
}

export function looksLikeFirstVisit(typeName, words) {
  const n = String(typeName || "").toLowerCase();
  if (/follow|review|subsequent/.test(n)) return false;
  return (words || []).some((w) => n.includes(String(w).toLowerCase()));
}
