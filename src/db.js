import pg from "pg";

let pool;
export function db() {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL not set");
    pool = new pg.Pool({
      connectionString: url.replace(/([?&])sslmode=(require|prefer|verify-ca)(&|$)/, "$1").replace(/[?&]$/, ""),
      ssl: process.env.DATABASE_SSL === "disable" ? false : {},
      max: 4, idleTimeoutMillis: 30000,
    });
    pool.on("error", () => {});
  }
  return pool;
}

let ensured;
export function ensureSchema() {
  ensured ??= db().query(SCHEMA).catch((e) => { ensured = null; throw e; });
  return ensured;
}

// Keep in step with db/schema.sql.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS clinics (
  id bigserial PRIMARY KEY, name text NOT NULL, timezone text NOT NULL DEFAULT 'Pacific/Auckland',
  shard text NOT NULL, cliniko_key text NOT NULL, settings jsonb NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true, checked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS queue (
  id bigserial PRIMARY KEY, clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  kind text NOT NULL, ref text NOT NULL, appointment_id text, send_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending', reason text, attempts int NOT NULL DEFAULT 0,
  to_email text, subject text, data jsonb NOT NULL DEFAULT '{}', provider_id text,
  created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz, UNIQUE (clinic_id, kind, ref));
CREATE INDEX IF NOT EXISTS queue_due ON queue (send_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS queue_appt ON queue (clinic_id, appointment_id);`;
