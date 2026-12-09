// Newsletters: a marketing draft sent to its group, from Messenger's own copy of the clinic's
// patients (src/patient-sync.js). Counting the group is one database query; sending queues one
// row per address in one statement, then the cron sends them in batches of 100 through Resend's
// batch endpoint, checking each address again just before it goes (still says yes to marketing
// emails, not unsubscribed, not bounced).
//
// The group is the same rule set as before (src/marketing-audience.js: age, gender, where they
// live, new patients, concession type, the clinic's own tick-box fields, and visits), written as
// SQL over the copy instead of a walk through Cliniko.
import { db } from "./db.js";
import { open } from "./seal.js";
import { client } from "./cliniko.js";
import { settingsOf } from "./settings.js";
import { appUrl } from "./track.js";
import { composeEmail } from "./compose.js";
import { sendBatch, sendEmail, BATCH_MAX, mainAddress, newsletterAddress, senderRefused } from "./send.js";
import { compileAudience, typesFor, describeAudience } from "./marketing-audience.js";
import { copyStatus } from "./patient-sync.js";

export const NEWS = {
  maxAudience: 50_000,  // one send; a bigger list is a conversation first
  perRun: 6_000,        // emails a cron run may send (the rest go on the next run)
  pauseMs: 600,         // between batches: Resend allows about 2 requests a second
  maxAttempts: 5,       // a row Resend keeps refusing for a passing reason (busy, down) gives up after this
  againHours: 24,       // the same draft sent again within this asks first
};

/* ---------- the group as SQL ---------- */
// `ctx` from compileAudience. Returns the conditions on patients p and their values ($2 onward;
// $1 is the clinic). Every condition is a plain boolean, so a missing value (no date of birth,
// no visits) simply doesn't match, as patientMatches does.
export function audienceWhere(ctx) {
  const params = [];
  const $ = (v) => { params.push(v); return `$${params.length + 1}`; };
  const where = [
    "p.marketing", "NOT p.archived", "coalesce(p.email,'') <> ''",
    "NOT EXISTS (SELECT 1 FROM suppression s WHERE s.clinic_id = p.clinic_id AND lower(s.email) = p.email)",
  ];
  if (ctx.bands.length) {
    const today = $(ctx.today);
    const age = `extract(year from age(${today}::date, p.dob))::int`;
    where.push(`p.dob IS NOT NULL AND p.dob <= ${today}::date AND (${ctx.bands.map(([lo, hi]) => `${age} BETWEEN ${Number(lo)} AND ${Number(hi)}`).join(" OR ")})`);
  }
  if (ctx.genders.size) where.push(`p.gender = ANY(${$([...ctx.genders])}::text[])`);
  // `area` is "suburb | city | postcode" (each a placeKey); a place matches whole words in one part.
  if (ctx.places.length) where.push(`(' ' || coalesce(p.area,'') || ' ') LIKE ANY(${$(ctx.places.map((pl) => `% ${pl} %`))}::text[])`);
  if (ctx.newFrom) where.push(`p.created_at >= ${$(ctx.newFrom.toISOString())}::timestamptz`);
  if (ctx.concessions.size) where.push(`p.concession_id = ANY(${$([...ctx.concessions])}::text[])`);
  for (const [field, options] of ctx.custom) where.push(`p.ticks && ${$([...options].map((o) => `${field}:${o}`))}::text[]`);
  const now = ctx.visitFrom || ctx.recentFrom ? $(ctx.now.toISOString()) : null;
  if (ctx.visitFrom) {
    const v = [`v.clinic_id = p.clinic_id`, `v.patient_id = p.id`, `v.starts_at >= ${$(ctx.visitFrom.toISOString())}::timestamptz`, `v.starts_at < ${now}::timestamptz`];
    if (ctx.types) v.push(`v.type_id = ANY(${$([...ctx.types])}::text[])`);
    if (ctx.practitioners.size) v.push(`v.practitioner_id = ANY(${$([...ctx.practitioners].map(String))}::text[])`);
    if (ctx.locations.size) v.push(`v.business_id = ANY(${$([...ctx.locations].map(String))}::text[])`);
    where.push(`EXISTS (SELECT 1 FROM visits v WHERE ${v.join(" AND ")})`);
  }
  if (ctx.recentFrom) {
    where.push(`NOT EXISTS (SELECT 1 FROM visits v WHERE v.clinic_id = p.clinic_id AND v.patient_id = p.id AND v.starts_at >= ${$(ctx.recentFrom.toISOString())}::timestamptz AND v.starts_at < ${now}::timestamptz)`);
  }
  return { where, params };
}

