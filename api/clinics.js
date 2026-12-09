// The admin API behind index.html: clinics, their settings and message rules,
// previews and test sends, uploads, the dashboard and the activity log.
// Gated by ADMIN_SECRET until clinics get their own logins.
import crypto from "node:crypto";
import { db, ensureSchema } from "../src/db.js";
import { seal, open } from "../src/seal.js";
import { client } from "../src/cliniko.js";
import { settingsOf, normaliseSettings, bookingUrlFor, locationFor } from "../src/settings.js";
import { renderEmail } from "../src/templates.js";
import { TRIGGERS, TAGS, RECEIPT_TAGS, BLOCK_TYPES, BUILTINS, REASONS, FORM_TRIGGERS, normaliseRule, starterFor } from "../src/messages.js";
import { amounts, currencyFor } from "../src/receipt.js";
import { FONTS } from "../src/fonts.js";
import { describe } from "../src/triggers.js";
import { checkClinic, sendDue, sendTest, receiptFile } from "../src/engine.js";
import { appUrl } from "../src/track.js";
import { nps } from "../src/nps.js";
import { localDay, addDays, atLocal, friendly } from "../src/time.js";
import { bearer, secretMatches, readBody } from "../src/auth.js";
import { looksLikeFlowPass, readFlowPass, keyPrint, flowOrigin } from "../src/flow-link.js";
import { GENDERS, MONTHS, marketingAgeBands, choiceFields, startScan, stepScan, scanProgress, scanResult, typesFor, describeAudience } from "../src/marketing-audience.js";
import { startCopy, stopCopy, stepCopy, copyStatus } from "../src/patient-sync.js";
import { countNewsletter, queueNewsletter, stopNewsletter, newsletterHistory, NEWS } from "../src/newsletter.js";
import { senderInfo } from "../src/send.js";

const MAX_IMAGE = 1_500_000;

function withSummaries(s) {
  return { ...s, messages: s.messages.map((m) => ({ ...m, builtin: BUILTINS.some((b) => b.id === m.id), summary: describe(m) })) };
}
// Switching sending on (it was off) starts clean: nothing that happened while it was off is
// caught up on, and no email whose own time has already passed is sent late.
const RESTART = "sending_since = CASE WHEN $3::boolean AND NOT active THEN now() ELSE sending_since END, checked_at = CASE WHEN $3::boolean AND NOT active THEN now() ELSE checked_at END";
const pub = (c) => ({ id: c.id, name: c.name, timezone: c.timezone, shard: c.shard, active: c.active, flowLinked: !!c.flow_clinic_id, checkedAt: c.checked_at, createdAt: c.created_at, settings: withSummaries(settingsOf(c)) });

// Made-up details for previews, timed so {day} reads naturally for each kind of message.
function sample(rule, clinic, s, now = new Date()) {
  const tz = clinic.timezone, today = localDay(now, tz);
  const offset = { booked: 6, before: rule.timing?.mode === "hours" ? 0 : rule.timing?.days || 1, after: 0, cancelled: 3, dna: 0, lapsed: -7 * (rule.timing?.weeks || 8), paid: 0, birthday: -60 }[rule.trigger] ?? 1;
  let start = atLocal(addDays(today, offset), 9, 30, tz);
  if (rule.trigger === "before" && rule.timing?.mode === "hours") start = new Date(now.getTime() + rule.timing.hours * 3600e3);
  // The first location the message is for (or that has notes), so its parking and phone show.
  const ids = Object.keys(s.locations || {});
  const businessId = (rule.who?.locations || []).find((id) => s.locations?.[id]) || ids[0] || null;
  const d = {
    clinic: s.brand.displayName || clinic.name, tz, firstName: "Sam", lastName: "Taylor",
    startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 30 * 60e3).toISOString(), when: friendly(start, tz),
    practitioner: "Riley Morgan", appointmentType: "Initial consultation",
    location: s.brand.address || "12 Example Road, Kowhai Bay", businessId,
  };
  const l = locationFor(s, d);
  if (rule.trigger === "paid") d.receipt = sampleReceipt(clinic, s, start, now);
  return { ...d, ...l, parking: l.parking || (businessId ? "" : "Free parking outside"), bookingUrl: bookingUrlFor(s, d, { sameAppointment: rule.trigger === "dna" }) };
}
// A made-up receipt: two lines, tax at 15%, paid just now.
function sampleReceipt(clinic, s, start, now) {
  const tax = { tax_rate: "15.0", tax_name: "GST" };
  return {
    number: "1042", issueDate: localDay(now, clinic.timezone), paidAt: now.toISOString(), currency: currencyFor(null, clinic.shard),
    ...amounts([{ name: "Initial consultation", quantity: 1, total_including_tax: "95.0", ...tax }, { name: "Exercise band", quantity: 2, total_including_tax: "25.0", ...tax }]),
    patient: "Sam Taylor", billedTo: null, practitioner: "Riley Morgan", designation: "Physiotherapist",
    visit: start.toISOString(), appointmentType: "Initial consultation",
    business: { name: s.brand.displayName || clinic.name, address: s.brand.address || "12 Example Road, Kowhai Bay", registration: "" },
  };
}

