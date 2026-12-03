// Send through Resend, from the shared address under the clinic's name.
// MESSENGER_DRY_RUN=1 renders and logs everything but sends nothing.
// attachments: [{ filename, content (base64) }], e.g. a receipt's PDF.
export async function sendEmail({ to, subject, html, text, fromName, replyTo, headers, attachments }) {
  if (process.env.MESSENGER_DRY_RUN === "1") return { id: "dry-run" };
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY not set");
  const addr = process.env.FROM_EMAIL;
  if (!addr) throw new Error("FROM_EMAIL not set");
  const name = String(fromName || "").replace(/["<>\r\n]/g, "").trim();
  const r = await fetch(process.env.RESEND_BASE_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: name ? `"${name}" <${addr}>` : addr, to: [to], subject, html, text,
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(headers ? { headers } : {}),
      ...(attachments?.length ? { attachments } : {}),
    }),
  });
  if (!r.ok) {
    let msg = "";
    try { msg = (await r.json())?.message || ""; } catch {}
    throw new Error(`Resend ${r.status}${msg ? `: ${String(msg).slice(0, 160)}` : ""}`);
  }
  return r.json();
}
