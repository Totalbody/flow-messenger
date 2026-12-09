// Who a marketing email is for. A clinic builds a group from what Cliniko knows about each
// patient (age, gender, where they live, when they joined, concession type, the clinic's own
// tick-box fields) and about their visits (how recently, what for, who with, where).
// A count reads Cliniko at that moment, in steps when the clinic is big. Nothing about a
// patient is kept afterwards.
import crypto from "node:crypto";
import { linkId } from "./cliniko.js";
import { localDay, atLocal } from "./time.js";

export const marketingAgeBands = {
  "under18": [0, 17], "18-24": [18, 24], "25-34": [25, 34],
  "35-44": [35, 44], "45-54": [45, 54], "55-64": [55, 64], "65+": [65, 130],
};
export const GENDERS = { female: "Female", male: "Male", other: "Another gender", unknown: "Not recorded" };
// "The past N months", for visits and for new patients.
export const MONTHS = [1, 2, 3, 4, 5, 6, 9, 12, 18, 24];

const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // Cliniko's custom field ids
const list = (v) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []);
const lower = (v) => String(v ?? "").trim().toLowerCase();
const tidy = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
// "Flat Bush," and "flat  bush" are the same place.
export const placeKey = (v) => lower(v).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function unique(values, key = (v) => v) {
  const seen = new Set();
  return values.filter((v) => { const k = key(v); return k && !seen.has(k) && seen.add(k); });
}

// What a clinic wrote for sex or gender identity, as one of our four groups ("" = nothing written).
function genderWord(v) {
  const s = lower(v).replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return "";
  if (/^(female|woman|f|girl|cis woman|trans woman|transgender woman)$/.test(s)) return "female";
  if (/^(male|man|m|boy|cis man|trans man|transgender man)$/.test(s)) return "male";
  if (/^(not specified|not applicable|unknown|not stated|prefer not to say|n a|none)$/.test(s)) return "unknown";
  return "other";
}
// The gender identity on file says who they are; Cliniko's Sex is used when there isn't one.
export function genderOf(patient) {
  return genderWord(patient.gender_identity) || genderWord(patient.sex) || "unknown";
}

export function ageOn(dob, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob || "") || dob > today) return null;
  const date = new Date(dob + "T00:00:00Z");
  if (Number.isNaN(+date) || date.toISOString().slice(0, 10) !== dob) return null;
  const age = Number(today.slice(0, 4)) - Number(dob.slice(0, 4)) - Number(today.slice(5) < dob.slice(5));
  return age <= 130 ? age : null;
}

// The group as saved with a draft. `visitFilter` is true when the draft also names appointment
// types, practitioners or locations: those describe a visit, so they need a time to look in.
export function cleanAudience(raw, visitFilter = false) {
  const a = raw && typeof raw === "object" ? raw : {};
  const months = (v) => (MONTHS.includes(Number(v)) ? Number(v) : 0);
  const bands = new Set([...list(a.ageBands), a.ageBand].map(String));
  const picked = new Set(list(a.genders).map(lower));
  // Before the groups, gender was a box to type in.
  if (!picked.size && genderWord(a.gender)) picked.add(genderWord(a.gender));
  const categories = unique(list(a.categories).map((c) => tidy(c, 80)), lower).slice(0, 30);
  let visitMonths = months(a.visitMonths);
  if (!visitMonths && (visitFilter || categories.length)) visitMonths = 12;
  let notSeenMonths = months(a.notSeenMonths);
  if (visitMonths && notSeenMonths >= visitMonths) notSeenMonths = 0;
  const custom = {};
  for (const [field, options] of Object.entries(a.custom && typeof a.custom === "object" ? a.custom : {})) {
    const tokens = unique(list(options).map(lower).filter((t) => TOKEN.test(t))).slice(0, 40);
    if (TOKEN.test(field) && tokens.length && Object.keys(custom).length < 10) custom[field.toLowerCase()] = tokens;
  }
  return {
    ageBands: Object.keys(marketingAgeBands).filter((k) => bands.has(k)),
    genders: Object.keys(GENDERS).filter((k) => picked.has(k)),
    places: unique(list(a.places).map((p) => tidy(p, 40)), placeKey).slice(0, 20),
    newMonths: months(a.newMonths),
    concessions: unique(list(a.concessions).map(String).filter((x) => /^\d{1,25}$/.test(x))).slice(0, 50),
    custom,
    visitMonths, notSeenMonths, categories,
  };
}