// A category is whatever appointment types are in it today (asked of Cliniko only when used).
async function typesOf(clinic, rule) {
  if (!rule.who.campaignAudience?.categories?.length) return typesFor(rule.who, []);
  const api = client(open(clinic.cliniko_key, `clinic:${clinic.id}`));
  return typesFor(rule.who, await api.all("/appointment_types?per_page=100", "appointment_types", 5));
}

function draftOf(clinic, id) {
  const rule = settingsOf(clinic).messages.find((m) => m.id === id && m.trigger === "campaign");
  return rule || null;
}

// How many addresses the draft would go to, and how many take marketing emails at all.
export async function countNewsletter(clinic, rule, { now = new Date(), types } = {}) {
  const copy = await copyStatus(clinic.id);
  if (!copy.ready) return { ready: false, copy };
  const ctx = compileAudience(rule.who, clinic.timezone, now, types !== undefined ? types : await typesOf(clinic, rule));
  const { where, params } = audienceWhere(ctx);
  const base = audienceWhere(compileAudience({}, clinic.timezone, now)).where.join(" AND ");
  const { rows: [r] } = await db().query(
    `SELECT count(DISTINCT p.email) FILTER (WHERE ${where.join(" AND ")})::int count,
            count(DISTINCT p.email) FILTER (WHERE ${base})::int can_email
       FROM patients p WHERE p.clinic_id = $1`, [clinic.id, ...params]);
  return { ready: true, count: r.count, canEmail: r.can_email, copy };
}

