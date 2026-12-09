// Send through Resend, from the shared address under the clinic's name.
// MESSENGER_DRY_RUN=1 renders and logs everything but sends nothing.
// attachments: [{ filename, content (base64) }], e.g. a receipt's PDF.
function from(fromName) {
  const addr = process.env.FROM_EMAIL;
  if (!addr) throw new Error("FROM_EMAIL not set");
  const name = String(fromName || "").replace(/["<>\r\n]/g, "").trim();
  return name ? `"${name}" <${addr}>` : addr;
}
const body = ({ to, subject, html, text, fromName, replyTo, headers, attachments }) => ({
  from: from(fromName), to: [to], subject, html, text,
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
