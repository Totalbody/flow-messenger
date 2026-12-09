// The engine. Every 5 minutes, for each clinic: ask Cliniko what changed, run
// the clinic's message rules over it, queue what matched; once a day also look
// at the visits the timed messages need (reminders, thank-yous, haven't-been-
// back). Then send whatever is due, checking each one with Cliniko first.
import { db, ensureSchema } from "./db.js";
import { open } from "./seal.js";
import { client, linkId } from "./cliniko.js";
import { decideAppointment, decideCancelled, decideDna, decideLapsed, decidePaid, decideBirthday, birthdayDates } from "./triggers.js";
import { receiptFrom, refreshReceipt, currencyFor } from "./receipt.js";
import { settingsOf, normaliseSettings } from "./settings.js";
import { localDay, addDays, atLocal, friendly } from "./time.js";
import { sendEmail, mainAddress, newsletterAddress, senderRefused } from "./send.js";
import { appUrl } from "./track.js";
import { composeEmail } from "./compose.js";
import { formLinkFor, formNote } from "./flow-forms.js";
import { FORM_TRIGGERS } from "./messages.js";
import { sendNewsletters } from "./newsletter.js";
import { syncPatients } from "./patient-sync.js";

const MIN = 60e3, H = 3600e3;
const OVERLAP_MS = 2 * MIN;         // re-read a little of the last window; the queue's unique key absorbs repeats
const FIRST_LOOKBACK_MS = 15 * MIN; // a new clinic is not sent a backlog
const HORIZON_MS = 30 * H;          // timed messages are queued about a day ahead; the daily pass does the rest
const APPTS = "individual_appointments";
const q = (conds, per = 100) => `/${APPTS}?${conds.map((c) => `q[]=${encodeURIComponent(c)}`).join("&")}&per_page=${per}`;
const count = (j) => j?.total_entries ?? (j?.[APPTS] || []).length;
const VISIT_TRIGGERS = ["booked", "before", "after"];
const INVOICE_DAYS = 30;            // receipts are for invoices issued in the last month (a patient merge restamps old ones)
const PAID_GRACE_MS = 48 * H;       // a payment typed in later than it was taken is still caught; the queue key stops repeats
const BIRTHDAY_DATES_PER_RUN = 20; // a day's birthdays are ~105 lookups (one per birth year), spread over a few runs
const INVOICES = (conds) => `/invoices?${conds.map((c) => `q[]=${encodeURIComponent(c)}`).join("&")}&per_page=100`;

export async function runAll({ budgetMs = 240_000 } = {}) {
  await ensureSchema();
  const started = Date.now();
  const { rows } = await db().query("SELECT * FROM clinics WHERE active ORDER BY checked_at NULLS FIRST");
  const out = [];
  for (const clinic of rows) {
    if (Date.now() - started > budgetMs) { out.push({ clinic: clinic.id, skipped: "time" }); continue; }
    try { out.push({ clinic: clinic.id, ...(await checkClinic(clinic)) }); }
    catch (e) { out.push({ clinic: clinic.id, error: e.message }); }
  }
  const left = () => budgetMs - (Date.now() - started);
  // Appointment emails first (they're due at a time), then newsletters, then keeping patient copies current.
  const sent = await sendDue({ budgetMs: Math.max(20_000, left() - 60_000) });
  const newsletters = await sendNewsletters({ budgetMs: Math.max(15_000, left() - 40_000) }).catch((e) => ({ error: e.message }));
  const copies = await syncPatients({ budgetMs: Math.max(15_000, left()) }).catch((e) => ({ error: e.message }));
  return { clinics: out, sent, newsletters, copies };
}

// Which local days the once-a-day pass has to look at.
function dailyDays(rules, today) {
  const days = new Set();
  for (const r of rules) {
    const t = r.timing;
    if (r.trigger === "before") {
      if (t.mode === "hours") for (let i = 0; i <= Math.ceil(t.hours / 24) + 1; i++) days.add(addDays(today, i));
      else days.add(addDays(today, t.days));
    } else if (r.trigger === "after") {
      if (t.mode === "day") days.add(addDays(today, -t.days));
      else { days.add(addDays(today, -1)); days.add(today); }
    } else if (r.trigger === "lapsed") days.add(addDays(today, -7 * t.weeks));
  }
  return [...days].sort();
}
// ["2026-12-01","2026-12-02","2026-12-05"] → [["2026-12-01","2026-12-02"],["2026-12-05","2026-12-05"]]
function ranges(days) {
  const out = [];
  for (const d of days) {
    const last = out[out.length - 1];
    if (last && addDays(last[1], 1) === d) last[1] = d; else out.push([d, d]);
  }
  return out;
}

