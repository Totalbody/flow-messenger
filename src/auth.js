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
export async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let s = ""; for await (const c of req) { s += c; if (s.length > 200_000) throw new Error("too large"); }
  try { return JSON.parse(s || "{}"); } catch { return {}; }
}
