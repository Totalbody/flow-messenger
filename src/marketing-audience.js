import { linkId } from "./cliniko.js";
import { localDay, atLocal } from "./time.js";

export const marketingAgeBands = {
  "under18": [0, 17], "18-24": [18, 24], "25-34": [25, 34],
  "35-44": [35, 44], "45-54": [45, 54], "55-64": [55, 64], "65+": [65, 130],
};

export function ageOn(dob, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob || "") || dob > today) return null;
  const date = new Date(dob + "T00:00:00Z");
  if (Number.isNaN(+date) || date.toISOString().slice(0, 10) !== dob) return null;
  const age = Number(today.slice(0, 4)) - Number(dob.slice(0, 4)) - Number(today.slice(5) < dob.slice(5));
  return age <= 130 ? age : null;
}

export function audienceMatchesPatient(patient, audience, today) {
  if (patient.archived_at || patient.accepted_email_marketing !== true || !String(patient.email || "").trim()) return false;
  const band = marketingAgeBands[audience.ageBand];
  if (band) {
    const age = ageOn(patient.date_of_birth, today);
    if (age == null || age < band[0] || age > band[1]) return false;
  }
  if (audience.gender && String(patient.gender_identity || "").trim().toLowerCase() !== audience.gender.toLowerCase()) return false;
  return true;
}

function hoursWindow(day, months, timezone) {
  const [year, month, currentDay] = day.split("-").map(Number);
  const startMonth = new Date(Date.UTC(year, month - 1 - months, 1));
  const last = new Date(Date.UTC(startMonth.getUTCFullYear(), startMonth.getUTCMonth() + 1, 0)).getUTCDate();
  startMonth.setUTCDate(Math.min(last, currentDay));
  return atLocal(startMonth.toISOString().slice(0, 10), 0, 0, timezone);
}

async function readPages(api, path, key, deadline) {
  const rows = [];
  let next = path;
  for (let page = 0; next && page < 20 && Date.now() < deadline; page++) {
    const data = await api.get(next);
    if (!Array.isArray(data[key])) throw new Error("Cliniko did not return the expected records.");
    rows.push(...data[key]);
    next = data.links?.next || null;
  }
  return { rows, partial: !!next };
}

export async function previewAudience(api, who, timezone, suppressed = new Set(), now = new Date()) {
  const today = localDay(now, timezone);
  const filters = who.campaignAudience;
  const needsVisit = filters.visitMonths || who.types.length || who.practitioners.length || who.locations.length;
  const from = needsVisit ? hoursWindow(today, filters.visitMonths || 12, timezone) : null;
  const deadline = Date.now() + 15000;
  const [patients, appointments] = await Promise.all([
    readPages(api, "/patients?per_page=100", "patients", deadline),
    from ? readPages(api, `/individual_appointments?per_page=100&q[]=${encodeURIComponent("starts_at:>=" + from.toISOString())}&q[]=${encodeURIComponent("starts_at:<" + now.toISOString())}`, "individual_appointments", deadline) : null,
  ]);
  const matches = new Set();
  for (const a of appointments?.rows || []) {
    const start = Date.parse(a.starts_at);
    if (a.cancelled_at || a.deleted_at || a.did_not_arrive || !Number.isFinite(start) || start < +from || start >= +now) continue;
    if (who.types.length && !who.types.includes(linkId(a, "appointment_type"))) continue;
    if (who.practitioners.length && !who.practitioners.includes(linkId(a, "practitioner"))) continue;
    if (who.locations.length && !who.locations.includes(linkId(a, "business"))) continue;
    const patientId = linkId(a, "patient");
    if (patientId) matches.add(patientId);
  }
  const emails = new Set();
  for (const p of patients.rows) {
    if (!audienceMatchesPatient(p, filters, today) || (appointments && !matches.has(String(p.id)))) continue;
    const email = p.email.trim().toLowerCase();
    if (!suppressed.has(email)) emails.add(email);
  }
  return { count: emails.size, partial: patients.partial || !!appointments?.partial };
}