function shape(raw, from) {
  return {
    id: String(raw.id),
    startsAt: new Date(raw.starts_at),
    endsAt: raw.ends_at ? new Date(raw.ends_at) : null,
    createdAt: new Date(raw.created_at),
    cancelledAt: raw.cancelled_at ? new Date(raw.cancelled_at) : null,
    cancellationReason: raw.cancellation_reason != null && raw.cancellation_reason !== "" ? String(raw.cancellation_reason) : null,
    cancelled: !!raw.cancelled_at, deleted: !!raw.deleted_at, dna: !!raw.did_not_arrive,
    isNew: new Date(raw.created_at) > from,
    patientId: linkId(raw, "patient"), typeId: linkId(raw, "appointment_type"),
    practitionerId: linkId(raw, "practitioner"), businessId: linkId(raw, "business"),
  };
}

function decideAll(raw, a, rules, ctx) {
  if (raw.deleted_at) return { picks: [], needsFirstVisit: false };
  if (raw.cancelled_at) return decideCancelled(a, rules, ctx);
  if (raw.did_not_arrive) return decideDna(a, rules, ctx);
  const x = decideAppointment(a, rules, ctx), y = decideLapsed(a, rules, ctx);
  return { picks: [...x.picks, ...y.picks], needsFirstVisit: x.needsFirstVisit || y.needsFirstVisit };
}

