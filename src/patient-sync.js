// Messenger's own copy of a clinic's patients and their visits, so a newsletter group is one
// database query that answers in milliseconds instead of reading all of Cliniko each time.
//
// A clinic switches it on (a patient_sync row). The copy is read in steps, Cliniko's 200
// requests a minute shared with the engine: first every patient, then the visits of the last
// two years and the ones booked ahead. After that five small streams keep it current on the
// 5-minute cron (changed and archived patients; changed, cancelled and deleted visits), and once
// a week the whole copy is read again, which catches anything Cliniko hid from the streams.
//
// Only what a group needs is kept: names, the email and whether they said yes to marketing
// emails, date of birth, gender, the suburb/city/postcode words (never the street), concession
// type and ticked choices on the clinic's own fields. Switching it off deletes the copy.
import { db } from "./db.js";
import { open } from "./seal.js";
import { client, linkId } from "./cliniko.js";
import { genderOf, placeKey } from "./marketing-audience.js";

export const COPY = { perMinute: 90, parallel: 4, visitMonths: 25, refreshDays: 7, budgetMs: 20_000 };
const PER_PAGE = 100;
const OVERLAP_MS = 2 * 60e3;   // re-read a little of each stream's last window; upserts absorb repeats
const SKEW_MS = 10 * 60e3;     // "not seen in this read" allows for the app's and the database's clocks
const enc = encodeURIComponent;
const patientsPath = (q) => `/patients?per_page=${PER_PAGE}${q ? `&q[]=${enc(q)}` : ""}`;
const visitsPath = (q) => `/individual_appointments?per_page=${PER_PAGE}${q ? `&q[]=${enc(q)}` : ""}`;
const STREAMS = [
  ["p_upd", "patients", (since) => patientsPath(`updated_at:>${since}`)],
  ["p_arch", "patients", (since) => patientsPath(`archived_at:>${since}`)],
  ["v_upd", "visits", (since) => visitsPath(`updated_at:>${since}`)],
  ["v_canc", "visits", (since) => visitsPath(`cancelled_at:>${since}`)],
  ["v_del", "visits", (since) => visitsPath(`deleted_at:>${since}`)],
];

function monthsAgo(now, n) {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d;
}
const validDay = (v) => {
  const s = String(v || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s ? s : null;
};
const when = (v) => (v && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);
const text = (v, max = 120) => { const s = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max); return s || null; };

// One Cliniko patient → the row we keep.
export function patientRow(p) {
  const ticks = [];
  for (const section of p.custom_fields?.sections || []) {
    for (const field of section?.fields || []) {
      for (const o of field?.options || []) {
        if (o?.selected === true && field.token && o.token) ticks.push(`${String(field.token).toLowerCase()}:${String(o.token).toLowerCase()}`);
      }
    }
  }
  const area = [p.address_2, p.address_3, p.city, p.state, p.post_code].map(placeKey).filter(Boolean).join(" | ");
  return {
    id: String(p.id),
    first_name: text(p.first_name), preferred_name: text(p.preferred_first_name || p.preferred_name), last_name: text(p.last_name),
    email: text(String(p.email || "").toLowerCase(), 254),
    marketing: p.accepted_email_marketing === true,
    archived: !!(p.archived_at || p.deleted_at),
    dob: validDay(p.date_of_birth), gender: genderOf(p), area: area || null,
    concession_id: linkId(p, "concession_type"), ticks: ticks.length ? ticks.slice(0, 200) : null,
    created_at: when(p.created_at), updated_at: when(p.updated_at),
  };
}

// One Cliniko appointment → the row we keep, or null when it isn't a visit (cancelled, deleted,
// missed, or no patient), in which case any copy of it is removed.
export function visitRow(a) {
  if (a.cancelled_at || a.deleted_at || a.archived_at || a.did_not_arrive) return null;
  const patientId = linkId(a, "patient"), starts = when(a.starts_at);
  if (!patientId || !starts) return null;
  return { id: String(a.id), patient_id: patientId, starts_at: starts, practitioner_id: linkId(a, "practitioner"), business_id: linkId(a, "business"), type_id: linkId(a, "appointment_type") };
}

