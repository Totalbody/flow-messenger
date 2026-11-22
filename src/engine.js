// The engine: for each clinic, ask Cliniko what changed, run the triggers,
// queue what matched, then send whatever is due. Runs every 5 minutes.
import { db, ensureSchema } from "./db.js";
import { open } from "./seal.js";
import { client, linkId } from "./cliniko.js";
import { decide } from "./triggers.js";
import { settingsOf } from "./settings.js";
import { localDay, addDays, atLocal, friendly } from "./time.js";
import { renderEmail } from "./templates.js";
import { sendEmail } from "./send.js";

const OVERLAP_MS = 2 * 60 * 1000;   // re-read a little of the last window; the queue's unique key absorbs repeats
const FIRST_LOOKBACK_MS = 15 * 60 * 1000; // a new clinic is not sent a backlog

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
  const sent = await sendDue({ budgetMs: Math.max(20_000, budgetMs - (Date.now() - started)) });
  return { clinics: out, sent };
}

export async function checkClinic(clinic, now = new Date()) {
  const s = settingsOf(clinic);
  const tz = clinic.timezone;
  const api = client(open(clinic.cliniko_key, `clinic:${clinic.id}`));
  const since = clinic.checked_at ? new Date(clinic.checked_at) : new Date(now - FIRST_LOOKBACK_MS);
  const from = new Date(since - OVERLAP_MS).toISOString();
  const q = (cond) => `/individual_appointments?${cond.map((c) => `q[]=${encodeURIComponent(c)}`).join("&")}&per_page=100`;

  // What changed, plus everything on tomorrow's book (for reminders).
  const tomorrow = addDays(localDay(now, tz), 1);
  const [changed, upcoming, cancelled] = await Promise.all([
    api.all(q([`updated_at:>${from}`]), "individual_appointments"),
    api.all(q([`starts_at:>=${atLocal(tomorrow, 0, 0, tz).toISOString()}`, `starts_at:<${atLocal(addDays(tomorrow, 1), 0, 0, tz).toISOString()}`]), "individual_appointments"),
    api.all(q([`cancelled_at:>${from}`]), "individual_appointments"),
  ]);

  // A cancelled or missed visit takes its pending messages with it.
  const gone = [...cancelled, ...changed].filter((a) => a.cancelled_at || a.did_not_arrive || a.deleted_at).map((a) => String(a.id));
  if (gone.length) {
    await db().query("UPDATE queue SET status='skipped', reason='appointment cancelled' WHERE clinic_id=$1 AND status='pending' AND appointment_id = ANY($2)", [clinic.id, gone]);
  }

  const byId = new Map();
  for (const a of [...changed, ...upcoming]) byId.set(String(a.id), a);
  const cache = new Map();
  const look = (path) => { if (!cache.has(path)) cache.set(path, api.get(path).catch(() => null)); return cache.get(path); };

  let queued = 0;
  for (const [id, a] of byId) {
    if (a.cancelled_at || a.did_not_arrive || a.deleted_at) continue;
    const startsAt = new Date(a.starts_at);
    if (startsAt <= now) continue;
    const patientId = linkId(a, "patient");
    if (!patientId) continue;
    const typeId = linkId(a, "appointment_type");
    const type = typeId ? await look(`/appointment_types/${typeId}`) : null;
    const createdAt = new Date(a.created_at);
    const isNew = createdAt > since;
    // Only ask "first visit?" when the answer could matter.
    let isFirstVisit = false;
    if (isNew && s.messages.welcome.on) {
      const earlier = await api.get(q([`patient_id:=${patientId}`, `starts_at:<${a.starts_at}`]) .replace("per_page=100", "per_page=1"));
      isFirstVisit = (earlier.total_entries ?? (earlier.individual_appointments || []).length) === 0;
    }
    const picks = decide({ id, startsAt, createdAt, cancelled: false, dna: false, typeName: type?.name, isFirstVisit }, { now, tz, settings: s, since });
    if (!picks.length) continue;

    // A moved appointment: drop pending messages about its old time.
    await db().query("UPDATE queue SET status='skipped', reason='appointment moved' WHERE clinic_id=$1 AND status='pending' AND appointment_id=$2 AND ref LIKE '%@%' AND ref NOT LIKE $3", [clinic.id, id, `%@${startsAt.toISOString()}`]);

    const patient = await look(`/patients/${patientId}`);
    const email = patient?.email;
    const pracId = linkId(a, "practitioner");
    const prac = pracId ? await look(`/practitioners/${pracId}`) : null;
    const bizId = linkId(a, "business");
    const biz = bizId ? await look(`/businesses/${bizId}`) : null;
    const data = {
      clinic: s.brand.displayName || clinic.name,
      firstName: patient?.preferred_first_name || patient?.first_name || "there",
      when: friendly(startsAt, tz),
      practitioner: prac ? [prac.title, prac.first_name, prac.last_name].filter(Boolean).join(" ") : null,
      location: biz ? [biz.address_1, biz.address_2, biz.city].filter(Boolean).join(", ") : null,
      parking: (s.locations?.[bizId] || {}).parking || null,
    };
    for (const p of picks) {
      const r = await db().query(
        `INSERT INTO queue (clinic_id, kind, ref, appointment_id, send_at, to_email, data, status, reason)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (clinic_id, kind, ref) DO NOTHING`,
        [clinic.id, p.kind, p.ref, id, p.sendAt, email || null, data, email ? "pending" : "skipped", email ? null : "no email on file"]);
      queued += r.rowCount;
    }
  }
  await db().query("UPDATE clinics SET checked_at=$2 WHERE id=$1", [clinic.id, now]);
  return { changed: changed.length, upcoming: upcoming.length, cancelled: cancelled.length, queued };
}

export async function sendDue({ budgetMs = 60_000, now = new Date() } = {}) {
  const started = Date.now();
  let sent = 0, failed = 0;
  while (Date.now() - started < budgetMs) {
    const { rows } = await db().query(
      `UPDATE queue q SET attempts = attempts + 1 FROM clinics c
        WHERE q.id = (SELECT id FROM queue WHERE status='pending' AND send_at <= $1 ORDER BY send_at LIMIT 1 FOR UPDATE SKIP LOCKED)
          AND c.id = q.clinic_id
        RETURNING q.*, c.name AS clinic_name, c.settings AS clinic_settings`, [now]);
    const row = rows[0];
    if (!row) break;
    const s = settingsOf({ settings: row.clinic_settings });
    const test = s.mode !== "live";
    const to = test ? s.testEmail : row.to_email;
    try {
      if (!to) throw new Error(test ? "test mode: set a test email in settings" : "no email");
      const mail = renderEmail(row.kind, row.data, s.brand);
      const subject = test ? `[Test → ${row.to_email || "no email"}] ${mail.subject}` : mail.subject;
      const res = await sendEmail({ to, subject, html: mail.html, text: mail.text,
        fromName: s.sender.fromName || row.data.clinic || row.clinic_name, fromAddress: s.sender.fromAddress, replyTo: s.sender.replyTo || s.brand.email });
      await db().query("UPDATE queue SET status='sent', sent_at=now(), subject=$2, provider_id=$3, reason=$4 WHERE id=$1", [row.id, subject, res.id || null, test ? `test mode, sent to ${to}` : null]);
      sent++;
    } catch (e) {
      const giveUp = row.attempts >= 3;
      await db().query("UPDATE queue SET status=$2, reason=$3, send_at = now() + interval '15 minutes' WHERE id=$1", [row.id, giveUp ? "failed" : "pending", e.message.slice(0, 300)]);
      failed++;
    }
  }
  return { sent, failed };
}