export async function checkClinic(clinic, now = new Date()) {
  const s = settingsOf(clinic);
  const rules = s.messages.filter((r) => r.on);
  const tz = clinic.timezone;
  const api = client(open(clinic.cliniko_key, `clinic:${clinic.id}`));
  const since = clinic.checked_at ? new Date(clinic.checked_at) : new Date(now - FIRST_LOOKBACK_MS);
  const fromD = new Date(since - OVERLAP_MS), from = fromD.toISOString();
  const today = localDay(now, tz);
  const daily = clinic.daily_on !== today;

  const paidRules = rules.filter((r) => r.trigger === "paid");
  const [changed, cancelled, deleted, invoices] = await Promise.all([
    api.all(q([`updated_at:>${from}`]), APPTS, 30),
    api.all(q([`cancelled_at:>${from}`]), APPTS, 30),
    api.all(q([`deleted_at:>${from}`]), APPTS, 10).catch(() => []),
    paidRules.length ? api.all(INVOICES(["status:=20", `updated_at:>${from}`, `issue_date:>=${addDays(today, -INVOICE_DAYS)}`]), "invoices", 10) : [],
  ]);
  const dayRows = [];
  if (daily && rules.length) {
    for (const [a, b] of ranges(dailyDays(rules, today))) {
      dayRows.push(...await api.all(q([`starts_at:>=${atLocal(a, 0, 0, tz).toISOString()}`, `starts_at:<${atLocal(addDays(b, 1), 0, 0, tz).toISOString()}`]), APPTS, 30));
    }
  }

  // A cancelled, deleted or missed visit takes its pending visit messages with it.
  const gone = [[cancelled, "appointment cancelled"], [deleted, "appointment deleted"], [changed.filter((a) => a.did_not_arrive), "didn't arrive"]];
  for (const [list, reason] of gone) {
    const ids = list.map((a) => String(a.id));
    if (ids.length) await db().query("UPDATE queue SET status='skipped', reason=$3 WHERE clinic_id=$1 AND status='pending' AND appointment_id = ANY($2) AND trigger = ANY($4)", [clinic.id, ids, reason, VISIT_TRIGGERS]);
  }

  const cache = new Map();
  const look = (path) => { if (!cache.has(path)) cache.set(path, api.get(path).catch(() => null)); return cache.get(path); };
  const ctx = { now, tz, quiet: s.quiet, startedAt: clinic.sending_since ? new Date(clinic.sending_since) : null };

  // Receipts. A first check only looks at the last few minutes, like visits do.
  const paidFrom = new Date(fromD - (clinic.checked_at ? PAID_GRACE_MS : 0));
  const paid = invoices.length ? await queuePaid({ clinic, s, api, look, rules: paidRules, invoices, ctx, paidFrom }) : 0;

  // Birthdays: today's, a slice of birth years each run until the day is done.
  const birthdayRules = rules.filter((r) => r.trigger === "birthday");
  const birthdays = birthdayRules.length ? await queueBirthdays({ clinic, s, api, rules: birthdayRules, ctx, today }) : 0;

  // Newest information wins: the daily list, then what changed, then cancellations.
  const byId = new Map();
  for (const raw of [...dayRows, ...changed, ...deleted, ...cancelled]) byId.set(String(raw.id), raw);
  if (!byId.size) { await markChecked(clinic, now, daily, today); return { changed: changed.length, cancelled: cancelled.length, daily: daily ? 0 : null, queued: paid + birthdays, ...(paidRules.length ? { invoices: invoices.length } : {}) }; }

  // What start times we already wrote to each appointment's patient about.
  const { rows: prevRows } = await db().query(
    `SELECT appointment_id, array_agg(DISTINCT coalesce(data->>'startsAt', substring(ref from '@(.*)$'))) AS starts
       FROM queue WHERE clinic_id=$1 AND appointment_id = ANY($2) AND trigger = ANY($3) GROUP BY appointment_id`,
    [clinic.id, [...byId.keys()], VISIT_TRIGGERS]);
  const prev = new Map(prevRows.map((r) => [r.appointment_id, r.starts.filter(Boolean).map((x) => new Date(x).toISOString())]));

  let queued = paid + birthdays, considered = 0;
  const byWord = rules.some((r) => r.who.skipWords?.length);

  for (const [id, raw] of byId) {
    const a = shape(raw, fromD);
    a.prevStarts = prev.get(id) || [];
    // Leaving types out by a word in their name needs the name; one look per type.
    if (byWord && a.typeId) a.typeName = (await look(`/appointment_types/${a.typeId}`))?.name || null;
    let res = decideAll(raw, a, rules, ctx);
    if (res.needsFirstVisit && a.patientId) {
      const earlier = await look(q([`patient_id:=${a.patientId}`, `starts_at:<${raw.starts_at}`], 1));
      a.isFirstVisit = earlier ? count(earlier) === 0 : false;
      res = decideAll(raw, a, rules, ctx);
    }
    const picks = res.picks.filter((p) => ["booked", "cancelled", "dna"].includes(p.rule.trigger) || p.sendAt - now < HORIZON_MS);
    if (!picks.length || !a.patientId) continue;
    considered++;

    // A moved appointment: its pending messages about the old time go.
    const startIso = a.startsAt.toISOString();
    if (a.prevStarts.length && !a.prevStarts.includes(startIso)) {
      await db().query(`UPDATE queue SET status='skipped', reason='appointment moved' WHERE clinic_id=$1 AND status='pending' AND appointment_id=$2
        AND trigger = ANY($3) AND ref LIKE '%@%' AND coalesce(data->>'startsAt','') <> $4`, [clinic.id, id, VISIT_TRIGGERS, startIso]);
    }

    const patient = await look(`/patients/${a.patientId}`);
    const prac = a.practitionerId ? await look(`/practitioners/${a.practitionerId}`) : null;
    const type = a.typeId ? await look(`/appointment_types/${a.typeId}`) : null;
    const reason = a.cancellationReason;
    const biz = a.businessId ? await look(`/businesses/${a.businessId}`) : null;
    const email = String(patient?.email || "").trim().toLowerCase() || null;
    const data = {
      clinic: s.brand.displayName || clinic.name, tz,
      firstName: patient?.preferred_first_name || patient?.first_name || "there",
      lastName: patient?.last_name || "",
      patientId: a.patientId,
      startsAt: startIso, endsAt: a.endsAt ? a.endsAt.toISOString() : null,
      when: friendly(a.startsAt, tz),
      practitioner: prac ? [prac.title, prac.first_name, prac.last_name].filter(Boolean).join(" ") : null,
      appointmentType: type?.name || null,
      location: biz ? [biz.address_1, biz.address_2, biz.city].filter(Boolean).join(", ") : null,
      parking: (s.locations?.[a.businessId] || {}).parking || null,
      practitionerId: a.practitionerId ? String(a.practitionerId) : null,
      businessId: a.businessId ? String(a.businessId) : null,
      typeId: a.typeId ? String(a.typeId) : null,
      ...(raw.cancelled_at ? { cancellationReason: reason, cancellationNote: String(raw.cancellation_note || "").slice(0, 300) || null } : {}),
    };
    for (const p of picks) {
      const r = await db().query(
        `INSERT INTO queue (clinic_id, kind, trigger, ref, appointment_id, patient_id, send_at, to_email, data, status, reason)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (clinic_id, kind, ref) DO UPDATE SET status='pending', reason=NULL, send_at=EXCLUDED.send_at, data=EXCLUDED.data, to_email=EXCLUDED.to_email
           WHERE queue.status='skipped' AND queue.reason='appointment moved' AND EXCLUDED.status='pending'`,
        [clinic.id, p.rule.id, p.rule.trigger, p.ref, id, a.patientId, p.sendAt, email, { ...data, dueAt: p.sendAt.toISOString() }, email ? "pending" : "skipped", email ? null : "no email on file"]);
      queued += r.rowCount;
    }
  }
  await markChecked(clinic, now, daily, today);
  return { changed: changed.length, cancelled: cancelled.length, daily: daily ? dayRows.length : null, considered, queued, ...(paidRules.length ? { invoices: invoices.length } : {}) };
}

