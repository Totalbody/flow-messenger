import { bearer, readBody } from "../src/auth.js";
import { client } from "../src/cliniko.js";
import { db, ensureSchema } from "../src/db.js";
import { ownerAuthEnabled, verifiedOwner } from "../src/owner-auth.js";
import { normaliseSettings } from "../src/settings.js";
import { seal } from "../src/seal.js";

function setupInfo(clinic) {
  return { id: clinic.id, name: clinic.name, trialEndsAt: clinic.trial_ends_at };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!ownerAuthEnabled()) return res.status(404).json({ error: "Clinic signup is unavailable." });
  const owner = await verifiedOwner(bearer(req));
  if (!owner) return res.status(401).json({ error: "Verify your email and authenticator to continue." });
  if (req.method !== "POST") return res.status(405).end();

  try {
    await ensureSchema();
    const existing = await db().query("SELECT id, name, trial_ends_at FROM clinics WHERE owner_id=$1", [owner.id]);
    if (existing.rows.length) return res.json({ clinic: setupInfo(existing.rows[0]) });
    const body = await readBody(req, 12000);
    const key = typeof body.key === "string" ? body.key.trim() : "";
    const replyTo = typeof body.replyTo === "string" ? body.replyTo.trim() : "";
    if (key.length < 12 || key.length > 250) return res.status(400).json({ error: "Enter your Cliniko API key." });
    if (replyTo.length > 250 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(replyTo)) {
      return res.status(400).json({ error: "Enter a valid reply email address." });
    }

    let cliniko, businesses, practitioners;
    try {
      cliniko = client(key);
      [businesses, practitioners] = await Promise.all([
        cliniko.all("/businesses?per_page=100", "businesses"),
        cliniko.all("/practitioners?per_page=100", "practitioners"),
      ]);
    } catch {
      return res.status(400).json({ error: "The key could not read locations and practitioners in Cliniko." });
    }
    const locations = businesses.filter((b) => b.active !== false && !b.archived_at);
    const businessIds = [...new Set(businesses.map((b) => String(b.id)).filter((id) => /^\d+$/.test(id)))].sort();
    if (!locations.length || !businessIds.length) return res.status(400).json({ error: "No active clinic locations were found." });

    const connection = await db().connect();
    try {
      await connection.query("BEGIN");
      const name = String(locations[0].business_name || locations[0].display_name || "New clinic").slice(0, 120);
      const settings = normaliseSettings({ mode: "test", testEmail: owner.email, sender: { replyTo } });
      const { rows: [clinic] } = await connection.query(
        `INSERT INTO clinics (name, timezone, shard, cliniko_key, settings, owner_id, trial_ends_at)
         VALUES ($1, 'Pacific/Auckland', $2, 'pending', $3, $4, now() + interval '14 days')
         RETURNING id, name, trial_ends_at`, [name, cliniko.shard, settings, owner.id]);
      await connection.query(
        `INSERT INTO clinic_trial_business (shard, business_id, clinic_id)
         SELECT $1, business_id, $3 FROM unnest($2::text[]) AS business_id`,
        [cliniko.shard, businessIds, clinic.id]);
      await connection.query("UPDATE clinics SET cliniko_key=$2 WHERE id=$1", [clinic.id, seal(key, `clinic:${clinic.id}`)]);
      await connection.query("COMMIT");
      return res.status(201).json({
        clinic: setupInfo(clinic),
        locations: locations.map((b) => ({ id: String(b.id), name: b.business_name || b.display_name })),
        practitioners: practitioners.filter((p) => p.active !== false && !p.archived_at)
          .map((p) => ({ id: String(p.id), name: [p.first_name, p.last_name].filter(Boolean).join(" ") })),
      });
    } catch (error) {
      await connection.query("ROLLBACK");
      if (error.code === "23505") {
        const { rows: [clinic] } = await connection.query(
          "SELECT id, name, trial_ends_at FROM clinics WHERE owner_id=$1", [owner.id]);
        if (clinic) return res.json({ clinic: setupInfo(clinic) });
        return res.status(409).json({ error: "A Flow Messenger trial already exists for this Cliniko account." });
      }
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error("onboarding failed", error.code || error.name);
    return res.status(500).json({ error: "We couldn’t set up the clinic. Try again." });
  }
}
