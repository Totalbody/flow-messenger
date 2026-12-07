// Pure trigger rules. Given an appointment (or a cancelled / missed one, or a
// patient's last visit) and the clinic's message rules, decide which messages
// to queue and when. No I/O here, so every rule is tested in test/triggers.test.js.

import { localDay, addDays, atLocal, outOfQuietHours } from "./time.js";
import { REASONS } from "./messages.js";
import { payerOk } from "./receipt.js";
import { describeAudience } from "./marketing-audience.js";

const H = 3600e3, MIN = 60e3;
const iso = (d) => d.toISOString();

// appt: { id, startsAt, endsAt, createdAt, isNew (created since the last check),
//         prevStarts: [ISO starts we already messaged about], typeId, practitionerId,
//         businessId, isFirstVisit (true | false | undefined = not looked up yet) }
// Returns { picks: [{ rule, ref, sendAt }], needsFirstVisit: bool }.
export function matchesWho(who, a) {
  if (who.patients === "new" && a.isFirstVisit !== true) return false;
  if (who.patients === "returning" && a.isFirstVisit !== false) return false;
  if (who.types?.length) {
    const has = who.types.includes(String(a.typeId));
    if (who.typesMode === "except" ? has : !has) return false;
  }
  if (who.practitioners?.length && !who.practitioners.includes(String(a.practitionerId))) return false;
  if (who.locations?.length && !who.locations.includes(String(a.businessId))) return false;
  // A type left out by a word in its name ("telehealth"). An unknown name never blocks.
  if (who.skipWords?.length && a.typeName) {
    const n = String(a.typeName).toLowerCase();
    if (who.skipWords.some((w) => n.includes(w))) return false;
  }
  if (who.reasons?.length && !who.reasons.includes(a.cancellationReason ? String(a.cancellationReason) : "none")) return false;
  return true;
}

// Which of these rules could still match once we know whether it's a first visit.
function screen(rules, a) {
  let needsFirstVisit = false;
  const ok = rules.filter((r) => {
    if (r.who.patients !== "all" && a.isFirstVisit === undefined) {
      if (matchesWho({ ...r.who, patients: "all" }, a)) needsFirstVisit = true;
      return false;
    }
    return matchesWho(r.who, a);
  });
  return { ok, needsFirstVisit };
}

export function decideAppointment(a, rules, ctx) {
  const { now, tz, quiet } = ctx;
  const out = { picks: [], needsFirstVisit: false };
  if (a.cancelled || a.dna || a.deleted) return out;
  const start = a.startsAt, end = a.endsAt || new Date(start.getTime() + 30 * MIN);
  const startIso = iso(start);
  const moved = (a.prevStarts || []).length > 0 && !a.prevStarts.includes(startIso);
  const sameDay = localDay(start, tz) === localDay(now, tz);
  const { ok, needsFirstVisit } = screen(rules.filter((r) => ["booked", "before", "after"].includes(r.trigger)), a);
  out.needsFirstVisit = needsFirstVisit;

  const booked = ok.filter((r) => r.trigger === "booked");
  // A welcome-type message (booked, for new patients) on a fresh booking stands in for a confirmation.
  const welcomed = a.isNew && booked.some((r) => r.who.patients === "new");
  for (const r of ok) {
    if (r.trigger === "booked") {
      if (start <= now || !(a.isNew || moved)) continue;
      if (r.options.skipIfWelcomed && welcomed && r.who.patients !== "new") continue;
      const at = outOfQuietHours(new Date(now.getTime() + r.timing.delayMins * MIN), tz, quiet);
      if (at >= start) continue;
      // A welcome is once per appointment; anything else follows the visit's time.
      out.picks.push({ rule: r, ref: r.who.patients === "new" ? a.id : `${a.id}@${startIso}`, sendAt: at });
    } else if (r.trigger === "before") {
      if (start <= now) continue;
      const t = r.timing;
      let at = t.mode === "hours" ? new Date(start.getTime() - t.hours * H) : atLocal(addDays(localDay(start, tz), -t.days), t.hour, 0, tz);
      if (at < now) {
        // Too late for its time. A fresh booking already got its confirmation;
        // an older one we only just noticed is reminded now, if that still helps.
        if (a.isNew) continue;
        if (t.mode === "day" && sameDay) continue;
        if (t.mode === "hours" && start - now < 30 * MIN) continue;
        at = now;
      }
      const held = outOfQuietHours(at, tz, quiet);
      at = held < start ? held : at; // email is silent: if waiting would miss the visit, don't wait
      out.picks.push({ rule: r, ref: `${a.id}@${startIso}`, sendAt: at });
    } else if (r.trigger === "after") {
      const t = r.timing;
      let at = t.mode === "day" ? atLocal(addDays(localDay(start, tz), t.days), t.hour, 0, tz) : new Date(end.getTime() + t.hours * H);
      if (at < now) {
        if (now - at > 12 * H) continue; // never send a stale thank-you
        at = now;
      }
      out.picks.push({ rule: r, ref: `${a.id}@${startIso}`, sendAt: outOfQuietHours(at, tz, quiet) });
    }
  }
  return out;
}