const who = (p) => (p ? [p.title, p.first_name, p.last_name].filter(Boolean).join(" ") : null);
const addressOf = (b) => (b ? [b.address_1, b.address_2, b.city].filter(Boolean).join(", ") : null);

// Invoices that became paid since the last check: a receipt each, per message
// that wants it (ref "i<invoice id>", so never twice for the same invoice).
async function queuePaid({ clinic, s, api, look, rules, invoices, ctx, paidFrom }) {
  let queued = 0;
  for (const inv of invoices) {
    const id = String(inv.id), ref = `i${id}`;
    const closedAt = inv.closed_at ? new Date(inv.closed_at) : null;
    if (String(inv.status) !== "20" || inv.deleted_at || inv.archived_at || !closedAt || closedAt <= paidFrom) continue;
    const patientId = linkId(inv, "patient");
    if (!patientId) continue;
    // Overlapping windows see the same invoice again: one cheap look first.
    const { rows: had } = await db().query("SELECT kind FROM queue WHERE clinic_id=$1 AND ref=$2 AND kind = ANY($3)", [clinic.id, ref, rules.map((r) => r.id)]);
    const todo = rules.filter((r) => !had.some((h) => h.kind === r.id));
    if (!todo.length) continue;

    const appt = inv.appointment?.links?.self ? await look(inv.appointment.links.self) : null;
    const typeId = appt ? linkId(appt, "appointment_type") : null;
    const type = typeId ? await look(`/appointment_types/${typeId}`) : null;
    const patient = await look(`/patients/${patientId}`);
    const practitionerId = linkId(inv, "practitioner") || (appt ? linkId(appt, "practitioner") : null);
    const businessId = linkId(inv, "business") || (appt ? linkId(appt, "business") : null);
    const { picks } = decidePaid({ id, closedAt, patientId, typeId, typeName: type?.name || null, practitionerId, businessId,
      invoiceTo: inv.invoice_to, patientNames: [patient?.first_name, patient?.last_name, patient?.preferred_first_name] }, todo, ctx);
    if (!picks.length) continue;

    const items = await api.all(`/invoices/${id}/invoice_items?per_page=100`, "invoice_items", 3);
    const prac = practitionerId ? await look(`/practitioners/${practitionerId}`) : null;
    const biz = businessId ? await look(`/businesses/${businessId}`) : null;
    const receipt = receiptFrom({ invoice: inv, items, business: biz, patient, practitioner: prac, appointment: appt, typeName: type?.name, currency: currencyFor(biz?.country_code, clinic.shard) });
    const email = String(patient?.email || "").trim().toLowerCase() || null;
    const start = appt?.starts_at ? new Date(appt.starts_at) : null;
    const data = {
      clinic: s.brand.displayName || clinic.name, tz: ctx.tz,
      firstName: patient?.preferred_first_name || patient?.first_name || "there", lastName: patient?.last_name || "",
      patientId, invoiceId: id, invoiceNumber: String(inv.number ?? id),
      ...(start ? { startsAt: start.toISOString(), endsAt: appt.ends_at || null, when: friendly(start, ctx.tz) } : {}),
      practitioner: who(prac), appointmentType: type?.name || null, location: addressOf(biz),
      practitionerId, businessId, typeId, receipt,
    };
    const why = !receipt ? "the invoice has no items" : !email ? "no email on file" : null;
    for (const p of picks) {
      const r = await db().query(
        `INSERT INTO queue (clinic_id, kind, trigger, ref, appointment_id, patient_id, send_at, to_email, data, status, reason)
         VALUES ($1,$2,'paid',$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (clinic_id, kind, ref) DO NOTHING`,
        [clinic.id, p.rule.id, ref, linkId(inv, "appointment"), patientId, p.sendAt, email, { ...data, dueAt: p.dueAt.toISOString() }, why ? "skipped" : "pending", why]);
      queued += r.rowCount;
    }
  }
  return queued;
}