async function savePatients(clinicId, records) {
  const rows = [...new Map(records.map((p) => patientRow(p)).filter((r) => r.id).map((r) => [r.id, r])).values()];
  if (!rows.length) return;
  await db().query(
    `INSERT INTO patients (clinic_id, id, first_name, preferred_name, last_name, email, marketing, archived, dob, gender, area, concession_id, ticks, created_at, updated_at, synced_at)
     SELECT $1, r.id, r.first_name, r.preferred_name, r.last_name, r.email, coalesce(r.marketing,false), coalesce(r.archived,false), r.dob, r.gender, r.area, r.concession_id, r.ticks, r.created_at, r.updated_at, now()
       FROM jsonb_to_recordset($2::jsonb) AS r(id text, first_name text, preferred_name text, last_name text, email text, marketing boolean, archived boolean,
            dob date, gender text, area text, concession_id text, ticks text[], created_at timestamptz, updated_at timestamptz)
     ON CONFLICT (clinic_id, id) DO UPDATE SET first_name=EXCLUDED.first_name, preferred_name=EXCLUDED.preferred_name, last_name=EXCLUDED.last_name,
       email=EXCLUDED.email, marketing=EXCLUDED.marketing, archived=EXCLUDED.archived, dob=EXCLUDED.dob, gender=EXCLUDED.gender, area=EXCLUDED.area,
       concession_id=EXCLUDED.concession_id, ticks=EXCLUDED.ticks, created_at=EXCLUDED.created_at, updated_at=EXCLUDED.updated_at, synced_at=now()`,
    [clinicId, JSON.stringify(rows)]);
}

async function saveVisits(clinicId, records, oldest) {
  const keep = new Map(), drop = new Set();
  for (const a of records) {
    const v = visitRow(a);
    if (v && v.starts_at >= oldest) keep.set(v.id, v);
    else if (a?.id != null) drop.add(String(a.id));
  }
  for (const id of keep.keys()) drop.delete(id);
  if (keep.size) {
    await db().query(
      `INSERT INTO visits (clinic_id, id, patient_id, starts_at, practitioner_id, business_id, type_id, synced_at)
       SELECT $1, r.id, r.patient_id, r.starts_at, r.practitioner_id, r.business_id, r.type_id, now()
         FROM jsonb_to_recordset($2::jsonb) AS r(id text, patient_id text, starts_at timestamptz, practitioner_id text, business_id text, type_id text)
       ON CONFLICT (clinic_id, id) DO UPDATE SET patient_id=EXCLUDED.patient_id, starts_at=EXCLUDED.starts_at, practitioner_id=EXCLUDED.practitioner_id,
         business_id=EXCLUDED.business_id, type_id=EXCLUDED.type_id, synced_at=now()`,
      [clinicId, JSON.stringify([...keep.values()])]);
  }
  if (drop.size) await db().query("DELETE FROM visits WHERE clinic_id=$1 AND id = ANY($2::text[])", [clinicId, [...drop]]);
}

// A fresh read of everything. `streams` carry on from where they were (a weekly re-read keeps them,
// so nothing that changes while it runs is lost).
function startRead(state, now) {
  return {
    ...state, v: 1, phase: "patients", startedAt: now.toISOString(),
    visitsFrom: monthsAgo(now, COPY.visitMonths).toISOString(),
    page: 1, pages: 0, total: null, read: 0, streams: state.streams || {},
  };
}
export const freshState = (now = new Date()) => startRead({ win: { start: 0, used: 0 }, doneAt: null, error: null }, now);

// The end of a full read: anyone not in it has been archived (or merged away) in Cliniko, and
// any visit not in it was cancelled or deleted. Visits older than the window go.
async function finishRead(clinicId, state, now) {
  const before = new Date(Date.parse(state.startedAt) - SKEW_MS);
  await db().query("UPDATE patients SET archived = true WHERE clinic_id=$1 AND NOT archived AND synced_at < $2", [clinicId, before]);
  await db().query("DELETE FROM visits WHERE clinic_id=$1 AND synced_at < $2 AND starts_at >= $3", [clinicId, before, state.visitsFrom]);
  await db().query("DELETE FROM visits WHERE clinic_id=$1 AND starts_at < $2", [clinicId, monthsAgo(now, COPY.visitMonths)]);
  const since = new Date(Date.parse(state.startedAt) - OVERLAP_MS).toISOString();
  const streams = { ...state.streams };
  for (const [key] of STREAMS) if (!streams[key]?.since) streams[key] = { since };
  Object.assign(state, { phase: "live", doneAt: now.toISOString(), page: 1, pages: 0, total: null, streams, error: null });
}