// A cancellation we've just seen. a.cancelledAt is when Cliniko recorded it.
export function decideCancelled(a, rules, ctx) {
  const { now, tz, quiet, since } = ctx;
  const out = { picks: [], needsFirstVisit: false };
  if (!a.cancelledAt || a.deleted) return out;
  if (since && a.cancelledAt <= since) return out;      // already handled last time
  if (a.startsAt <= a.cancelledAt) return out;            // tidying up a past visit, not a real cancellation
  if (now - a.cancelledAt > 24 * H) return out;
  const { ok, needsFirstVisit } = screen(rules.filter((r) => r.trigger === "cancelled"), a);
  out.needsFirstVisit = needsFirstVisit;
  for (const r of ok) {
    const t = r.timing;
    const due = t.mode === "day" ? atLocal(addDays(localDay(a.cancelledAt, tz), t.days), t.hour, 0, tz) : new Date(a.cancelledAt.getTime() + t.delayMins * MIN);
    const at = new Date(Math.max(now.getTime(), due.getTime()));
    out.picks.push({ rule: r, ref: a.id, sendAt: outOfQuietHours(at, tz, quiet) });
  }
  return out;
}

// Marked "did not arrive" since the last check.
export function decideDna(a, rules, ctx) {
  const { now, tz, quiet } = ctx;
  const out = { picks: [], needsFirstVisit: false };
  if (!a.dna || a.cancelled || a.deleted) return out;
  if (a.startsAt > now || now - a.startsAt > 3 * 24 * H) return out; // only a recent visit
  const { ok, needsFirstVisit } = screen(rules.filter((r) => r.trigger === "dna"), a);
  out.needsFirstVisit = needsFirstVisit;
  for (const r of ok) {
    out.picks.push({ rule: r, ref: a.id, sendAt: outOfQuietHours(new Date(now.getTime() + r.timing.delayMins * MIN), tz, quiet) });
  }
  return out;
}

// A visit that happened exactly `weeks` ago (local day). Whether the patient
// has been back since is checked against Cliniko when the message is due.
export function decideLapsed(a, rules, ctx) {
  const { now, tz, quiet } = ctx;
  const out = { picks: [], needsFirstVisit: false };
  if (a.cancelled || a.dna || a.deleted || !a.patientId) return out;
  const today = localDay(now, tz), visitDay = localDay(a.startsAt, tz);
  const { ok, needsFirstVisit } = screen(rules.filter((r) => r.trigger === "lapsed" && addDays(today, -7 * r.timing.weeks) === visitDay), a);
  out.needsFirstVisit = needsFirstVisit;
  for (const r of ok) {
    let at = atLocal(today, r.timing.hour, 0, tz);
    if (at < now) at = now;
    out.picks.push({ rule: r, ref: `p${a.patientId}@${visitDay}`, sendAt: outOfQuietHours(at, tz, quiet) });
  }
  return out;
}