// Patients whose birthday is today (clinic-local). Cliniko finds patients only by an
// exact date of birth, so each run asks about the next few birth years and remembers
// where it got to in clinics.birthday_scan. A patient is queued only when a message
// wants them (seen lately, consent if asked); nobody else is written down anywhere.
async function queueBirthdays({ clinic, s, api, rules, ctx, today }) {
  const scan = clinic.birthday_scan?.day === today ? clinic.birthday_scan : { day: today, done: 0 };
  const dates = birthdayDates(today);
  if (scan.done >= dates.length) return 0;
  const chunk = dates.slice(scan.done, scan.done + BIRTHDAY_DATES_PER_RUN);
  const found = [];
  for (let i = 0; i < chunk.length; i += 5) {
    const part = await Promise.all(chunk.slice(i, i + 5).map((d) => api.all(`/patients?q[]=${encodeURIComponent(`date_of_birth:=${d}`)}&per_page=100`, "patients", 3)));
    found.push(...part.flat());
  }
  const year = today.slice(0, 4);
  const longest = Math.max(0, ...rules.map((r) => r.who.seenMonths || 0));
  let queued = 0;
  for (const pt of found) {
    const id = String(pt.id), ref = `b${id}@${year}`;
    const email = String(pt.email || "").trim().toLowerCase();
    if (!email || pt.archived_at || pt.deleted_at) continue;
    const { rows: had } = await db().query("SELECT kind FROM queue WHERE clinic_id=$1 AND ref=$2", [clinic.id, ref]);
    const todo = rules.filter((r) => !had.some((h) => h.kind === r.id));
    if (!todo.length) continue;
    // Their latest visit that happened (not cancelled, not missed), for "seen lately" and their booking link.
    let last = null;
    const from = new Date(ctx.now.getTime() - (longest || 120) * 30.44 * 24 * H).toISOString();
    const visits = await api.get(`${q([`patient_id:=${id}`, `starts_at:>=${from}`, `starts_at:<${ctx.now.toISOString()}`], 10)}&sort=starts_at&order=desc`).catch(() => null);
    for (const v of visits?.[APPTS] || []) if (!v.cancelled_at && !v.deleted_at && !v.did_not_arrive && (!last || v.starts_at > last.starts_at)) last = v;
    const { picks } = decideBirthday({ id, dob: pt.date_of_birth, archived: false, acceptsMarketing: pt.accepted_email_marketing, lastVisit: last?.starts_at || null }, today, todo, ctx);
    const data = {
      clinic: s.brand.displayName || clinic.name, tz: ctx.tz, birthday: today,
      firstName: pt.preferred_first_name || pt.first_name || "there", lastName: pt.last_name || "", patientId: id,
      practitionerId: last ? linkId(last, "practitioner") : null, businessId: last ? linkId(last, "business") : null,
    };
    for (const p of picks) {
      const r = await db().query(
        `INSERT INTO queue (clinic_id, kind, trigger, ref, patient_id, send_at, to_email, data, status)
         VALUES ($1,$2,'birthday',$3,$4,$5,$6,$7,'pending') ON CONFLICT (clinic_id, kind, ref) DO NOTHING`,
        [clinic.id, p.rule.id, ref, id, p.sendAt, email, { ...data, dueAt: p.dueAt.toISOString() }]);
      queued += r.rowCount;
    }
  }
  await db().query("UPDATE clinics SET birthday_scan=$2 WHERE id=$1", [clinic.id, { day: today, done: scan.done + chunk.length }]);
  return queued;
}

