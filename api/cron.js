import { runAll } from "../src/engine.js";
import { bearer, secretMatches } from "../src/auth.js";

export default async function handler(req, res) {
  if (!secretMatches(bearer(req), process.env.CRON_SECRET)) return res.status(401).json({ ok: false });
  try {
    const out = await runAll();
    console.log("messenger:", JSON.stringify(out));
    res.status(200).json({ ok: true, ...out });
  } catch (e) {
    console.error("messenger failed:", e.message);
    res.status(500).json({ ok: false, error: e.message });
  }
}
