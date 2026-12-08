// The page behind the 0 to 10 buttons of a "How did we do?" email.
// GET only shows the page with the tapped number chosen: mail apps' link
// scanners open every link in an email, so nothing is recorded until the
// patient presses Send (POST). They can change the number and add a comment.
// A score of 6 or less is emailed to the clinic once, if the message asks for it.
import { db, ensureSchema } from "../src/db.js";
import { verifyScore } from "../src/track.js";
import { recordClick } from "../src/events.js";
import { settingsOf, locationFor } from "../src/settings.js";
import { esc } from "../src/templates.js";
import { sendEmail } from "../src/send.js";

const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : "#1f6f55");

function page(title, body, colour) {
  const c = hex(colour);
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{margin:0;background:#f3f5f4;font:16px/1.55 -apple-system,system-ui,Arial,sans-serif;color:#26352f}main{max-width:560px;margin:8vh auto;padding:0 16px}.c{background:#fff;border:1px solid #e1e6df;border-radius:14px;padding:28px}
h1{font-size:22px;margin:0 0 6px}p{margin:0 0 14px}.who{color:#66706b;font-size:14px;margin:0 0 18px}
.nums{display:grid;grid-template-columns:repeat(11,1fr);gap:5px;margin:8px 0 6px}.nums input{position:absolute;opacity:0;pointer-events:none}
.nums label{display:block;text-align:center;padding:11px 0;border:1px solid #cfd8d3;border-radius:8px;font-weight:700;cursor:pointer;color:${c}}
.nums input:checked+label{background:${c};border-color:${c};color:#fff}.nums input:focus-visible+label{outline:3px solid ${c}55}
.ends{display:flex;justify-content:space-between;color:#66706b;font-size:13px;margin-bottom:18px}
textarea{width:100%;box-sizing:border-box;min-height:110px;padding:12px;border:1px solid #cfd8d3;border-radius:10px;font:inherit}
label.t{display:block;font-weight:600;margin:0 0 8px}
.btn{display:block;width:100%;box-sizing:border-box;margin:16px 0 0;padding:14px;border-radius:10px;border:1px solid ${c};background:${c};color:#fff;font:600 16px inherit;cursor:pointer;text-align:center;text-decoration:none}
small{color:#66706b}@media(max-width:420px){.nums{grid-template-columns:repeat(6,1fr)}}</style></head><body><main><div class="c">${body}</div></main></body></html>`,
  { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" } });
}
const bad = () => page("Link not valid", "<h1>That link isn't valid</h1><p>Please reply to the email instead — the clinic would love to hear from you.</p>");

async function load(id) {
  await ensureSchema();
  const { rows: [row] } = await db().query(
    `SELECT q.id, q.clinic_id, q.kind, q.test, q.to_email, q.data, q.status, c.name AS clinic_name, c.settings, f.score, f.comment, f.alerted_at
       FROM queue q JOIN clinics c ON c.id=q.clinic_id LEFT JOIN feedback f ON f.queue_id=q.id WHERE q.id=$1`, [id]);
  if (!row || row.status !== "sent") return null;
  const s = settingsOf({ settings: row.settings });
  const rule = s.messages.find((m) => m.id === row.kind);
  const block = rule?.content.blocks.find((b) => b.t === "score");
  const clinic = s.brand.displayName || row.clinic_name;
  return { row, s, rule, clinic, question: String(block?.question || "How likely are you to recommend {clinic} to a friend or family member?").replace(/\{clinic\}/g, clinic),
    low: block?.low || "Not likely", high: block?.high || "Very likely", colour: s.brand.colour };
}

function form(x, action, score) {
  const nums = Array.from({ length: 11 }, (_, n) => `<span><input type="radio" name="s" id="s${n}" value="${n}"${n === score ? " checked" : ""} required><label for="s${n}">${n}</label></span>`).join("");
  const comment = x.row.comment || "";
  return `<h1>Thanks${x.row.data?.firstName && x.row.data.firstName !== "there" ? `, ${esc(x.row.data.firstName)}` : ""}!</h1><p class="who">${esc(x.clinic)}</p>
<form method="post" action="${action}"><label class="t">${esc(x.question)}</label><div class="nums">${nums}</div><div class="ends"><span>0 = ${esc(x.low)}</span><span>10 = ${esc(x.high)}</span></div>
<label class="t" for="c">Anything you'd like to tell us? <small>(optional)</small></label><textarea id="c" name="c" maxlength="2000">${esc(comment)}</textarea>
<button class="btn">Send</button></form>`;
}

export async function GET(request) {
  const p = new URL(request.url).searchParams;
  const v = verifyScore(p.get("t"), p.get("s"), p.get("h"));
  if (!v) return bad();
  const x = await load(v.id).catch(() => null);
  if (!x) return bad();
  try { await recordClick(v.id, `score:${v.score}`); } catch {}
  return page("How did we do?", form(x, `?${p.toString().replace(/&/g, "&amp;")}`, v.score), x.colour);
}

export async function POST(request) {
  const p = new URL(request.url).searchParams;
  const v = verifyScore(p.get("t"), p.get("s"), p.get("h"));
  if (!v) return bad();
  const x = await load(v.id).catch(() => null);
  if (!x) return bad();
  let f = new URLSearchParams();
  try { f = new URLSearchParams((await request.text()).slice(0, 20000)); } catch {}
  const score = /^(10|[0-9])$/.test(f.get("s") || "") ? Number(f.get("s")) : v.score;
  const comment = String(f.get("c") || "").replace(/\r\n?/g, "\n").trim().slice(0, 2000) || null;
  const { rows: [saved] } = await db().query(
    `INSERT INTO feedback (queue_id, clinic_id, score, comment, test) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (queue_id) DO UPDATE SET score=EXCLUDED.score, comment=EXCLUDED.comment, updated_at=now() RETURNING alerted_at`,
    [x.row.id, x.row.clinic_id, score, comment, !!x.row.test]);
  if (score <= 6 && x.rule?.options.alertLow && !saved.alerted_at) {
    try { await alertClinic(x, score, comment); await db().query("UPDATE feedback SET alerted_at=now() WHERE queue_id=$1", [x.row.id]); }
    catch (e) { console.error("feedback alert:", e.message); }
  }
  const review = locationFor(x.s, x.row.data || {}).reviewUrl;
  const ask = score >= 9 && /^https?:\/\//i.test(review || "")
    ? `<p>We're so glad. Would you mind sharing that in a review? It helps other people find us.</p><a class="btn" href="${esc(review)}" rel="noopener">Leave a review</a>` : "";
  const sorry = score <= 6 ? `<p>We're sorry it wasn't better. ${comment ? "The team will read what you wrote." : "If you'd like to tell us more, reply to the email and the team will get back to you."}</p>` : "";
  const note = x.row.test ? `<p><small>This was a test email, so the answer is kept as a test.</small></p>` : "";
  return page("Thank you", `<h1>Thank you</h1><p class="who">${esc(x.clinic)}</p><p>Your answer has been sent.</p>${sorry}${ask}${note}`, x.colour);
}

// The clinic hears about an unhappy patient straight away: the reply-to address,
// else the clinic's email. In test mode (or with neither) it goes to the test address.
async function alertClinic(x, score, comment) {
  const s = x.s, d = x.row.data || {};
  const to = (s.mode === "live" && (s.sender.replyTo || s.brand.email)) || s.testEmail;
  if (!to) return;
  const name = [d.firstName !== "there" ? d.firstName : "", d.lastName].filter(Boolean).join(" ") || "A patient";
  const visit = [d.when, d.practitioner && `with ${d.practitioner}`, d.appointmentType].filter(Boolean).join(" · ");
  const lines = [`${name} scored their visit ${score} out of 10.`, visit && `Visit: ${visit}`, x.row.to_email && `Email: ${x.row.to_email}`, comment ? `They wrote:\n${comment}` : "They didn't add a comment."].filter(Boolean);
  const text = [...lines, "", "Every answer is on Flow Messenger's Feedback page."].join("\n");
  await sendEmail({ to, subject: `${x.row.test ? "[Test] " : ""}Feedback: ${name} scored ${score}/10`, text,
    html: `<div style="font:15px/1.6 -apple-system,system-ui,Arial,sans-serif;color:#26352f;max-width:560px">${esc(text).replace(/\n/g, "<br>")}</div>`,
    fromName: "Flow Messenger", replyTo: x.row.test ? undefined : x.row.to_email || undefined });
}
