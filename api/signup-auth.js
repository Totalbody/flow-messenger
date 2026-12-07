import { bearer, readBody } from "../src/auth.js";
import { authRequest, ownerAuthEnabled, verifiedOwner } from "../src/owner-auth.js";

const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

async function go(path, token, body) {
  const response = await authRequest(path, { token, body });
  if (!response.ok) {
    const error = new Error("The verification request was declined. Check the code or try again shortly.");
    error.status = response.status === 429 ? 429 : 400;
    throw error;
  }
  return response.json();
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!ownerAuthEnabled()) return res.status(404).json({ error: "Self-service signup is unavailable." });
  if (req.method === "GET") return res.json({ enabled: true });
  if (req.method !== "POST") return res.status(405).end();
  try {
    const { action, email, code, factorId } = await readBody(req, 5000);
    if (action === "send" || action === "verify") {
      if (typeof email !== "string" || email.length > 200 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
        return res.status(400).json({ error: "Enter a work email address." });
      }
      if (action === "send") {
        await go("/otp", undefined, { email, create_user: true });
        return res.json({ ok: true });
      }
      if (typeof code !== "string" || !/^\d{6,10}$/.test(code)) return res.status(400).json({ error: "Enter the code from your email." });
      const result = await go("/verify", undefined, { email, token: code, type: "email" });
      if (!result.access_token) return res.status(400).json({ error: "Email verification is incomplete." });
      return res.json({ token: result.access_token });
    }
    const token = bearer(req);
    if (!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token)) return res.status(401).json({ error: "Verify your work email first." });
    if (action === "factor") {
      const user = await go("/user", token);
      if (!user.email_confirmed_at) return res.status(401).json({ error: "Verify your work email first." });
      const factor = (user.factors || []).find((entry) => entry.factor_type === "totp" && entry.status === "verified");
      if (factor) return res.json({ factorId: factor.id });
      const enrolled = await go("/factors", token, { factor_type: "totp", friendly_name: "Flow Messenger", issuer: "Flow Messenger" });
      return res.json({ factorId: enrolled.id, uri: enrolled.totp?.uri, qr: enrolled.totp?.qr_code, secret: enrolled.totp?.secret });
    }
    if (action === "mfa") {
      if (typeof factorId !== "string" || !UUID.test(factorId) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: "Enter the six-digit code from your authenticator." });
      }
      const factor = "/factors/" + factorId;
      const challenge = await go(factor + "/challenge", token, {});
      const result = await go(factor + "/verify", token, { challenge_id: challenge.id, code });
      if (!result.access_token || !(await verifiedOwner(result.access_token))) {
        return res.status(401).json({ error: "Authenticator verification is incomplete." });
      }
      return res.json({ token: result.access_token });
    }
    return res.status(400).json({ error: "Unknown signup action." });
  } catch (error) {
    return res.status(error.status || 502).json({ error: error.status ? error.message : "Couldn’t reach the sign-in service." });
  }
}
