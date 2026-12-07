// Flow Forms opens Messenger for a clinic that is signed in there (owner, 8 Dec: one Flow, the
// same login, Messenger as an add-on). Flow Forms and Messenger share FLOW_LINK_SECRET; Flow Forms
// signs a short-lived pass naming ITS clinic id, and everything asked with that pass is tied to
// the one Messenger clinic linked to it (clinics.flow_clinic_id). Messenger never sees a Flow
// Forms session and Flow Forms never sees ADMIN_SECRET.
//   fl1.<base64url {"c": flow clinic id, "k": "ui" | "srv", "exp": seconds}>.<base64url hmac-sha256>
// "srv" passes are made and used by Flow Forms' server only (linking a clinic, which carries the
// Cliniko key); "ui" passes are handed to the browser.
import crypto from "node:crypto";

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const sign = (body, secret) => crypto.createHmac("sha256", secret).update("fl1." + body).digest();
const CLINIC = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const looksLikeFlowPass = (token) => typeof token === "string" && token.startsWith("fl1.");

export function makeFlowPass(clinicId, kind, secret, ttlSeconds = 3600, now = Date.now()) {
  const body = b64(JSON.stringify({ c: clinicId, k: kind, exp: Math.floor(now / 1000) + ttlSeconds }));
  return `fl1.${body}.${b64(sign(body, secret))}`;
}

// → { clinicId, kind } or null. Never throws.
export function readFlowPass(token, secret, now = Date.now()) {
  if (!secret || String(secret).length < 32 || !looksLikeFlowPass(token) || token.length > 600) return null;
  const [, body, mac, extra] = token.split(".");
  if (!body || !mac || extra !== undefined) return null;
  let given;
  try { given = Buffer.from(mac, "base64url"); } catch { return null; }
  const want = sign(body, secret);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  if (!p || typeof p.c !== "string" || !CLINIC.test(p.c) || !["ui", "srv"].includes(p.k)) return null;
  if (!Number.isFinite(p.exp) || p.exp * 1000 <= now) return null;
  return { clinicId: p.c, kind: p.k };
}

// Whether two Cliniko keys are the same, without either side sending its key to ask.
export const keyPrint = (key, secret) => crypto.createHmac("sha256", secret).update("key:" + String(key).trim()).digest("hex");

// Where Flow Forms' staff app lives: the only page allowed to hand a pass to the embedded app.
export function flowOrigin() {
  try { return new URL(process.env.FLOW_APP_URL || "https://app.flowforms.nz").origin; } catch { return "https://app.flowforms.nz"; }
}