async function markChecked(clinic, now, daily, today) {
  await db().query("UPDATE clinics SET checked_at=$2, daily_on = CASE WHEN $3 THEN $4 ELSE daily_on END WHERE id=$1", [clinic.id, now, daily, today]);
}

// Last look before sending: is it still true, still wanted, still on?
async function checkBeforeSend(row, rule, api, now) {
  const t = row.trigger || rule.trigger, d = row.data || {};
  let data = d;
  if (t === "paid") {
    // Still paid, not deleted — and the lines and total as they stand now.
    if (now - new Date(d.dueAt || row.created_at) > 3 * 24 * H) return { skip: "too late to send" };
    if (!d.invoiceId) return { data };
    let inv;
    try { inv = await api.get(`/invoices/${d.invoiceId}`); }
    catch (e) { if (/Cliniko 404/.test(e.message)) return { skip: "invoice deleted" }; throw e; }
    if (inv.deleted_at) return { skip: "invoice deleted" };
    if (inv.archived_at) return { skip: "invoice archived" };
    if (String(inv.status) !== "20") return { skip: "invoice no longer paid" };
    const receipt = refreshReceipt(d.receipt, inv, await api.all(`/invoices/${d.invoiceId}/invoice_items?per_page=100`, "invoice_items", 3));
    if (!receipt) return { skip: "the invoice has no items" };
    return { data: { ...d, receipt } };
  }
  if (t === "birthday") {
    // Only on the day itself, and only if they're still a patient on file.
    if (d.birthday && localDay(now, d.tz || "Pacific/Auckland") !== d.birthday) return { skip: "the birthday has passed" };
    if (d.patientId) {
      let p;
      try { p = await api.get(`/patients/${d.patientId}`); }
      catch (e) { if (/Cliniko 404/.test(e.message)) return { skip: "patient no longer in Cliniko" }; throw e; }
      if (p.archived_at || p.deleted_at) return { skip: "patient archived" };
      if (rule.options.consentOnly && p.accepted_email_marketing !== true) return { skip: "hasn't said yes to marketing emails" };
    }
    return { data };
  }
  if (rule.options.askEveryMonths && row.patient_id) {
    const { rows: [had] } = await db().query(
      `SELECT 1 FROM queue WHERE clinic_id=$1 AND kind=$2 AND patient_id=$3 AND status='sent' AND id<>$4 AND ref NOT LIKE 'test@%'
         AND sent_at > now() - make_interval(months => $5::int) LIMIT 1`, [row.clinic_id, row.kind, row.patient_id, row.id, rule.options.askEveryMonths]);
    if (had) return { skip: `already sent in the past ${rule.options.askEveryMonths} month${rule.options.askEveryMonths === 1 ? "" : "s"}` };
  }
  if (VISIT_TRIGGERS.includes(t) && row.appointment_id) {
    const start = d.startsAt ? new Date(d.startsAt) : null;
    if (t !== "after" && start && start <= now) return { skip: "the visit had already started" };
    const fresh = t === "booked" && now - new Date(row.created_at) < 30 * MIN;
    if (!fresh) {
      let a;
      try { a = await api.get(`/${APPTS}/${row.appointment_id}`); }
      catch (e) { if (/Cliniko 404/.test(e.message)) return { skip: "appointment cancelled or deleted" }; throw e; }
      if (a.cancelled_at) return { skip: "appointment cancelled" };
      if (a.deleted_at) return { skip: "appointment deleted" };
      if (a.did_not_arrive) return { skip: "didn't arrive" };
      const st = new Date(a.starts_at).toISOString();
      if (start && st !== start.toISOString()) {
        if (String(row.ref).includes("@")) return { skip: "appointment moved" };
        data = { ...d, startsAt: st, endsAt: a.ends_at || null, when: friendly(new Date(st), d.tz || "Pacific/Auckland") };
      }
      if (t === "before" && new Date(st) <= now) return { skip: "the visit had already started" };
    }
  } else if (now - new Date(d.dueAt || row.created_at) > 3 * 24 * H) {
    return { skip: "too late to send" };
  }
  if ((t === "cancelled" || t === "dna") && rule.options.skipIfRebooked && d.patientId) {
    if (count(await api.get(q([`patient_id:=${d.patientId}`, `starts_at:>${now.toISOString()}`], 1))) > 0) return { skip: "already booked again" };
  }
  if (t === "lapsed" && d.patientId) {
    if (count(await api.get(q([`patient_id:=${d.patientId}`, `starts_at:>${d.endsAt || d.startsAt}`], 1))) > 0) return { skip: "has another appointment since" };
  }
  return { data };
}