// The clinic's own patient fields in Cliniko that are a set of choices (tick boxes or pick one):
// the ones a marketing group can be built on. Archived sections, fields and choices are left out.
export function choiceFields(definition) {
  const out = [];
  for (const section of Array.isArray(definition?.sections) ? definition.sections : []) {
    if (!section || section.archived) continue;
    for (const field of Array.isArray(section.fields) ? section.fields : []) {
      if (!field || field.archived || !TOKEN.test(field.token) || !["checkboxes", "radiobuttons"].includes(field.type)) continue;
      const options = (Array.isArray(field.options) ? field.options : [])
        .filter((o) => o && !o.archived && TOKEN.test(o.token) && String(o.name || "").trim())
        .map((o) => ({ id: o.token.toLowerCase(), name: String(o.name).trim().slice(0, 120) }));
      if (options.length) out.push({ id: field.token.toLowerCase(), name: String(field.name || "").trim().slice(0, 120) || "Field", section: String(section.name || "").trim().slice(0, 120), options });
    }
  }
  return out.slice(0, 40);
}

/* ---------- the group in words ---------- */
const monthsText = (n) => (n === 1 ? "month" : `${n} months`);
const orText = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}` : items[0] || "");
// Neighbouring age groups read as one range: 25–34 and 35–44 is "25 to 44".
function agesText(keys) {
  const runs = [];
  for (const [lo, hi] of keys.map((k) => marketingAgeBands[k])) {
    const last = runs[runs.length - 1];
    if (last && last[1] + 1 === lo) last[1] = hi; else runs.push([lo, hi]);
  }
  return runs.map(([lo, hi]) => (lo === 0 && hi >= 130 ? "any age" : lo === 0 ? `under ${hi + 1}` : hi >= 130 ? `${lo} or older` : `${lo} to ${hi}`)).join(", ");
}

// "Female · Aged 25 to 44 · Came in during the past 6 months for Massage"
export function describeAudience(who, names = {}) {
  const a = who?.campaignAudience || cleanAudience();
  const count = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  const parts = [];
  if (a.genders.length) parts.push(orText(a.genders.map((g) => GENDERS[g])));
  if (a.ageBands.length) parts.push(`Aged ${agesText(a.ageBands)}`);
  if (a.places.length) parts.push(`Lives in ${orText(a.places)}`);
  if (a.newMonths) parts.push(`New in the past ${monthsText(a.newMonths)}`);
  if (a.concessions.length) parts.push(count(a.concessions.length, "concession type"));
  const fields = Object.keys(a.custom).length;
  if (fields) parts.push(`${fields} of your own Cliniko fields`);
  if (a.visitMonths) {
    const types = who.types || [], named = types.map((id) => names[id]).filter(Boolean);
    const what = [...a.categories, ...(named.length === types.length && types.length <= 2 ? named : types.length ? [count(types.length, "appointment type")] : [])];
    let visit = `Came in during the past ${monthsText(a.visitMonths)}`;
    if (what.length) visit += ` for ${orText(what)}`;
    if (who.practitioners?.length) visit += `, with ${count(who.practitioners.length, "chosen practitioner")}`;
    if (who.locations?.length) visit += `, at ${count(who.locations.length, "chosen location")}`;
    parts.push(visit);
  }
  if (a.notSeenMonths) parts.push(a.visitMonths ? `But not in the past ${monthsText(a.notSeenMonths)}` : `Hasn't come in during the past ${monthsText(a.notSeenMonths)}`);
  return parts.length ? parts.join(" · ") : "Everyone who takes marketing emails";
}

/* ---------- matching ---------- */
// The start of the same day `months` ago, in clinic time (31 March → the last day of February).
export function monthsBack(day, months, timezone) {
  const [year, month, currentDay] = day.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1 - months, 1));
  const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(last, currentDay));
  return atLocal(start.toISOString().slice(0, 10), 0, 0, timezone);
}

// Appointment types the visit may be: the ones ticked, plus every type in a ticked category
// (`typeList` is Cliniko's appointment types, each with its category). Null = any type.
export function typesFor(who, typeList = []) {
  const cats = new Set((who.campaignAudience?.categories || []).map(lower));
  if (!who.types?.length && !cats.size) return null;
  const ids = new Set((who.types || []).map(String));
  for (const t of typeList) if (cats.has(lower(t.category))) ids.add(String(t.id));
  return [...ids];
}