const IMG = [
  ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/gif", (b) => b.slice(0, 4).toString("latin1") === "GIF8"],
  ["image/webp", (b) => b.slice(0, 4).toString("latin1") === "RIFF" && b.slice(8, 12).toString("latin1") === "WEBP"],
];

async function dashboard(clinic, days) {
  const p = [clinic.id, days];
  // Newsletters have their own page and figures; these are the appointment emails.
  const win = `clinic_id=$1 AND newsletter_id IS NULL AND ref NOT LIKE 'test@%' AND coalesce(sent_at, send_at) >= now() - make_interval(days => $2::int) AND status <> 'pending'`;
  const [tot, byKind, daily, upcoming, reasons] = await Promise.all([
    db().query(`SELECT count(*) FILTER (WHERE status='sent')::int sent, count(opened_at) FILTER (WHERE status='sent')::int opened,
      count(clicked_at) FILTER (WHERE status='sent')::int clicked, count(bounced_at) FILTER (WHERE NOT test)::int bounced,
      count(complained_at) FILTER (WHERE NOT test)::int complained, count(unsubscribed_at) FILTER (WHERE NOT test)::int unsubscribed, count(*) FILTER (WHERE status='skipped')::int skipped, count(*) FILTER (WHERE status='failed')::int failed,
      count(*) FILTER (WHERE status='sent' AND test)::int test_sent, count(delivered_at)::int delivered FROM queue WHERE ${win}`, p),
    db().query(`SELECT kind, count(*) FILTER (WHERE status='sent')::int sent, count(opened_at) FILTER (WHERE status='sent')::int opened,
      count(clicked_at) FILTER (WHERE status='sent')::int clicked, count(*) FILTER (WHERE status='skipped')::int skipped, max(sent_at) last_sent
      FROM queue WHERE ${win} GROUP BY kind`, p),
    db().query(`SELECT to_char((sent_at AT TIME ZONE $3)::date, 'YYYY-MM-DD') d, count(*)::int sent, count(opened_at)::int opened, count(clicked_at)::int clicked
      FROM queue WHERE clinic_id=$1 AND newsletter_id IS NULL AND status='sent' AND ref NOT LIKE 'test@%' AND sent_at >= now() - make_interval(days => $2::int) GROUP BY 1 ORDER BY 1`, [...p, clinic.timezone]),
    db().query(`SELECT id, kind, send_at, data->>'firstName' first_name, data->>'lastName' last_name, data->>'when' "when", (SELECT count(*) FROM queue WHERE clinic_id=$1 AND newsletter_id IS NULL AND status='pending')::int total
      FROM queue WHERE clinic_id=$1 AND newsletter_id IS NULL AND status='pending' ORDER BY send_at LIMIT 8`, [clinic.id]),
    db().query(`SELECT reason, count(*)::int n FROM queue WHERE ${win} AND status='skipped' GROUP BY reason ORDER BY n DESC LIMIT 6`, p),
  ]);
  return { days, totals: tot.rows[0], byKind: byKind.rows, daily: daily.rows, upcoming: upcoming.rows, pending: upcoming.rows[0]?.total || 0, skippedReasons: reasons.rows, feedback: await feedbackSummary(clinic, days) };
}