// One step: read what the rate allows within the budget, store it, remember where it got to.
// Returns { waitMs } (how long before another step may run) or { busy } / { off }.
export async function stepCopy(clinic, options = {}) {
  const { perMinute, parallel, budgetMs } = { ...COPY, ...options };
  const clock = options.clock || Date.now;
  const began = clock();
  const leaseSecs = Math.ceil((Math.min(budgetMs, 300_000) + 90_000) / 1000);
  const { rows: [lease] } = await db().query(
    `UPDATE patient_sync SET lease_until = now() + make_interval(secs => $2) WHERE clinic_id=$1 AND (lease_until IS NULL OR lease_until < now()) RETURNING state`,
    [clinic.id, leaseSecs]);
  if (!lease) {
    const { rows: [on] } = await db().query("SELECT 1 FROM patient_sync WHERE clinic_id=$1", [clinic.id]);
    return on ? { busy: true } : { off: true };
  }
  const now = () => new Date(clock());
  let state = lease.state?.v ? lease.state : freshState(now());
  let waitMs = 0;
  try {
    const api = options.api || client(open(clinic.cliniko_key, `clinic:${clinic.id}`));
    const oldest = () => monthsAgo(now(), COPY.visitMonths).toISOString();
    // Room left in this minute's share of Cliniko's limit.
    const room = () => {
      const t = clock();
      if (t - (state.win?.start || 0) >= 60_000) state.win = { start: t, used: 0 };
      return perMinute - state.win.used;
    };
    // Once a week the whole copy is read again (the copy stays usable meanwhile).
    if (state.phase === "live" && state.doneAt && clock() - Date.parse(state.doneAt) > COPY.refreshDays * 864e5) state = startRead(state, now());

    // The full read: patients, then visits; pages side by side once the first says how many.
    while (state.phase !== "live" && clock() - began < budgetMs) {
      const r = room();
      if (r <= 0) { waitMs = state.win.start + 60_000 - clock(); break; }
      const visits = state.phase === "visits";
      const path = visits ? visitsPath(`starts_at:>=${state.visitsFrom}`) : patientsPath();
      const n = state.pages ? Math.max(1, Math.min(parallel, r, state.pages - state.page + 1)) : 1;
      const pages = await Promise.all(Array.from({ length: n }, (_, i) => api.get(`${path}&page=${state.page + i}`)));
      state.win.used += n;
      const field = visits ? "individual_appointments" : "patients";
      const records = [];
      for (const j of pages) {
        if (!Array.isArray(j?.[field])) throw new Error("Cliniko did not return the expected records.");
        records.push(...j[field]);
      }
      if (visits) await saveVisits(clinic.id, records, oldest()); else await savePatients(clinic.id, records);
      state.read += records.length;
      let more;
      if (state.pages) more = state.page + n <= state.pages;
      else {
        const total = Number(pages[0].total_entries);
        if (pages[0].total_entries != null && Number.isFinite(total)) {
          state.total = total;
          state.pages = Math.max(1, Math.ceil(total / PER_PAGE));
          more = state.pages > 1;
        } else more = !!pages[0].links?.next;
      }
      state.page += n;
      if (more && state.page > 2000) more = false; // 200,000 records: far beyond any clinic
      if (!more) {
        if (visits) await finishRead(clinic.id, state, now());
        else Object.assign(state, { phase: "visits", page: 1, pages: 0, total: null, read: 0 });
      }
    }

    // Keeping it current: each stream reads what changed since its last pass, at most once a step.
    if (state.phase === "live") {
      const passed = new Set();
      while (passed.size < STREAMS.length && clock() - began < budgetMs) {
        const r = room();
        if (r <= 0) { waitMs = state.win.start + 60_000 - clock(); break; }
        for (const [key, kind, path] of STREAMS) {
          if (passed.has(key) || room() <= 0 || clock() - began >= budgetMs) continue;
          const st = state.streams[key] || (state.streams[key] = { since: new Date(clock() - OVERLAP_MS).toISOString() });
          if (!st.next) { st.until = now().toISOString(); st.next = path(st.since); }
          let j;
          try { j = await api.get(st.next); }
          catch (e) { if (key === "v_del" && /Cliniko 4\d\d/.test(e.message)) j = {}; else throw e; } // not every account can list deleted visits
          state.win.used++;
          const field = kind === "visits" ? "individual_appointments" : "patients";
          const records = Array.isArray(j?.[field]) ? j[field] : [];
          if (kind === "visits") await saveVisits(clinic.id, records, oldest()); else await savePatients(clinic.id, records);
          st.next = j?.links?.next || null;
          if (!st.next) { st.since = new Date(Date.parse(st.until) - OVERLAP_MS).toISOString(); st.until = null; passed.add(key); }
        }
      }
    }
    state.error = null;
  } catch (e) {
    state.error = String(e.message || e).slice(0, 200);
    state.errorAt = now().toISOString();
  } finally {
    await db().query("UPDATE patient_sync SET state=$2, lease_until=NULL, updated_at=now() WHERE clinic_id=$1", [clinic.id, state]);
  }
  return { waitMs: Math.max(0, waitMs), phase: state.phase, error: state.error };
}