export function compileAudience(who, timezone, now = new Date(), types = null) {
  const a = who.campaignAudience || cleanAudience();
  const today = localDay(now, timezone);
  const back = (n) => (n ? monthsBack(today, n, timezone) : null);
  return {
    today, now,
    bands: a.ageBands.map((k) => marketingAgeBands[k]),
    genders: new Set(a.genders),
    places: a.places.map(placeKey),
    newFrom: back(a.newMonths),
    concessions: new Set(a.concessions),
    custom: Object.entries(a.custom).map(([field, options]) => [field, new Set(options)]),
    visitFrom: back(a.visitMonths),
    recentFrom: back(a.notSeenMonths),
    scanFrom: back(Math.max(a.visitMonths, a.notSeenMonths)),
    types: types ? new Set(types.map(String)) : null,
    practitioners: new Set(who.practitioners || []),
    locations: new Set(who.locations || []),
  };
}

// A visit that counts: it happened (not cancelled, not a no-show) inside the time we look in.
// `matched` = it is the kind of visit the group asks for; `recent` = it puts the patient among
// those to leave out.
export function visitOf(appointment, ctx) {
  const start = Date.parse(appointment.starts_at);
  if (appointment.cancelled_at || appointment.deleted_at || appointment.archived_at || appointment.did_not_arrive) return null;
  if (!ctx.scanFrom || !Number.isFinite(start) || start < +ctx.scanFrom || start >= +ctx.now) return null;
  const patientId = linkId(appointment, "patient");
  if (!patientId) return null;
  const matched = !!ctx.visitFrom && start >= +ctx.visitFrom
    && (!ctx.types || ctx.types.has(linkId(appointment, "appointment_type")))
    && (!ctx.practitioners.size || ctx.practitioners.has(linkId(appointment, "practitioner")))
    && (!ctx.locations.size || ctx.locations.has(linkId(appointment, "business")));
  return { patientId, matched, recent: !!ctx.recentFrom && start >= +ctx.recentFrom };
}

// The address a marketing email may go to: the patient said yes in Cliniko and has one. "" otherwise.
export function marketingEmail(patient) {
  if (patient.archived_at || patient.deleted_at || patient.accepted_email_marketing !== true) return "";
  return lower(patient.email);
}

function livesIn(patient, places) {
  const where = [patient.address_2, patient.address_3, patient.city, patient.state, patient.post_code].map((v) => ` ${placeKey(v)} `);
  return places.some((p) => where.some((w) => w.includes(` ${p} `)));
}
// Field token → the option tokens ticked on this patient's file.
function tickedOptions(patient) {
  const out = new Map();
  for (const section of patient.custom_fields?.sections || []) {
    for (const field of section?.fields || []) {
      const ticked = (field?.options || []).filter((o) => o?.selected === true).map((o) => lower(o.token));
      if (ticked.length) out.set(lower(field.token), ticked);
    }
  }
  return out;
}

// `visits` = { seen, recent }: the patient ids from visitOf.
export function patientMatches(patient, ctx, visits = { seen: new Set(), recent: new Set() }) {
  if (ctx.bands.length) {
    const age = ageOn(patient.date_of_birth, ctx.today);
    if (age == null || !ctx.bands.some(([lo, hi]) => age >= lo && age <= hi)) return false;
  }
  if (ctx.genders.size && !ctx.genders.has(genderOf(patient))) return false;
  if (ctx.places.length && !livesIn(patient, ctx.places)) return false;
  if (ctx.newFrom) {
    const added = Date.parse(patient.created_at);
    if (!Number.isFinite(added) || added < +ctx.newFrom) return false;
  }
  if (ctx.concessions.size && !ctx.concessions.has(linkId(patient, "concession_type"))) return false;
  if (ctx.custom.length) {
    const ticked = tickedOptions(patient);
    if (!ctx.custom.every(([field, options]) => (ticked.get(field) || []).some((t) => options.has(t)))) return false;
  }
  const id = String(patient.id);
  if (ctx.visitFrom && !visits.seen.has(id)) return false;
  if (ctx.recentFrom && visits.recent.has(id)) return false;
  return true;
}

/* ---------- counting, in steps ---------- */
// Cliniko allows 200 requests a minute for a key, and the engine needs some of them. A big
// clinic's count takes more than that, so a count is a little state machine: each step reads
// what it may, the state is stored, and the next step carries on.
export const LIMITS = { perMinute: 90, maxPages: 400, parallel: 4, budgetMs: 20_000 };
const PER_PAGE = 100;
const emailKey = (email) => crypto.createHash("sha256").update(email).digest("hex").slice(0, 16);

export function startScan(who, timezone, types = null, now = new Date()) {
  const ctx = compileAudience(who, timezone, now, types);
  return {
    v: 1, who, timezone, types, at: now.toISOString(),
    phase: ctx.scanFrom ? "visits" : "patients", page: 1, pages: 0, total: null,
    seen: [], recent: [], emails: [], matched: [],
    patients: 0, partial: false, steps: ctx.scanFrom ? 2 : 1, win: { start: 0, used: 0 },
  };
}

