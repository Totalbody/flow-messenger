// Signed tokens for opens, clicks and unsubscribes. A token names one queue row
// and carries a short HMAC, so nobody can mark someone else's email opened or
// turn our click links into an open redirect.
import crypto from "node:crypto";

function mac(s) {
  const k = process.env.MESSENGER_SEAL_KEY;
  if (!k || k.length < 32) throw new Error("MESSENGER_SEAL_KEY must be set (32+ characters)");
  return crypto.createHmac("sha256", k).update("flow-messenger:" + s).digest("base64url").slice(0, 22);
}
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export const tokenFor = (id) => `${id}.${mac("row:" + id)}`;
export function idFrom(token) {
  const [id, m] = String(token || "").split(".");
  return /^\d{1,15}$/.test(id || "") && m && same(m, mac("row:" + id)) ? id : null;
}

export function clickUrl(appUrl, token, url) {
  return `${appUrl}/api/t?c=${encodeURIComponent(token)}&u=${Buffer.from(url).toString("base64url")}&h=${mac("url:" + token + "|" + url)}`;
}
export function verifyClick(token, u, h) {
  const id = idFrom(token);
  if (!id) return null;
  let url;
  try { url = Buffer.from(String(u || ""), "base64url").toString("utf8"); } catch { return null; }
  if (!/^https?:\/\//i.test(url) || !same(String(h || ""), mac("url:" + token + "|" + url))) return null;
  return { id, url };
}

// The 0 to 10 buttons of a feedback question: each names its row and its number.
export const scoreUrl = (appUrl, token, n) => `${appUrl}/api/feedback?t=${encodeURIComponent(token)}&s=${n}&h=${mac("score:" + token + "|" + n)}`;
export function verifyScore(token, s, h) {
  const id = idFrom(token), n = Number(s);
  if (!id || !/^(10|[0-9])$/.test(String(s)) || !same(String(h || ""), mac("score:" + token + "|" + n))) return null;
  return { id, score: n };
}

export const openUrl = (appUrl, token) => `${appUrl}/api/t?o=${encodeURIComponent(token)}`;
export const unsubscribeUrl = (appUrl, token) => `${appUrl}/api/unsubscribe?t=${encodeURIComponent(token)}`;

// Where this deployment answers. Without one, emails still go, just untracked.
export function appUrl(req) {
  const env = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  if (env) return env.replace(/\/+$/, "");
  if (req?.headers?.host) {
    const proto = String(req.headers["x-forwarded-proto"] || (/^(localhost|127\.)/.test(req.headers.host) ? "http" : "https")).split(",")[0];
    return `${proto}://${req.headers.host}`;
  }
  return "";
}