async function feedbackSummary(clinic, days) {
  const [{ rows }, sent] = await Promise.all([
    db().query("SELECT score FROM feedback WHERE clinic_id=$1 AND NOT test AND created_at >= now() - make_interval(days => $2::int)", [clinic.id, days]),
    db().query(`SELECT count(*)::int n FROM queue WHERE clinic_id=$1 AND status='sent' AND NOT test AND ref NOT LIKE 'test@%' AND sent_at >= now() - make_interval(days => $2::int)
      AND kind = ANY($3)`, [clinic.id, days, settingsOf(clinic).messages.filter((m) => m.content.blocks.some((b) => b.t === "score")).map((m) => m.id)]),
  ]);
  return { ...nps(rows.map((r) => r.score)), asked: sent.rows[0].n };
}
// Every answer, newest first: score, comment, who and which visit (from the email's own row).
async function feedbackList(clinic, f) {
  const where = ["f.clinic_id=$1"], p = [clinic.id];
  if (f.tests !== "1") where.push("NOT f.test");
  const band = { promoters: "f.score >= 9", passives: "f.score BETWEEN 7 AND 8", detractors: "f.score <= 6", comments: "f.comment IS NOT NULL" }[f.band];
  if (band) where.push(band);
  const offset = Math.max(0, Math.min(5000, Number(f.offset) || 0));
  const { rows } = await db().query(
    `SELECT f.queue_id id, f.score, f.comment, f.test, f.created_at, f.updated_at, q.kind, q.to_email, q.data->>'firstName' first_name, q.data->>'lastName' last_name,
       q.data->>'when' "when", q.data->>'practitioner' practitioner, q.data->>'appointmentType' appointment_type
     FROM feedback f JOIN queue q ON q.id=f.queue_id WHERE ${where.join(" AND ")} ORDER BY f.created_at DESC LIMIT 51 OFFSET ${offset}`, p);
  return { rows: rows.slice(0, 50), more: rows.length > 50 };
}

async function activity(clinic, f) {
  const where = ["clinic_id=$1"], p = [clinic.id];
  const add = (sql, v) => { p.push(v); where.push(sql.replace("?", `$${p.length}`)); };
  const st = { scheduled: "status='pending'", sent: "status='sent'", opened: "opened_at IS NOT NULL", clicked: "clicked_at IS NOT NULL", notsent: "status='skipped'", failed: "status='failed'", bounced: "(bounced_at IS NOT NULL OR complained_at IS NOT NULL)", unsubscribed: "unsubscribed_at IS NOT NULL", tests: "ref LIKE 'test@%'" }[f.status];
  if (st) where.push(st);
  if (f.kind) add("kind = ?", String(f.kind));
  // A newsletter's thousands of rows stay out of the everyday log; its own page links here with ?newsletter=.
  if (/^\d{1,18}$/.test(String(f.newsletter || ""))) add("newsletter_id = ?", String(f.newsletter));
  else where.push("newsletter_id IS NULL");
  if (f.q) {
    p.push(`%${String(f.q).trim().slice(0, 80)}%`);
    const n = `$${p.length}`;
    where.push(`(to_email ILIKE ${n} OR (coalesce(data->>'firstName','') || ' ' || coalesce(data->>'lastName','')) ILIKE ${n} OR subject ILIKE ${n})`);
  }
  const offset = Math.max(0, Math.min(5000, Number(f.offset) || 0));
  const { rows } = await db().query(
    `SELECT id, kind, trigger, newsletter_id, status, reason, to_email, subject, send_at, sent_at, test, opened_at, opens, clicked_at, clicks, delivered_at, bounced_at, complained_at, unsubscribed_at,
      ref LIKE 'test@%' AS test_send, data->>'firstName' first_name, data->>'lastName' last_name, data->>'when' "when", data->>'appointmentType' appointment_type,
      coalesce(data->'receipt'->>'number', data->>'invoiceNumber') invoice_number, data->'receipt'->>'total' amount, data->'receipt'->>'currency' currency
     FROM queue WHERE ${where.join(" AND ")} ORDER BY coalesce(sent_at, send_at) DESC, id DESC LIMIT 51 OFFSET ${offset}`, p);
  return { rows: rows.slice(0, 50), more: rows.length > 50 };
}

