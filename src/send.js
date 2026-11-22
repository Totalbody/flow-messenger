// Send through Resend. From the clinic's own verified domain when it has one,
// otherwise the shared address under the clinic's name.
export async function sendEmail({ to, subject, html, text, fromName, fromAddress, replyTo }) {
  if (process.env.MESSENGER_DRY_RUN === "1") return { id: "dry-run" };
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY not set");
  const addr = fromAddress || process.env.FROM_EMAIL;
  if (!addr) throw new Error("FROM_EMAIL not set");
  const name = String(fromName || "").replace(/["<>\r\n]/g, "").trim();
  const r = await fetch(process.env.RESEND_BASE_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: name ? `"${name}" <${addr}>` : addr, to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}`);
  return r.json();
}