function visitsPath(ctx) {
  const q = [`starts_at:>=${ctx.scanFrom.toISOString()}`, `starts_at:<${ctx.now.toISOString()}`];
  // Cliniko can narrow the list itself when there is one of something and nobody to leave out.
  if (!ctx.recentFrom) {
    if (ctx.types?.size === 1) q.push(`appointment_type_id:=${[...ctx.types][0]}`);
    if (ctx.practitioners.size === 1) q.push(`practitioner_id:=${[...ctx.practitioners][0]}`);
    if (ctx.locations.size === 1) q.push(`business_id:=${[...ctx.locations][0]}`);
  }
  return `/individual_appointments?per_page=${PER_PAGE}${q.map((x) => `&q[]=${encodeURIComponent(x)}`).join("")}`;
}

// One step. Returns how long to wait before the next one (0 = straight away).
export async function stepScan(api, state, suppressed = new Set(), options = {}) {
  const { perMinute, maxPages, parallel, budgetMs } = { ...LIMITS, ...options };
  const clock = options.clock || Date.now;
  const began = clock();
  const ctx = compileAudience(state.who, state.timezone, new Date(state.at), state.types);
  const seen = new Set(state.seen), recent = new Set(state.recent), emails = new Set(state.emails), matched = new Set(state.matched);
  let waitMs = 0;
  try {
    while (state.phase !== "done" && clock() - began < budgetMs) {
      const t = clock();
      if (t - state.win.start >= 60_000) state.win = { start: t, used: 0 };
      const room = perMinute - state.win.used;
      if (room <= 0) { waitMs = state.win.start + 60_000 - t; break; }
      const visits = state.phase === "visits", key = visits ? "individual_appointments" : "patients";
      const path = visits ? visitsPath(ctx) : `/patients?per_page=${PER_PAGE}`;
      // The first page says how many there are; after that pages are read side by side.
      const n = state.pages ? Math.min(parallel, room, state.pages - state.page + 1) : 1;
      const pages = await Promise.all(Array.from({ length: n }, (_, i) => api.get(`${path}&page=${state.page + i}`)));
      state.win.used += n;
      for (const data of pages) {
        if (!Array.isArray(data?.[key])) throw new Error("Cliniko did not return the expected records.");
        for (const row of data[key]) {
          if (visits) {
            const v = visitOf(row, ctx);
            if (v?.matched) seen.add(v.patientId);
            if (v?.recent) recent.add(v.patientId);
            continue;
          }
          state.patients++;
          const email = marketingEmail(row);
          if (!email || suppressed.has(email)) continue;
          const k = emailKey(email);
          emails.add(k);
          if (patientMatches(row, ctx, { seen, recent })) matched.add(k);
        }
      }
      let more;
      if (state.pages) more = state.page + n <= state.pages;
      else {
        const total = Number(pages[0].total_entries);
        if (pages[0].total_entries != null && Number.isFinite(total)) {
          state.total = total;
          state.pages = Math.max(1, Math.ceil(total / PER_PAGE));
          more = state.pages > 1;
        } else more = !!pages[0].links?.next; // no total: follow the pages one at a time
      }
      state.page += n;
      if (more && state.page > maxPages) { state.partial = true; more = false; }
      if (!more) Object.assign(state, visits ? { phase: "patients", page: 1, pages: 0, total: null } : { phase: "done" });
    }
  } finally {
    Object.assign(state, { seen: [...seen], recent: [...recent], emails: [...emails], matched: [...matched] });
  }
  return waitMs;
}

export const scanProgress = (state) => ({
  step: state.phase === "visits" ? 1 : state.steps, steps: state.steps, reading: state.phase,
  read: Math.min((state.page - 1) * PER_PAGE, state.total ?? Infinity), of: state.total,
});
// count: addresses the email would go to. canEmail: every address that takes marketing emails.
export const scanResult = (state) => ({ count: state.matched.length, canEmail: state.emails.length, patients: state.patients, partial: state.partial });

// The whole count in one go, for a clinic small enough (and for tests).
export async function previewAudience(api, who, timezone, suppressed = new Set(), now = new Date(), options = {}) {
  const state = startScan(who, timezone, options.types ?? null, now);
  for (let i = 0; state.phase !== "done" && i < 1000; i++) {
    if (await stepScan(api, state, suppressed, { perMinute: Infinity, budgetMs: Infinity, ...options })) break;
  }
  return scanResult(state);
}
