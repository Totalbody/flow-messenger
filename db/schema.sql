-- Flow Messenger schema. The app also creates these itself (src/db.js ensureSchema),
-- so this file is the readable copy.

CREATE TABLE IF NOT EXISTS clinics (
  id            bigserial PRIMARY KEY,
  name          text NOT NULL,
  timezone      text NOT NULL DEFAULT 'Pacific/Auckland',
  shard         text NOT NULL,              -- Cliniko shard from the key suffix (au1, au2, uk1 …)
  cliniko_key   text NOT NULL,              -- sealed (src/seal.js), never stored plain
  settings      jsonb NOT NULL DEFAULT '{}', -- brand, which messages are on, timings
  active        boolean NOT NULL DEFAULT true,
  checked_at    timestamptz,                -- last time the engine asked Cliniko what changed
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- One row per message the engine has decided to send. The unique key is what
-- stops a patient ever getting the same message twice for the same thing.
CREATE TABLE IF NOT EXISTS queue (
  id           bigserial PRIMARY KEY,
  clinic_id    bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  kind         text NOT NULL,               -- welcome | confirmation | reminder | …
  ref          text NOT NULL,               -- what it is about, e.g. appointment id (+ start time)
  appointment_id text,
  send_at      timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'pending', -- pending | sent | skipped | failed
  reason       text,                        -- why skipped/failed
  attempts     int NOT NULL DEFAULT 0,
  to_email     text,
  subject      text,
  data         jsonb NOT NULL DEFAULT '{}', -- what the template needs, captured when matched
  provider_id  text,                        -- Resend's email id
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz,
  UNIQUE (clinic_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS queue_due ON queue (send_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS queue_appt ON queue (clinic_id, appointment_id);