// An invoice that became paid since the last check: a receipt per matching rule.
// inv: { id, closedAt (when Cliniko marked it paid), patientId, typeId, typeName,
//        practitionerId, businessId, invoiceTo, patientNames }
// One receipt per invoice (ref "i<id>"); not sent more than 3 days late.
export function decidePaid(inv, rules, ctx) {
  const { now, tz, quiet } = ctx;
  const out = { picks: [], needsFirstVisit: false };
  if (!inv.closedAt || !inv.patientId) return out;
  for (const r of rules) {
    if (r.trigger !== "paid" || !matchesWho(r.who, inv) || !payerOk(r.who, inv)) continue;
    const due = new Date(inv.closedAt.getTime() + r.timing.delayMins * MIN);
    if (now - due > 3 * 24 * H) continue;
    const at = new Date(Math.max(now.getTime(), due.getTime()));
    out.picks.push({ rule: r, ref: `i${inv.id}`, sendAt: outOfQuietHours(at, tz, quiet), dueAt: due });
  }
  return out;
}

// The appointment start a queued ref was about ("<id>@<ISO>"), or null.
export const startOfRef = (ref) => { const i = String(ref).indexOf("@"); return i > 0 && !String(ref).startsWith("p") ? String(ref).slice(i + 1) : null; };

// "1 day before at 10am · New patients · 2 appointment types"
export function describe(rule, names = {}) {
  if (rule.trigger === "campaign") return describeAudience(rule.who, names);
  const t = rule.timing, hr = (h) => `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;
  const mins = (m) => (m === 0 ? "straight away" : m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"} later` : `${m} minutes later`);
  const when = {
    booked: () => `When booked, ${mins(t.delayMins)}`,
    before: () => (t.mode === "hours" ? `${t.hours} hour${t.hours === 1 ? "" : "s"} before` : `${t.days === 1 ? "The day" : `${t.days} days`} before, at ${hr(t.hour)}`),
    after: () => (t.mode === "day" ? `${t.days === 1 ? "The day" : `${t.days} days`} after, at ${hr(t.hour)}` : `${t.hours} hour${t.hours === 1 ? "" : "s"} after`),
    cancelled: () => (t.mode === "day" ? `${t.days === 1 ? "The day" : `${t.days} days`} after a cancellation, at ${hr(t.hour)}` : `When cancelled, ${mins(t.delayMins)}`),
    dna: () => `After a missed visit, ${mins(t.delayMins)}`,
    lapsed: () => `${t.weeks} week${t.weeks === 1 ? "" : "s"} after their last visit, at ${hr(t.hour)}`,
    paid: () => `When an invoice is paid, ${mins(t.delayMins)}`,
  }[rule.trigger]();
  const who = [];
  if (rule.who.patients === "new") who.push("New patients");
  if (rule.who.patients === "returning") who.push("Returning patients");
  const n = rule.who.types.length;
  if (n) {
    const list = rule.who.types.map((id) => names[id]).filter(Boolean);
    const label = list.length === n && n <= 2 ? list.join(", ") : `${n} appointment type${n === 1 ? "" : "s"}`;
    who.push(rule.who.typesMode === "except" ? `Not ${label}` : label);
  }
  if (rule.who.skipWords?.length) who.push(`Not types named ${rule.who.skipWords.map((w) => `"${w}"`).join(", ")}`);
  if (rule.trigger === "paid") {
    if (rule.who.billedTo !== "any") who.push("Billed to the patient");
    const ps = rule.who.skipPayers || [];
    if (ps.length) who.push(`Not billed to ${ps.slice(0, 2).join(", ")}${ps.length > 2 ? ` and ${ps.length - 2} more` : ""}`);
  }
  const rs = rule.who.reasons || [];
  if (rs.length) who.push(rs.length <= 2 ? `Reason: ${rs.map((x) => (REASONS[x] || x).toLowerCase()).join(", ")}` : `${rs.length} cancellation reasons`);
  if (rule.who.practitioners.length) who.push(`${rule.who.practitioners.length} practitioner${rule.who.practitioners.length === 1 ? "" : "s"}`);
  if (rule.who.locations.length) who.push(`${rule.who.locations.length} location${rule.who.locations.length === 1 ? "" : "s"}`);
  return [when, ...(who.length ? who : ["Everyone"])].join(" · ");
}
