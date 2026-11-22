// Owner admin for the prototype: add a clinic, change its settings, preview
// its emails, look at its queue. Gated by ADMIN_SECRET until clinics get logins.
import { db, ensureSchema } from "../src/db.js";
import { seal } from "../src/seal.js";
import { client } from "../src/cliniko.js";
import { settingsOf } from "../src/settings.js";
import { renderEmail, MESSAGES } from "../src/templates.js";
import { checkClinic, sendDue } from "../src/engine.js";
import { bearer, secretMatches, readBody } from "../src/auth.js";

const SAMPLE = { firstName: "Sam", when: "Tuesday 1 December at 9:30am", practitioner: "Riley Morgan", location: "12 Example Rd, Ponsonby", parking: "Free on-street parking outside" };
const pub = (c) => ({ id: c.id, name: c.name, timezone: c.timezone, shard: c.shard, active: c.active, checkedAt: c.checked_at, settings: settingsOf(c) });

export default async function handler(req, res) {
  if (!secretMatches(bearer(req), process.env.ADMIN_SECRET)) return res.status(401).json({ error: "Wrong admin password." });
  try {
    await ensureSchema();
    const action = req.query.action || "";
    if (req.method === "GET") {
      if (action === "queue") {
        const { rows } = await db().query("SELECT id, kind, status, reason, to_email, subject, send_at, sent_at, data->>'firstName' AS first_name, data->>'when' AS \"when\" FROM queue WHERE clinic_id=$1 ORDER BY send_at DESC LIMIT 100", [req.query.id]);
        return res.json({ rows });
      }
      const { rows } = await db().query("SELECT * FROM clinics ORDER BY id");
      return res.json({ clinics: rows.map(pub), kinds: Object.keys(MESSAGES) });
    }
    if (req.method !== "POST") return res.status(405).end();
    const b = await readBody(req);

    if (action === "create") {
      const key = String(b.key || "").trim();
      const api = client(key); // throws a plain sentence for a wrong-shaped key
      let biz;
      try { biz = await api.get("/businesses?per_page=1"); } catch { return res.status(400).json({ error: "Cliniko didn't accept that key." }); }
      const name = String(b.name || biz.businesses?.[0]?.business_name || "New clinic").slice(0, 120);
      const tz = String(b.timezone || "Pacific/Auckland");
      try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { return res.status(400).json({ error: "Unknown timezone." }); }
      const c = await db().connect();
      try {
        await c.query("BEGIN");
        const { rows } = await c.query("INSERT INTO clinics (name, timezone, shard, cliniko_key, settings) VALUES ($1,$2,$3,'pending',$4) RETURNING *", [name, tz, api.shard, { testEmail: b.testEmail || null }]);
        await c.query("UPDATE clinics SET cliniko_key=$2 WHERE id=$1", [rows[0].id, seal(key, `clinic:${rows[0].id}`)]);
        await c.query("COMMIT");
        return res.json({ clinic: pub(rows[0]) });
      } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
    }

    const { rows: [clinic] } = await db().query("SELECT * FROM clinics WHERE id=$1", [b.id]);
    if (!clinic) return res.status(404).json({ error: "No such clinic." });

    if (action === "settings") {
      const merged = { ...clinic.settings, ...(b.settings || {}) };
      if (merged.mode !== "live") merged.mode = "test";
      await db().query("UPDATE clinics SET settings=$2, active=coalesce($3, active) WHERE id=$1", [clinic.id, merged, typeof b.active === "boolean" ? b.active : null]);
      return res.json({ ok: true });
    }
    if (action === "preview") {
      const s = settingsOf({ settings: { ...clinic.settings, ...(b.settings || {}) } });
      const kind = MESSAGES[b.kind] ? b.kind : "welcome";
      return res.json(renderEmail(kind, { ...SAMPLE, clinic: s.brand.displayName || clinic.name }, s.brand));
    }
    if (action === "run") {
      const check = await checkClinic(clinic);
      const sent = await sendDue({ budgetMs: 20_000 });
      return res.json({ check, sent });
    }
    return res.status(400).json({ error: "Unknown action." });
  } catch (e) {
    console.error("clinics:", e.message);
    return res.status(500).json({ error: e.message });
  }
}