/* ---------- queueing a send ---------- */
export async function queueNewsletter(clinic, draftId, { expect, again = false, now = new Date() } = {}) {
  const s = settingsOf(clinic);
  const rule = draftOf(clinic, draftId);
  if (!rule) return { status: 404, body: { error: "That draft isn't there any more." } };
  if (s.mode !== "live") return { status: 409, body: { error: "Messenger is in test mode, so a newsletter can't go to patients. Use “Send me a test” to see it, or switch to live in Settings." } };
  if (!clinic.active) return { status: 409, body: { error: "Sending is switched off for this clinic (Settings → Sending is on)." } };
  if (!rule.content.subject.trim()) return { status: 400, body: { error: "Give the newsletter a subject first." } };
  const copy = await copyStatus(clinic.id);
  if (!copy.ready) return { status: 409, body: { error: "Messenger is still copying your patient list from Cliniko. Try again once it's ready." } };
  const { rows: [busy] } = await db().query("SELECT id, name FROM newsletters WHERE clinic_id=$1 AND status='sending' LIMIT 1", [clinic.id]);
  if (busy) return { status: 409, body: { error: `“${busy.name || "A newsletter"}” is still sending. Wait for it to finish, or stop it, before sending another.` } };
  if (!again) {
    const { rows: [recent] } = await db().query(
      "SELECT created_at, total FROM newsletters WHERE clinic_id=$1 AND draft_id=$2 AND status <> 'stopped' AND created_at > now() - make_interval(hours => $3) ORDER BY created_at DESC LIMIT 1",
      [clinic.id, draftId, NEWS.againHours]);
    if (recent) return { status: 409, body: { recent: { at: recent.created_at, total: recent.total }, error: "This draft was sent in the last day. Send it again anyway?" } };
  }
  const types = await typesOf(clinic, rule);
  const ctx = compileAudience(rule.who, clinic.timezone, now, types);
  const { where, params } = audienceWhere(ctx);
  const n = params.length + 2; // $1 = clinic, then the group's values, then these two
  const tx = await db().connect();
  try {
    await tx.query("BEGIN");
    const { rows: [{ count }] } = await tx.query(`SELECT count(DISTINCT p.email)::int count FROM patients p WHERE p.clinic_id=$1 AND ${where.join(" AND ")}`, [clinic.id, ...params]);
    if (!count) { await tx.query("ROLLBACK"); return { status: 409, body: { error: "Nobody in Cliniko matches this group and takes marketing emails." } }; }
    if (count > NEWS.maxAudience) { await tx.query("ROLLBACK"); return { status: 409, body: { error: `That's ${count.toLocaleString("en-NZ")} addresses. Newsletters go to ${NEWS.maxAudience.toLocaleString("en-NZ")} at most: narrow the group, or talk to us.` } }; }
    if (expect != null && Number(expect) !== count) { await tx.query("ROLLBACK"); return { status: 409, body: { changed: true, count, error: `The group is now ${count.toLocaleString("en-NZ")} (it was ${Number(expect).toLocaleString("en-NZ")} when you counted). Send to ${count.toLocaleString("en-NZ")}?` } }; }
    const summary = describeAudience(rule.who);
    const { rows: [news] } = await tx.query(
      `INSERT INTO newsletters (clinic_id, draft_id, name, subject, rule, audience, summary, total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, created_at`,
      [clinic.id, rule.id, rule.name, rule.content.subject, rule, rule.who, summary, count]);
    // One row per address; a family sharing one gets it once, addressed to whoever was in most recently.
    await tx.query(
      `INSERT INTO queue (clinic_id, kind, trigger, ref, send_at, to_email, patient_id, data, newsletter_id)
       SELECT DISTINCT ON (p.email) $1, $${n}, 'campaign', 'n' || $${n + 1}::bigint || '@' || p.email, now(), p.email, p.id,
         jsonb_strip_nulls(jsonb_build_object('firstName', coalesce(p.preferred_name, p.first_name), 'lastName', p.last_name, 'patientId', p.id,
           'practitionerId', lv.practitioner_id, 'businessId', lv.business_id)),
         $${n + 1}::bigint
         FROM patients p
         LEFT JOIN LATERAL (SELECT v.practitioner_id, v.business_id, v.starts_at FROM visits v
            WHERE v.clinic_id = p.clinic_id AND v.patient_id = p.id AND v.starts_at < now() ORDER BY v.starts_at DESC LIMIT 1) lv ON true
        WHERE p.clinic_id = $1 AND ${where.join(" AND ")}
        ORDER BY p.email, lv.starts_at DESC NULLS LAST, p.updated_at DESC NULLS LAST
       ON CONFLICT (clinic_id, kind, ref) DO NOTHING`,
      [clinic.id, ...params, rule.id, news.id]);
    await tx.query("COMMIT");
    return { status: 200, body: { id: news.id, total: count, summary } };
  } catch (e) {
    await tx.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    tx.release();
  }
}

// Stop a newsletter: whatever hasn't gone yet doesn't go.
export async function stopNewsletter(clinicId, id, reason = "Stopped") {
  const { rows: [n] } = await db().query(
    "UPDATE newsletters SET status='stopped', reason=$3, finished_at=now() WHERE id=$2 AND clinic_id=$1 AND status='sending' RETURNING id", [clinicId, id, reason]);
  if (!n) return false;
  await db().query("UPDATE queue SET status='skipped', reason='newsletter stopped' WHERE newsletter_id=$1 AND status='pending'", [id]);
  return true;
}

// The clinic's newsletters, newest first, each with how far it got and what came back.
export async function newsletterHistory(clinicId, limit = 20) {
  const { rows } = await db().query(
    `SELECT n.id, n.draft_id, n.name, n.subject, n.summary, n.total, n.status, n.reason, n.from_email, n.from_note, n.created_at, n.finished_at, c.*
       FROM newsletters n
       LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE status='sent')::int sent, count(*) FILTER (WHERE status='pending')::int pending,
            count(*) FILTER (WHERE status='skipped')::int skipped, count(*) FILTER (WHERE status='failed')::int failed,
            count(opened_at)::int opened, count(clicked_at)::int clicked, count(delivered_at)::int delivered,
            count(bounced_at)::int bounced, count(complained_at)::int complained, count(unsubscribed_at)::int unsubscribed,
            max(sent_at) last_sent
          FROM queue WHERE newsletter_id = n.id) c ON true
      WHERE n.clinic_id=$1 ORDER BY n.created_at DESC LIMIT $2`, [clinicId, limit]);
  return rows;
}