// Switching the copy on (a fresh read starts) and off (everything copied is deleted).
export async function startCopy(clinicId) {
  await db().query("INSERT INTO patient_sync (clinic_id, state) VALUES ($1, $2) ON CONFLICT (clinic_id) DO NOTHING", [clinicId, freshState()]);
}
export async function stopCopy(clinicId) {
  await db().query("DELETE FROM patient_sync WHERE clinic_id=$1", [clinicId]);
  await db().query("DELETE FROM visits WHERE clinic_id=$1", [clinicId]);
  await db().query("DELETE FROM patients WHERE clinic_id=$1", [clinicId]);
}

// What the Newsletters page shows about the copy.
export async function copyStatus(clinicId) {
  const { rows: [s] } = await db().query("SELECT state, updated_at, created_at FROM patient_sync WHERE clinic_id=$1", [clinicId]);
  if (!s) return { on: false };
  const { rows: [c] } = await db().query(
    `SELECT count(*) FILTER (WHERE NOT archived)::int patients,
            count(*) FILTER (WHERE NOT archived AND email IS NOT NULL AND email <> '')::int emails,
            count(*) FILTER (WHERE NOT archived AND email IS NOT NULL AND email <> '' AND marketing)::int marketing
       FROM patients WHERE clinic_id=$1`, [clinicId]);
  const { rows: [v] } = await db().query("SELECT count(*)::int visits FROM visits WHERE clinic_id=$1", [clinicId]);
  const st = s.state || {};
  return {
    on: true, ready: !!st.doneAt, phase: st.phase || "patients",
    read: st.read || 0, total: st.total ?? null, doneAt: st.doneAt || null,
    updatedAt: s.updated_at, since: s.created_at, error: st.error || null, errorAt: st.errorAt || null,
    ...c, visits: v.visits,
  };
}

// The cron's share: a step for each clinic with a copy, oldest-updated first, inside the budget.
export async function syncPatients({ budgetMs = 40_000 } = {}) {
  const started = Date.now();
  const { rows } = await db().query(
    "SELECT c.* FROM patient_sync ps JOIN clinics c ON c.id = ps.clinic_id ORDER BY ps.updated_at NULLS FIRST");
  const out = [];
  for (const clinic of rows) {
    const left = budgetMs - (Date.now() - started);
    if (left < 3000) break;
    try { out.push({ clinic: clinic.id, ...(await stepCopy(clinic, { budgetMs: Math.min(left, 30_000) })) }); }
    catch (e) { out.push({ clinic: clinic.id, error: e.message }); }
  }
  return out;
}