async function lists(clinic) {
  const api = client(open(clinic.cliniko_key, `clinic:${clinic.id}`));
  // The last two only feed marketing groups, so a clinic whose key can't read them still gets the rest.
  const [types, pracs, biz, concessions, publicSettings] = await Promise.all([
    api.all("/appointment_types?per_page=100", "appointment_types", 5),
    api.all("/practitioners?per_page=100", "practitioners", 5),
    api.all("/businesses?per_page=100", "businesses", 3),
    api.all("/concession_types?per_page=100", "concession_types", 2).catch(() => []),
    api.get("/settings/public").catch(() => null),
  ]);
  const live = types.filter((t) => !t.archived_at);
  return {
    types: live.map((t) => ({ id: String(t.id), name: t.name, category: String(t.category || "").trim() })),
    categories: [...new Set(live.map((t) => String(t.category || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    practitioners: pracs.map((x) => ({ id: String(x.id), name: [x.title, x.first_name, x.last_name].filter(Boolean).join(" ") })),
    locations: biz.map((b) => ({ id: String(b.id), name: b.business_name || b.display_name || "Clinic", address: [b.address_1, b.city].filter(Boolean).join(", ") })),
    concessions: concessions.filter((c) => !c.archived_at && c.name).map((c) => ({ id: String(c.id), name: String(c.name) })),
    customFields: choiceFields(publicSettings?.patient_custom_fields_definition),
  };
}

// Counting a marketing group, a step at a time (src/marketing-audience.js). One count per clinic:
// its row holds the state between steps (Cliniko patient ids and scrambled addresses, never a
// name or an address itself). When the count finishes only the tally of lookups this minute
// is kept, so the next count paces itself against Cliniko's limit too.
async function countAudience(clinic, b, ruleOf) {
  const api = client(open(clinic.cliniko_key, `clinic:${clinic.id}`));
  const check = typeof b.check === "string" && /^[0-9a-f]{32}$/.test(b.check) ? b.check : null;
  const { rows: [row] } = await db().query("SELECT id, state FROM audience_checks WHERE clinic_id=$1", [clinic.id]);
  let state, id = check;
  if (check) {
    if (!row || row.id !== check || !row.state?.phase) return { status: 410, body: { error: "That count was stopped, or another one was started. Press Count again." } };
    state = row.state;
  } else {
    const rule = ruleOf();
    if (rule.trigger !== "campaign") return { status: 400, body: { error: "Choose a marketing draft." } };
    // A count nobody finished doesn't keep its patient ids.
    await db().query("UPDATE audience_checks SET state = jsonb_build_object('win', state->'win') WHERE updated_at < now() - interval '1 hour' AND state ? 'phase'");
    // A category is whatever appointment types are in it today.
    const typeList = rule.who.campaignAudience.categories.length ? await api.all("/appointment_types?per_page=100", "appointment_types", 5) : [];
    state = startScan(rule.who, clinic.timezone, typesFor(rule.who, typeList));
    if (row?.state?.win) state.win = row.state.win;
    id = crypto.randomBytes(16).toString("hex");
  }
  const { rows } = await db().query("SELECT email FROM suppression WHERE clinic_id=$1", [clinic.id]);
  const waitMs = await stepScan(api, state, new Set(rows.map((x) => x.email.toLowerCase())));
  const done = state.phase === "done";
  await db().query(`INSERT INTO audience_checks (clinic_id, id, state) VALUES ($1,$2,$3)
    ON CONFLICT (clinic_id) DO UPDATE SET id=EXCLUDED.id, state=EXCLUDED.state, updated_at=now()`, [clinic.id, id, JSON.stringify(done ? { win: state.win } : state)]);
  return { status: 200, body: done ? { done: true, ...scanResult(state) } : { done: false, check: id, waitMs, ...scanProgress(state) } };
}

// A picture a clinic uploads (or Flow Forms hands over): checked by its bytes, kept once per clinic.
async function saveImage(clinicId, dataUrl, name) {
  const m = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) return { error: "That isn't a picture we can use." };
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length > MAX_IMAGE) return { error: "That picture is too big (1.5 MB at most)." };
  const kind = IMG.find(([, test]) => test(bytes));
  if (!kind) return { error: "Please use a PNG, JPEG, GIF or WebP picture." };
  const hash = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const { rows: [a] } = await db().query(
    `INSERT INTO assets (clinic_id, hash, mime, size, bytes, name) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (clinic_id, hash) DO UPDATE SET name=coalesce(EXCLUDED.name, assets.name) RETURNING id, hash`,
    [clinicId, hash, kind[0], bytes.length, bytes, String(name || "").slice(0, 120) || null]);
  return { ref: `${a.id}.${a.hash}` };
}

// The clinic's Flow Forms branding, handed over server to server (action flow-brand, "srv" pass):
// its logo, logo for dark backgrounds, colour and practice details. Only what Flow Forms has is
// taken; everything else about the emails (fonts, header, links) is left as it is. Used when a
// clinic first gets Messenger and by "Use my Flow Forms branding" on the Branding page.
async function flowBrand(flowClinicId, b) {
  const { rows: [clinic] } = await db().query("SELECT * FROM clinics WHERE flow_clinic_id=$1", [flowClinicId]);
  if (!clinic) return { status: 404, body: { error: "Messenger isn't set up for this clinic yet." } };
  const from = b.brand && typeof b.brand === "object" ? b.brand : {};
  const st = settingsOf(clinic), patch = {}, took = [];
  for (const [theirs, ours, label] of [["logo", "logo", "logo"], ["logoDark", "logoDark", "logo for dark backgrounds"]]) {
    if (!from[theirs]) continue;
    const a = await saveImage(clinic.id, from[theirs], "From Flow Forms");
    if (a.ref) { patch[ours] = a.ref; took.push(label); }
  }
  if (/^#[0-9a-f]{6}$/i.test(String(from.colour || ""))) { patch.colour = from.colour; patch.buttonColour = ""; took.push("colour"); }
  let details = false;
  for (const k of ["displayName", "phone", "email", "website", "address"]) {
    if (typeof from[k] === "string" && from[k].trim()) { patch[k] = from[k].trim(); details = true; }
  }
  if (details) took.push("practice details");
  if (!took.length) return { status: 200, body: { took: [] } };
  await db().query("UPDATE clinics SET settings=$2 WHERE id=$1", [clinic.id, normaliseSettings({ ...st, brand: { ...st.brand, ...patch } })]);
  return { status: 200, body: { took } };
}

// Flow Forms' server makes sure its clinic has a Messenger clinic (action flow-link, "srv" pass
// only). It first says only a print of the Cliniko key it holds; the key itself is sent when
// Messenger has no clinic for it yet, or holds a different key (the clinic re-pasted it in Flow
// Forms). An unlinked clinic made here earlier with the very same key is adopted, not doubled.
async function flowLink(flowClinicId, b, secret) {
  const key = typeof b.key === "string" ? b.key.trim() : "";
  const { rows: [linked] } = await db().query("SELECT * FROM clinics WHERE flow_clinic_id=$1", [flowClinicId]);
  const printOf = (c) => { try { return keyPrint(open(c.cliniko_key, `clinic:${c.id}`), secret); } catch { return ""; } };
  if (linked && !key) return { status: 200, body: printOf(linked) === b.print ? { linked: true } : { needKey: true } };
  if (!key) return { status: 200, body: { needKey: true } };
  let api;
  try { api = client(key); await api.get("/businesses?per_page=1"); }
  catch { return { status: 400, body: { error: "Cliniko didn't accept the clinic's key. Check it in Flow Forms under Settings, Cliniko." } }; }
  if (linked) {
    await db().query("UPDATE clinics SET cliniko_key=$2, shard=$3 WHERE id=$1", [linked.id, seal(key, `clinic:${linked.id}`), api.shard]);
    return { status: 200, body: { linked: true } };
  }
  const { rows: loose } = await db().query("SELECT * FROM clinics WHERE flow_clinic_id IS NULL ORDER BY id");
  const same = loose.find((c) => printOf(c) === keyPrint(key, secret));
  if (same) {
    await db().query("UPDATE clinics SET flow_clinic_id=$2 WHERE id=$1 AND flow_clinic_id IS NULL", [same.id, flowClinicId]);
    return { status: 200, body: { linked: true, adopted: true } };
  }
  const name = String(b.name || "New clinic").slice(0, 120);
  let tz = String(b.timezone || "Pacific/Auckland");
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { tz = "Pacific/Auckland"; }
  // Paused to begin with (owner, 8 Dec: opening the page once sent her 45 test emails, one for every
  // visit booked): nothing is read from Cliniko or sent until the clinic ticks "Sending is on".
  const c = await db().connect();
  try {
    await c.query("BEGIN");
    const { rows } = await c.query("INSERT INTO clinics (name, timezone, shard, cliniko_key, settings, flow_clinic_id, active) VALUES ($1,$2,$3,'pending',$4,$5,false) RETURNING id",
      [name, tz, api.shard, normaliseSettings({ testEmail: b.testEmail || "" }), flowClinicId]);
    await c.query("UPDATE clinics SET cliniko_key=$2 WHERE id=$1", [rows[0].id, seal(key, `clinic:${rows[0].id}`)]);
    await c.query("COMMIT");
    return { status: 200, body: { linked: true, created: true } };
  } catch (e) {
    await c.query("ROLLBACK");
    // Two tabs opening Messenger for the first time: the other one made it.
    if (e.code === "23505") return { status: 200, body: { linked: true } };
    throw e;
  } finally { c.release(); }
}

export default async function handler(req, res) {
  // Two ways in: the admin password (every clinic), or a pass from Flow Forms (one clinic).
  const token = bearer(req);
  const flow = looksLikeFlowPass(token) ? readFlowPass(token, process.env.FLOW_LINK_SECRET) : null;
  if (looksLikeFlowPass(token) ? !flow : !secretMatches(token, process.env.ADMIN_SECRET)) {
    return res.status(401).json({ error: looksLikeFlowPass(token) ? "Please open Messenger from Flow Forms again." : "Wrong admin password." });
  }
  try {
    await ensureSchema();
    const action = req.query.action || "";
    let b = null;
    if (flow) {
      if (action === "flow-link") {
        if (req.method !== "POST" || flow.kind !== "srv") return res.status(403).json({ error: "Not allowed." });
        const out = await flowLink(flow.clinicId, await readBody(req, 20_000), process.env.FLOW_LINK_SECRET);
        return res.status(out.status).json(out.body);
      }
      if (action === "flow-brand") {
        if (req.method !== "POST" || flow.kind !== "srv") return res.status(403).json({ error: "Not allowed." });
        const out = await flowBrand(flow.clinicId, await readBody(req, 4_300_000));
        return res.status(out.status).json(out.body);
      }
      // Flow Forms bills Messenger as an add-on: when a clinic's free days end with nothing to bill
      // it pauses sending here ({hold: true}), and switches it back on once it is on the bill.
      if (action === "flow-hold") {
        if (req.method !== "POST" || flow.kind !== "srv") return res.status(403).json({ error: "Not allowed." });
        const hb = await readBody(req, 10_000);
        const { rows: [c] } = await db().query("SELECT id, active FROM clinics WHERE flow_clinic_id=$1", [flow.clinicId]);
        if (!c) return res.status(404).json({ error: "Messenger isn't set up for this clinic yet." });
        const on = hb.hold !== true;
        if (c.active !== on) await db().query(`UPDATE clinics SET active=$2::boolean, ${RESTART.replaceAll("$3", "$2")} WHERE id=$1`, [c.id, on]);
        console.log("messenger: flow-hold", JSON.stringify({ clinic: String(c.id), hold: !on, was: c.active }));
        return res.json({ wasActive: c.active, active: on });
      }
      // Everything else is about the one clinic the pass names, whatever id the request carries.
      if (flow.kind !== "ui" || action === "create") return res.status(403).json({ error: "Not allowed." });
      const { rows: [mine] } = await db().query("SELECT id FROM clinics WHERE flow_clinic_id=$1", [flow.clinicId]);
      if (!mine) return res.status(404).json({ error: "Messenger isn't set up for this clinic yet. Open it from Flow Forms again." });
      req.query.id = String(mine.id);
      if (req.method === "POST") { b = { ...(await readBody(req, 3_000_000)), id: mine.id }; }
    } else if (action === "flow-link" || action === "flow-brand" || action === "flow-hold") return res.status(403).json({ error: "Not allowed." });
    if (req.method === "GET") {
      if (!action) {
        const { rows } = flow
          ? await db().query("SELECT * FROM clinics WHERE id=$1", [req.query.id])
          : await db().query("SELECT * FROM clinics ORDER BY id");
        return res.json({
          clinics: rows.map(pub),
          meta: {
            triggers: TRIGGERS, tags: TAGS, receiptTags: RECEIPT_TAGS, blockTypes: BLOCK_TYPES, builtins: BUILTINS, reasons: REASONS,
            fonts: Object.fromEntries(Object.entries(FONTS).map(([k, v]) => [k, { label: v.label, stack: v.stack, google: !!v.g }])),
            dryRun: process.env.MESSENGER_DRY_RUN === "1", ...senderInfo(), appUrl: appUrl(req),
            webhook: !!process.env.RESEND_WEBHOOK_SECRET,
            audience: { ages: Object.keys(marketingAgeBands), genders: GENDERS, months: MONTHS },
            ...(flow ? { flow: { origin: flowOrigin() } } : {}),
          },
        });
      }
      const { rows: [clinic] } = await db().query("SELECT * FROM clinics WHERE id=$1", [req.query.id]);
      if (!clinic) return res.status(404).json({ error: "No such clinic." });
      if (action === "dashboard") return res.json(await dashboard(clinic, [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30));
      if (action === "activity") return res.json(await activity(clinic, req.query));
      if (action === "feedback") return res.json(await feedbackList(clinic, req.query));
      if (action === "lists") {
        try { return res.json(await lists(clinic)); } catch (e) { return res.json({ types: [], categories: [], practitioners: [], locations: [], concessions: [], customFields: [], error: `Couldn't read Cliniko: ${e.message}` }); }
      }
      if (action === "assets") {
        const { rows } = await db().query("SELECT id, hash, mime, size, name, created_at FROM assets WHERE clinic_id=$1 ORDER BY id DESC LIMIT 60", [clinic.id]);
        return res.json({ assets: rows.map((a) => ({ ref: `${a.id}.${a.hash}`, name: a.name, size: a.size, mime: a.mime })) });
      }
      if (action === "suppression") {
        const { rows } = await db().query("SELECT email, scope, reason, created_at FROM suppression WHERE clinic_id=$1 ORDER BY created_at DESC LIMIT 500", [clinic.id]);
        return res.json({ rows });
      }
      if (action === "patient-copy") return res.json({ copy: await copyStatus(clinic.id) });
      if (action === "newsletters") return res.json({ copy: await copyStatus(clinic.id), newsletters: await newsletterHistory(clinic.id), max: NEWS.maxAudience });
      if (action === "starter") return res.json({ rule: { ...starterFor(String(req.query.trigger || "booked"), req.query.format), summary: "" } });
      return res.status(400).json({ error: "Unknown action." });
    }
    if (req.method !== "POST") return res.status(405).end();
    b ??= await readBody(req, 3_000_000);

    if (action === "create") {
      const key = String(b.key || "").trim();
      let api;
      try { api = client(key); } catch (e) { return res.status(400).json({ error: e.message }); }
      let biz;
      try { biz = await api.get("/businesses?per_page=1"); } catch { return res.status(400).json({ error: "Cliniko didn't accept that key." }); }
      const name = String(b.name || biz.businesses?.[0]?.business_name || "New clinic").slice(0, 120);
      const tz = String(b.timezone || "Pacific/Auckland");
      try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { return res.status(400).json({ error: "Unknown timezone." }); }
      const c = await db().connect();
      try {
        await c.query("BEGIN");
        const { rows } = await c.query("INSERT INTO clinics (name, timezone, shard, cliniko_key, settings) VALUES ($1,$2,$3,'pending',$4) RETURNING *",
          [name, tz, api.shard, normaliseSettings({ testEmail: b.testEmail || "" })]);
        await c.query("UPDATE clinics SET cliniko_key=$2 WHERE id=$1", [rows[0].id, seal(key, `clinic:${rows[0].id}`)]);
        await c.query("COMMIT");
        return res.json({ clinic: pub(rows[0]) });
      } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
    }

    const { rows: [clinic] } = await db().query("SELECT * FROM clinics WHERE id=$1", [b.id]);
    if (!clinic) return res.status(404).json({ error: "No such clinic." });
    const draft = () => normaliseSettings({ ...settingsOf(clinic), ...(b.settings || {}) });
    const ruleOf = () => normaliseRule(b.rule, BUILTINS.find((m) => m.id === b.rule?.id));

    if (action === "settings") {
      const next = draft();
      const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 120) : null;
      const { rows: [c] } = await db().query(`UPDATE clinics SET settings=$2, active=coalesce($3::boolean, active), name=coalesce($4, name), ${RESTART} WHERE id=$1 RETURNING *`,
        [clinic.id, next, typeof b.active === "boolean" ? b.active : null, name]);
      // A message switched off takes its scheduled emails with it.
      const on = new Set(next.messages.filter((m) => m.on).map((m) => m.id));
      await db().query("UPDATE queue SET status='skipped', reason='message switched off' WHERE clinic_id=$1 AND status='pending' AND newsletter_id IS NULL AND NOT (kind = ANY($2))", [clinic.id, [...on]]);
      return res.json({ clinic: pub(c) });
    }
    if (action === "campaign-audience") {
      let out;
      try { out = await countAudience(clinic, b, ruleOf); }
      catch (e) {
        console.error("audience:", e.message);
        return res.status(502).json({ error: "Couldn’t count the patients in Cliniko. Try again shortly." });
      }
      return res.status(out.status).json(out.body);
    }
    // Messenger's own copy of the clinic's patients (what a newsletter group is counted from).
    if (action === "patient-copy-start") {
      await startCopy(clinic.id);
      return res.json({ copy: await copyStatus(clinic.id) });
    }
    if (action === "patient-copy-step") {
      // The page steps the first read along while it is open; the cron carries on when it isn't.
      const out = await stepCopy(clinic, { budgetMs: 20_000 });
      return res.json({ ...out, copy: await copyStatus(clinic.id) });
    }
    if (action === "patient-copy-stop") {
      const { rows: [busy] } = await db().query("SELECT 1 FROM newsletters WHERE clinic_id=$1 AND status='sending'", [clinic.id]);
      if (busy) return res.status(409).json({ error: "A newsletter is still sending. Stop it first." });
      await stopCopy(clinic.id);
      return res.json({ copy: await copyStatus(clinic.id) });
    }
    if (action === "newsletter-count") {
      // The draft as it is on screen (not yet saved), else the saved one.
      const rule = b.rule ? ruleOf() : settingsOf(clinic).messages.find((m) => m.id === b.draftId && m.trigger === "campaign");
      if (!rule || rule.trigger !== "campaign") return res.status(400).json({ error: "Choose a newsletter draft." });
      try { return res.json({ ...(await countNewsletter(clinic, rule)), summary: describeAudience(rule.who, b.names || {}) }); }
      catch (e) {
        console.error("newsletter count:", e.message);
        return res.status(502).json({ error: "Couldn’t count the group just now. Try again shortly." });
      }
    }
    if (action === "newsletter-send") {
      const draftId = String(b.draftId || "");
      const expect = Number.isFinite(Number(b.expect)) && b.expect !== null && b.expect !== "" ? Number(b.expect) : null;
      const out = await queueNewsletter(clinic, draftId, { expect, again: b.again === true });
      if (out.status === 200) console.log("messenger: newsletter", JSON.stringify({ clinic: String(clinic.id), id: String(out.body.id), total: out.body.total }));
      return res.status(out.status).json(out.body);
    }
    if (action === "newsletter-stop") {
      const nid = String(b.newsletterId || "");
      if (!/^\d{1,18}$/.test(nid)) return res.status(400).json({ error: "Which newsletter?" });
      const ok = await stopNewsletter(clinic.id, nid, "Stopped by the clinic");
      return ok ? res.json({ ok: true }) : res.status(409).json({ error: "That newsletter has already finished." });
    }
    if (action === "preview") {
      const s = draft(), rule = ruleOf();
      // A clinic on Flow Forms sees the form button as a patient gets it (a link of their own).
      const form = clinic.flow_clinic_id && FORM_TRIGGERS.includes(rule.trigger) ? { url: "https://form.example/your-form", own: true } : null;
      const mail = renderEmail(rule, { ...sample(rule, clinic, s), ...(form ? { form } : {}) }, s.brand, { appUrl: appUrl(req) });
      return res.json({ ...mail, summary: describe(rule, b.names || {}) });
    }
    if (action === "pdf") {
      // The receipt's PDF with sample details, to look at before switching it on.
      const s = draft(), rule = ruleOf();
      const out = await receiptFile(sample({ ...rule, trigger: "paid" }, clinic, s), s.brand, clinic.name);
      if (!out.file) return res.status(400).json({ error: `The PDF couldn't be made: ${out.error}` });
      return res.json(out.file);
    }
    if (action === "test-send") {
      const s = draft(), rule = ruleOf();
      try { return res.json(await sendTest({ clinic, rule, settings: s, data: sample(rule, clinic, s), app: appUrl(req) })); }
      catch (e) { return res.status(400).json({ error: e.message }); }
    }
    if (action === "upload") {
      const a = await saveImage(clinic.id, b.dataUrl, b.name);
      if (a.error) return res.status(400).json({ error: a.error });
      return res.json({ ref: a.ref, url: `${appUrl(req)}/api/img?i=${a.ref}` });
    }
    if (action === "unsuppress") {
      await db().query("DELETE FROM suppression WHERE clinic_id=$1 AND email=lower($2)", [clinic.id, String(b.email || "")]);
      return res.json({ ok: true });
    }
    if (action === "run") {
      const check = await checkClinic(clinic);
      const sent = await sendDue({ budgetMs: 20_000, app: appUrl(req) });
      return res.json({ check, sent });
    }
    return res.status(400).json({ error: "Unknown action." });
  } catch (e) {
    console.error("clinics:", e.message);
    return res.status(500).json({ error: e.message });
  }
}
