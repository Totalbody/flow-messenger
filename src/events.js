// Recording what happened to an email after it left: opens, clicks,
// deliveries, bounces, spam reports, unsubscribes. All idempotent enough that a
// repeat (a mail app re-fetching a pixel, Resend retrying a webhook) is harmless.
import { db } from "./db.js";

const MAX_EVENTS_PER_ROW = 60;

async function logEvent(row, type, url = null, extId = null) {
  if (!row) return;
  if (!extId && (row.opens || 0) + (row.clicks || 0) > MAX_EVENTS_PER_ROW) return;
  await db().query("INSERT INTO events (queue_id, clinic_id, type, url, ext_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (ext_id) DO NOTHING",
    [row.id, row.clinic_id, type, url, extId]);
}

export async function recordOpen(id) {
  const { rows: [row] } = await db().query(
    "UPDATE queue SET opened_at = coalesce(opened_at, now()), opens = opens + 1 WHERE id=$1 AND status='sent' RETURNING id, clinic_id, opens, clicks", [id]);
  await logEvent(row, "open");
  return !!row;
}

export async function recordClick(id, url) {
  // A click means it was opened, even if the mail app blocked the pixel.
  const { rows: [row] } = await db().query(
    "UPDATE queue SET clicked_at = coalesce(clicked_at, now()), clicks = clicks + 1, opened_at = coalesce(opened_at, now()) WHERE id=$1 AND status='sent' RETURNING id, clinic_id, opens, clicks", [id]);
  await logEvent(row, "click", String(url).slice(0, 1000));
  return !!row;
}

// scope: "marketing" stops only messages marked as marketing; "all" stops every email.
export async function suppress(clinicId, email, scope, reason) {
  await db().query(
    `INSERT INTO suppression (clinic_id, email, scope, reason) VALUES ($1, lower($2), $3, $4)
     ON CONFLICT (clinic_id, email) DO UPDATE SET scope = CASE WHEN suppression.scope='all' OR EXCLUDED.scope='all' THEN 'all' ELSE 'marketing' END,
       reason = CASE WHEN EXCLUDED.reason IN ('bounced','complained') THEN EXCLUDED.reason ELSE suppression.reason END`,
    [clinicId, email, scope === "marketing" ? "marketing" : "all", reason]);
}

export async function rowById(id) {
  const { rows: [row] } = await db().query(
    "SELECT q.id, q.clinic_id, q.kind, q.trigger, q.newsletter_id, q.to_email, q.test, q.status, q.unsubscribed_at, c.name AS clinic_name, c.settings FROM queue q JOIN clinics c ON c.id=q.clinic_id WHERE q.id=$1", [id]);
  return row || null;
}

export async function recordUnsubscribe(row, scope) {
  await db().query("UPDATE queue SET unsubscribed_at = coalesce(unsubscribed_at, now()) WHERE id=$1", [row.id]);
  await logEvent(row, "unsubscribed", scope);
  // A test email was about a real patient but went to the clinic: change nothing.
  if (!row.test && row.to_email) await suppress(row.clinic_id, row.to_email, scope, "unsubscribed");
}

// Resend's webhook: { type: "email.delivered", data: { email_id, bounce?: { type } } }
export async function recordProviderEvent(evt, extId) {
  const id = evt?.data?.email_id;
  if (!id) return false;
  const { rows: [row] } = await db().query("SELECT id, clinic_id, to_email, test, opens, clicks FROM queue WHERE provider_id=$1 ORDER BY id DESC LIMIT 1", [id]);
  if (!row) return false;
  const set = { "email.delivered": "delivered_at", "email.bounced": "bounced_at", "email.complained": "complained_at" }[evt.type];
  if (!set) return true;
  await db().query(`UPDATE queue SET ${set} = coalesce(${set}, now()) WHERE id=$1`, [row.id]);
  await logEvent(row, set.replace("_at", ""), null, extId);
  const hard = evt.type === "email.bounced" && !/transient|temporary|soft/i.test(String(evt.data?.bounce?.type || ""));
  if (!row.test && row.to_email && (hard || evt.type === "email.complained")) {
    await suppress(row.clinic_id, row.to_email, "all", evt.type === "email.complained" ? "complained" : "bounced");
  }
  return true;
}
