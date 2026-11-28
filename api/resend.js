// Resend's webhook: delivered, bounced, spam complaints. Signed with Svix;
// set RESEND_WEBHOOK_SECRET (whsec_…) from Resend → Webhooks. Without it,
// nothing is accepted.
import crypto from "node:crypto";
import { ensureSchema } from "../src/db.js";
import { recordProviderEvent } from "../src/events.js";

export function verifySvix(secret, id, ts, sigHeader, body, now = Date.now()) {
  if (!secret || !id || !ts || !sigHeader) return false;
  if (Math.abs(now / 1000 - Number(ts)) > 300) return false;
  const key = Buffer.from(String(secret).replace(/^whsec_/, ""), "base64");
  const want = crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest();
  return String(sigHeader).split(" ").some((part) => {
    const [v, sig] = part.split(",");
    if (v !== "v1" || !sig) return false;
    const got = Buffer.from(sig, "base64");
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  });
}

export async function POST(request) {
  const body = await request.text();
  const h = (k) => request.headers.get(k);
  if (!verifySvix(process.env.RESEND_WEBHOOK_SECRET, h("svix-id"), h("svix-timestamp"), h("svix-signature"), body)) {
    return new Response("bad signature", { status: 401 });
  }
  let evt;
  try { evt = JSON.parse(body); } catch { return new Response("bad body", { status: 400 }); }
  try { await ensureSchema(); await recordProviderEvent(evt, h("svix-id")); }
  catch (e) { console.error("resend webhook:", e.message); return new Response("retry", { status: 500 }); }
  return new Response("ok");
}
