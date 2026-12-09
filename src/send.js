// Send through Resend, from the shared address under the clinic's name.
// MESSENGER_DRY_RUN=1 renders and logs everything but sends nothing.
// attachments: [{ filename, content (base64) }], e.g. a receipt's PDF.
//
// Two sending addresses (owner, 9 Dec): FROM_EMAIL for appointment emails, receipts, birthdays and
// feedback, and NEWSLETTER_FROM_EMAIL for newsletters, on a domain of its own (e.g.
// news@news.flowforms.nz). Mail providers keep a reputation per sending domain, so a newsletter's
// bounces and spam reports land on that domain and never on the one reminders come from. Unset (or
// not an email address) = newsletters use FROM_EMAIL, as they did before. Same Resend account and
// API either way, so newsletters stay on Resend's transactional (per email) pricing.
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
export const mainAddress = () => String(process.env.FROM_EMAIL || "").trim();
export function newsletterAddress() {
  const own = String(process.env.NEWSLETTER_FROM_EMAIL || "").trim();
  return EMAIL_RE.test(own) ? own : mainAddress();
}
// What Settings shows: the address newsletters use, whether it is their own, and whether
// NEWSLETTER_FROM_EMAIL is set to something that isn't an email address.
export function senderInfo() {
  const raw = String(process.env.NEWSLETTER_FROM_EMAIL || "").trim(), main = mainAddress(), news = newsletterAddress();
  return { fromEmail: main, newsletterFromEmail: news, newsletterOwn: !!news && news.toLowerCase() !== main.toLowerCase(), newsletterFromBad: !!raw && !EMAIL_RE.test(raw) };
}
// Resend refusing the FROM address itself (its domain not verified yet, or a malformed address),
// as opposed to one of the recipients: 403/422 with words about the domain or the from field.
export const senderRefused = (e) => (e?.status === 403 || e?.status === 422) && /not verified|verify (a|your) domain|`from`|from field/i.test(String(e?.message || ""));

function from(fromName, fromEmail) {
  const addr = fromEmail || mainAddress();
  if (!addr) throw new Error("FROM_EMAIL not set");
  const name = String(fromName || "").replace(/["<>\r\n]/g, "").trim();
  return name ? `"${name}" <${addr}>` : addr;
}
const body = ({ to, subject, html, text, fromName, fromEmail, replyTo, headers, attachments }) => ({
  from: from(fromName, fromEmail), to: [to], subject, html, text,
  ...(replyTo ? { reply_to: replyTo } : {}),
  ...(headers ? { headers } : {}),
  ...(attachments?.length ? { attachments } : {}),
});
async function post(url, payload) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY not set");
  const r = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  if (!r.ok) {
    let msg = "";
    try { msg = (await r.json())?.message || ""; } catch {}
    const e = new Error(`Resend ${r.status}${msg ? `: ${String(msg).slice(0, 160)}` : ""}`);
    e.status = r.status;
    throw e;
  }
  return r.json();
}
const base = () => process.env.RESEND_BASE_URL || "https://api.resend.com/emails";

export async function sendEmail(mail) {
  if (process.env.MESSENGER_DRY_RUN === "1") return { id: "dry-run" };
  return post(base(), body(mail));
}

// Up to 100 emails in one request (Resend's batch endpoint): the ids come back in the same
// order. No attachments here; a newsletter has none. An error carries Resend's status, so the
// caller can tell "slow down" (429, 5xx) from "one of these was refused" (another 4xx).
export const BATCH_MAX = 100;
export async function sendBatch(mails) {
  if (!mails.length) return [];
  if (mails.length > BATCH_MAX) throw new Error(`At most ${BATCH_MAX} emails in a batch`);
  if (process.env.MESSENGER_DRY_RUN === "1") return mails.map(() => "dry-run");
  const out = await post(`${base().replace(/\/+$/, "")}/batch`, mails.map(body));
  // Accepted means sent, even if the answer lists fewer ids than emails: sending again would double up.
  const ids = Array.isArray(out?.data) ? out.data.map((d) => d?.id || null) : [];
  return mails.map((_, i) => ids[i] || null);
}
