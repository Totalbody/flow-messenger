import crypto from "node:crypto";
export function secretMatches(given, want) {
  if (!given || !want) return false;
  const a = Buffer.from(String(given)), b = Buffer.from(String(want));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function bearer(req) {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7) : "";
}
// The request body as text, read from the stream (needed to check a signature).
export async function readRaw(req, max = 200_000) {
  if (typeof req.body === "string") return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString("utf8");
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Error("too large"); parts.push(Buffer.from(c)); }
  return Buffer.concat(parts).toString("utf8");
}
export async function readBody(req, max = 200_000) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  const s = await readRaw(req, max);
  try { return JSON.parse(s || "{}"); } catch { return {}; }
}


// Pilot credentials contain 256 random bits. Store only the digest.
export function clinicAccessCode() {
  return "fm_" + crypto.randomBytes(32).toString("base64url");
}

export function clinicAccessHash(code) {
  if (!/^fm_[A-Za-z0-9_-]{43}$/.test(code)) return null;
  return crypto.createHash("sha256").update(code).digest("hex");
}

export function clinicAllowed(access, id) {
  return access.admin || (access.clinicId != null && access.clinicId === String(id));
}