// Render and hand one email to Resend. Shared by the queue and "Send a test".
async function deliver({ rowId, rule, data, s, clinicName, toPatient, now, app, form = null }) {
  const m = composeEmail({ rowId, rule, data, s, clinicName, toPatient, now, app, form });
  const pdf = rule.trigger === "paid" && rule.options.pdf && data.receipt ? await receiptFile(m.full, s.brand, clinicName) : null;
  // A newsletter draft's test goes from the newsletter address, as the real one will. If Resend
  // won't send from it yet, it goes from the main address (as a real send would) and says why.
  const mail = { to: m.to, subject: m.subject, html: m.html, text: m.text, headers: m.headers, attachments: pdf?.file ? [pdf.file] : undefined,
    fromName: m.fromName, replyTo: m.replyTo };
  const own = rule.trigger === "campaign" ? newsletterAddress() : mainAddress();
  let res, fromNote = "";
  try { res = await sendEmail({ ...mail, fromEmail: own }); }
  catch (e) {
    if (own === mainAddress() || !senderRefused(e)) throw e;
    res = await sendEmail({ ...mail, fromEmail: mainAddress() });
    fromNote = `sent from ${mainAddress()}: Resend refused ${own} (${String(e.message).replace(/^Resend \d+: /, "").slice(0, 140)})`;
  }
  const dry = process.env.MESSENGER_DRY_RUN === "1";
  const note = [dry ? `dry run: not really emailed (would go to ${m.to})` : m.test ? `test mode, sent to ${m.to}` : "", pdf?.error ? `sent without the PDF (${pdf.error})` : "", formNote(form), fromNote].filter(Boolean).join("; ");
  return { subject: m.subject, providerId: res.id || null, test: m.test, to: m.to, reason: note || null, from: fromNote ? mainAddress() : own, fromNote };
}

// The clinic's logo for the PDF, if it's an uploaded PNG or JPEG.
async function logoFor(ref) {
  const m = /^(\d{1,12})\.([0-9a-f]{16})$/.exec(ref || "");
  if (!m) return null;
  const { rows: [a] } = await db().query("SELECT mime, bytes FROM assets WHERE id=$1 AND hash=$2", [m[1], m[2]]);
  return a && /^image\/(png|jpeg)$/.test(a.mime) ? { mime: a.mime, bytes: a.bytes } : null;
}

// The receipt's PDF. A picture that won't go into it is left out; a PDF that
// can't be made at all doesn't hold the email up — it goes without one.
export async function receiptFile(data, brand, clinicName) {
  const { receiptAttachment } = await import("./receipt-pdf.js");
  const args = { receipt: data.receipt, data: { ...data, clinic: data.clinic || clinicName }, brand };
  try { return { file: await receiptAttachment({ ...args, logo: await logoFor(brand.logo).catch(() => null) }) }; }
  catch {
    try { return { file: await receiptAttachment(args) }; }
    catch (e) { console.error("receipt pdf:", e.message); return { error: String(e.message).slice(0, 120) }; }
  }
}