/* ---------- sending ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const passing = (e) => !e.status || e.status === 429 || e.status >= 500; // busy or down: try again later

// The cron's share: each newsletter that is sending, in batches, inside the budget.
export async function sendNewsletters({ budgetMs = 60_000, app = appUrl(), now: at, perRun = NEWS.perRun, pauseMs = NEWS.pauseMs } = {}) {
  const started = Date.now();
  let sent = 0, failed = 0, skipped = 0;
  // Newsletters go from their own address when one is set (src/send.js). If Resend won't send from
  // it (its domain isn't verified yet, say), this run uses the main address instead, so the
  // newsletter still goes, and each newsletter sent that way says so on the Sent list.
  const main = mainAddress(), own = newsletterAddress();
  let addr = own, fellBack = null;
  const { rows: list } = await db().query(
    `SELECT n.id, n.rule, n.clinic_id, c.name clinic_name, c.settings clinic_settings, c.timezone, c.active
       FROM newsletters n JOIN clinics c ON c.id = n.clinic_id WHERE n.status='sending' ORDER BY n.created_at`);
  for (const news of list) {
    const s = settingsOf({ settings: news.clinic_settings });
    const halt = !news.active ? "Sending was switched off for the clinic." : s.mode !== "live" ? "The clinic was switched to test mode." : null;
    const copy = halt ? null : await copyStatus(news.clinic_id);
    const reason = halt || (copy.on ? null : "The patient copy was switched off.");
    if (reason) { await stopNewsletter(news.clinic_id, news.id, reason); continue; }
    let stopRun = false;
    while (!stopRun && Date.now() - started < budgetMs && sent + failed + skipped < perRun) {
      const now = at || new Date();
      const { rows } = await db().query(
        `UPDATE queue SET attempts = attempts + 1, send_at = now() + interval '10 minutes'
          WHERE id IN (SELECT id FROM queue WHERE newsletter_id=$1 AND status='pending' AND send_at <= $2 ORDER BY id LIMIT $3 FOR UPDATE SKIP LOCKED)
          RETURNING id, to_email, data, attempts`, [news.id, now, BATCH_MAX]);
      if (!rows.length) break;
      // Each address again, just before it goes.
      const emails = [...new Set(rows.map((r) => String(r.to_email || "").toLowerCase()))];
      const [{ rows: sup }, { rows: ok }] = await Promise.all([
        db().query("SELECT lower(email) email, reason FROM suppression WHERE clinic_id=$1 AND lower(email) = ANY($2::text[])", [news.clinic_id, emails]),
        db().query("SELECT email, bool_or(marketing AND NOT archived) ok FROM patients WHERE clinic_id=$1 AND email = ANY($2::text[]) GROUP BY email", [news.clinic_id, emails]),
      ]);
      const supBy = new Map(sup.map((x) => [x.email, x.reason])), okBy = new Map(ok.map((x) => [x.email, x.ok]));
      const skips = [], mails = [], meta = [];
      for (const r of rows) {
        const email = String(r.to_email || "").toLowerCase();
        const why = !email ? "no email on file"
          : supBy.has(email) ? (supBy.get(email) === "bounced" ? "email address bounced before" : supBy.get(email) === "complained" ? "patient marked an email as spam" : "patient unsubscribed")
          : !okBy.has(email) ? "email no longer on file in Cliniko"
          : !okBy.get(email) ? "no longer takes marketing emails" : null;
        if (why) { skips.push([r.id, why]); continue; }
        try {
          const m = composeEmail({ rowId: r.id, rule: news.rule, data: { tz: news.timezone, ...r.data }, s, clinicName: news.clinic_name, toPatient: email, now, app });
          if (m.test) throw new Error("test mode");
          mails.push({ to: m.to, subject: m.subject, html: m.html, text: m.text, headers: m.headers, fromName: m.fromName, fromEmail: addr, replyTo: m.replyTo });
          meta.push({ id: r.id, subject: m.subject, attempts: r.attempts });
        } catch (e) { skips.push([r.id, `couldn't build the email: ${String(e.message).slice(0, 120)}`]); }
      }
      if (skips.length) {
        await db().query("UPDATE queue q SET status='skipped', reason=x.reason FROM unnest($1::bigint[], $2::text[]) x(id, reason) WHERE q.id = x.id",
          [skips.map((x) => x[0]), skips.map((x) => x[1])]);
        skipped += skips.length;
      }
      if (mails.length) {
        const dry = process.env.MESSENGER_DRY_RUN === "1";
        let ids = null, err = null;
        try { ids = await sendBatch(mails); } catch (e) { err = e; }
        if (err && addr !== main && main && senderRefused(err)) {
          fellBack = `Sent from ${main}: Resend refused ${addr} (${String(err.message).replace(/^Resend \d+: /, "").slice(0, 140)})`;
          console.warn("newsletter: sending address refused, using the main one", { refused: addr, status: err.status });
          addr = main;
          for (const m of mails) m.fromEmail = main;
          err = null;
          try { ids = await sendBatch(mails); } catch (e) { err = e; }
        }
        if (err) {
          const e = err;
          if (passing(e)) {
            // Resend is busy or down: these go back in the queue for the next run (or give up after a few tries).
            const back = meta.filter((m) => m.attempts < NEWS.maxAttempts).map((m) => m.id), done = meta.filter((m) => m.attempts >= NEWS.maxAttempts).map((m) => m.id);
            if (back.length) await db().query("UPDATE queue SET send_at = now() + interval '2 minutes', reason=$2 WHERE id = ANY($1::bigint[])", [back, String(e.message).slice(0, 300)]);
            if (done.length) await db().query("UPDATE queue SET status='failed', reason=$2 WHERE id = ANY($1::bigint[])", [done, String(e.message).slice(0, 300)]);
            failed += done.length;
            stopRun = true;
            continue;
          }
          // Resend refused the batch over something in it: send them one at a time so only the bad one fails.
          ids = [];
          for (let i = 0; i < mails.length; i++) {
            try { ids.push((await sendEmail(mails[i])).id || null); }
            catch (e2) {
              ids.push(undefined);
              await db().query("UPDATE queue SET status='failed', reason=$2 WHERE id=$1", [meta[i].id, String(e2.message).slice(0, 300)]);
              failed++;
            }
          }
        }
        const okRows = meta.map((m, i) => ({ ...m, pid: ids[i] })).filter((m) => m.pid !== undefined);
        if (okRows.length) {
          // Which address it really went from (and why, when it wasn't its own).
          await db().query("UPDATE newsletters SET from_email=$2, from_note=$3 WHERE id=$1 AND (from_email IS DISTINCT FROM $2 OR from_note IS DISTINCT FROM $3)",
            [news.id, addr, addr === own ? null : fellBack]);
          await db().query(
            `UPDATE queue q SET status='sent', sent_at=now(), subject=x.subject, provider_id=x.pid, reason=$4, test=false
               FROM unnest($1::bigint[], $2::text[], $3::text[]) x(id, subject, pid) WHERE q.id = x.id`,
            [okRows.map((m) => m.id), okRows.map((m) => m.subject), okRows.map((m) => m.pid), dry ? "dry run: not really emailed" : null]);
          sent += okRows.length;
        }
      }
      if (pauseMs) await sleep(pauseMs);
    }
    // Nothing left to send (and nothing waiting to be tried again): it's finished.
    const { rows: [left] } = await db().query("SELECT count(*)::int n FROM queue WHERE newsletter_id=$1 AND status='pending'", [news.id]);
    if (!left.n) await db().query("UPDATE newsletters SET status='sent', finished_at=now() WHERE id=$1 AND status='sending'", [news.id]);
    if (stopRun || Date.now() - started >= budgetMs || sent + failed + skipped >= perRun) break;
  }
  return { sent, failed, skipped };
}
