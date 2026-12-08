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

// Keep in step with db/schema.sql. Every statement is safe to run again, so
// an older database picks up new columns on the next request.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS clinics (
  id bigserial PRIMARY KEY, name text NOT NULL, timezone text NOT NULL DEFAULT 'Pacific/Auckland',
  shard text NOT NULL, cliniko_key text NOT NULL, settings jsonb NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true, checked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS daily_on text;
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS flow_clinic_id text;
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS birthday_scan jsonb;
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS sending_since timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS clinics_flow_clinic ON clinics (flow_clinic_id) WHERE flow_clinic_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS queue (
  id bigserial PRIMARY KEY, clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  kind text NOT NULL, ref text NOT NULL, appointment_id text, send_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending', reason text, attempts int NOT NULL DEFAULT 0,
  to_email text, subject text, data jsonb NOT NULL DEFAULT '{}', provider_id text,
  created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz, UNIQUE (clinic_id, kind, ref));
ALTER TABLE queue ADD COLUMN IF NOT EXISTS trigger text;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS patient_id text;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS test boolean NOT NULL DEFAULT false;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS opened_at timestamptz;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS opens int NOT NULL DEFAULT 0;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS clicked_at timestamptz;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS clicks int NOT NULL DEFAULT 0;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS bounced_at timestamptz;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS complained_at timestamptz;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz;
UPDATE queue SET trigger = CASE kind WHEN 'reminder' THEN 'before' ELSE 'booked' END WHERE trigger IS NULL;
CREATE INDEX IF NOT EXISTS queue_due ON queue (send_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS queue_appt ON queue (clinic_id, appointment_id);
CREATE INDEX IF NOT EXISTS queue_clinic_time ON queue (clinic_id, coalesce(sent_at, send_at));
CREATE INDEX IF NOT EXISTS queue_provider ON queue (provider_id) WHERE provider_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS events (
  id bigserial PRIMARY KEY, queue_id bigint REFERENCES queue(id) ON DELETE CASCADE, clinic_id bigint,
  type text NOT NULL, url text, ext_id text UNIQUE, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS events_queue ON events (queue_id);
CREATE TABLE IF NOT EXISTS assets (
  id bigserial PRIMARY KEY, clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  hash text NOT NULL, mime text NOT NULL, size int NOT NULL, bytes bytea NOT NULL, name text,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (clinic_id, hash));
CREATE TABLE IF NOT EXISTS suppression (
  clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE, email text NOT NULL,
  scope text NOT NULL DEFAULT 'all', reason text, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (clinic_id, email));
CREATE TABLE IF NOT EXISTS audience_checks (
  clinic_id bigint PRIMARY KEY REFERENCES clinics(id) ON DELETE CASCADE,
  id text NOT NULL, state jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS feedback (
  queue_id bigint PRIMARY KEY REFERENCES queue(id) ON DELETE CASCADE,
  clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  score int NOT NULL CHECK (score BETWEEN 0 AND 10), comment text, test boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), alerted_at timestamptz);
CREATE INDEX IF NOT EXISTS feedback_clinic ON feedback (clinic_id, created_at);`;