export async function sendDue({ budgetMs = 60_000, now: at, app = appUrl() } = {}) {
  const started = Date.now();
  const apis = new Map();
  let sent = 0, failed = 0, skipped = 0;
  while (Date.now() - started < budgetMs) {
    const now = at || new Date();
    // Claiming pushes send_at on, so a second runner can't pick the same row.
    const { rows } = await db().query(
      `UPDATE queue q SET attempts = attempts + 1, send_at = now() + interval '10 minutes' FROM clinics c
        WHERE q.id = (SELECT id FROM queue WHERE status='pending' AND send_at <= $1 AND newsletter_id IS NULL ORDER BY send_at LIMIT 1 FOR UPDATE SKIP LOCKED)
          AND c.id = q.clinic_id
        RETURNING q.*, c.name AS clinic_name, c.settings AS clinic_settings, c.cliniko_key, c.timezone, c.active, c.flow_clinic_id`, [now]);
    const row = rows[0];
    if (!row) break;
    const skip = async (reason) => { skipped++; await db().query("UPDATE queue SET status='skipped', reason=$2 WHERE id=$1", [row.id, reason]); };
    try {
      const s = settingsOf({ settings: row.clinic_settings });
      const rule = s.messages.find((m) => m.id === row.kind);
      if (!row.active) { await skip("clinic paused"); continue; }
      if (!rule || !rule.on) { await skip("message switched off"); continue; }
      if (!row.to_email) { await skip("no email on file"); continue; }
      const { rows: [sup] } = await db().query("SELECT scope, reason FROM suppression WHERE clinic_id=$1 AND email=$2", [row.clinic_id, row.to_email.toLowerCase()]);
      if (sup && (sup.scope === "all" || rule.options.marketing)) { await skip(sup.reason === "bounced" ? "email address bounced before" : sup.reason === "complained" ? "patient marked an email as spam" : "patient unsubscribed"); continue; }
      if (!apis.has(row.clinic_id)) apis.set(row.clinic_id, client(open(row.cliniko_key, `clinic:${row.clinic_id}`)));
      const v = await checkBeforeSend(row, rule, apis.get(row.clinic_id), now);
      if (v.skip) { await skip(v.skip); continue; }
      // A form button: the patient's own link, asked of Flow Forms now (never stored: only the email has it).
      const fb = rule.content.blocks.find((b) => b.t === "form");
      const form = fb && row.flow_clinic_id && FORM_TRIGGERS.includes(rule.trigger)
        ? await formLinkFor({ flowClinicId: row.flow_clinic_id, patientId: row.patient_id, appointmentId: row.appointment_id, test: s.mode !== "live", skipDone: fb.skipDone })
        : null;
      const out = await deliver({ rowId: row.id, rule, data: { tz: row.timezone, ...v.data }, s, clinicName: row.clinic_name, toPatient: row.to_email, now, app, form });
      await db().query("UPDATE queue SET status='sent', sent_at=now(), subject=$2, provider_id=$3, reason=$4, test=$5, data=$6 WHERE id=$1",
        [row.id, out.subject, out.providerId, out.reason, out.test, v.data]);
      sent++;
    } catch (e) {
      const giveUp = row.attempts >= 3;
      await db().query("UPDATE queue SET status=$2, reason=$3, send_at = now() + interval '15 minutes' WHERE id=$1", [row.id, giveUp ? "failed" : "pending", String(e.message).slice(0, 300)]);
      failed++;
    }
  }
  return { sent, failed, skipped };
}

// "Send me a test" from the editor: the message as it stands, with sample
// details, to the clinic's test address. Logged (and tracked) like any other.
export async function sendTest({ clinic, rule, settings, data, app }) {
  const s = normaliseSettings({ ...settings, mode: "test" });
  if (!s.testEmail) throw new Error("Add a test email address in Settings first.");
  const ref = `test@${Date.now()}`;
  const { rows: [row] } = await db().query(
    `INSERT INTO queue (clinic_id, kind, trigger, ref, send_at, to_email, data, status, test, attempts) VALUES ($1,$2,$3,$4,now(),$5,$6,'pending',true,1) RETURNING id`,
    [clinic.id, rule.id || "draft", rule.trigger, ref, s.testEmail, data]);
  try {
    // A test from the editor: the form button goes to the clinic's form as a patient without a link of their own gets it.
    const form = rule.content?.blocks?.some((b) => b.t === "form") && clinic.flow_clinic_id ? await formLinkFor({ flowClinicId: clinic.flow_clinic_id, test: true }) : null;
    const out = await deliver({ rowId: row.id, rule, data, s, clinicName: clinic.name, toPatient: null, now: new Date(), app, form });
    await db().query("UPDATE queue SET status='sent', sent_at=now(), subject=$2, provider_id=$3, reason=$4 WHERE id=$1", [row.id, out.subject, out.providerId, out.reason || "test send"]);
    return { to: out.to, subject: out.subject, from: out.from, fromNote: out.fromNote || "", dryRun: process.env.MESSENGER_DRY_RUN === "1" };
  } catch (e) {
    await db().query("UPDATE queue SET status='failed', reason=$2 WHERE id=$1", [row.id, String(e.message).slice(0, 300)]);
    throw e;
  }
}
