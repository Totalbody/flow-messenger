-- Flow Messenger schema. The app also creates these itself (src/db.js ensureSchema),
-- so this file is the readable copy.

CREATE TABLE IF NOT EXISTS clinics (
  id            bigserial PRIMARY KEY,
  name          text NOT NULL,
  timezone      text NOT NULL DEFAULT 'Pacific/Auckland',
  shard         text NOT NULL,              -- Cliniko shard from the key suffix (au1, au2, uk1 …)
  cliniko_key   text NOT NULL,              -- sealed (src/seal.js), never stored plain
  settings      jsonb NOT NULL DEFAULT '{}', -- brand, message rules, sending mode (src/settings.js)
  active        boolean NOT NULL DEFAULT true,
  checked_at    timestamptz,                -- last time the engine asked Cliniko what changed
  daily_on      text,                       -- clinic-local day of the last once-a-day pass (reminders, thank-yous, haven't-been-back)
  flow_clinic_id text,                      -- the Flow Forms clinic this one belongs to (unique when set): see src/flow-link.js
  birthday_scan jsonb,                      -- how far today's birthday look-up has got: { day, done } (birth years asked so far)
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- One row per message the engine has decided to send. The unique key is what
-- stops a patient ever getting the same message twice for the same thing.
CREATE TABLE IF NOT EXISTS queue (
  id           bigserial PRIMARY KEY,
  clinic_id    bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  kind         text NOT NULL,               -- the message rule's id (welcome, reminder, m_ab12cd34 …)
  trigger      text,                        -- booked | before | after | cancelled | dna | lapsed
  ref          text NOT NULL,               -- what it is about: appointment id (+ start time), or p<patient>@<day>
  appointment_id text,
  patient_id   text,
  send_at      timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'pending', -- pending | sent | skipped | failed
  reason       text,                        -- why skipped/failed
  attempts     int NOT NULL DEFAULT 0,
  to_email     text,
  subject      text,
  data         jsonb NOT NULL DEFAULT '{}', -- the patient and visit details, captured when matched
  provider_id  text,                        -- Resend's email id
  test         boolean NOT NULL DEFAULT false, -- sent to the clinic's test address, not the patient
  opened_at    timestamptz, opens int NOT NULL DEFAULT 0,
  clicked_at   timestamptz, clicks int NOT NULL DEFAULT 0,
  delivered_at timestamptz, bounced_at timestamptz, complained_at timestamptz, unsubscribed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz,
  UNIQUE (clinic_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS queue_due ON queue (send_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS queue_appt ON queue (clinic_id, appointment_id);
CREATE INDEX IF NOT EXISTS queue_clinic_time ON queue (clinic_id, coalesce(sent_at, send_at));
CREATE INDEX IF NOT EXISTS queue_provider ON queue (provider_id) WHERE provider_id IS NOT NULL;

-- Opens, clicks, deliveries, bounces and unsubscribes, one row each.
CREATE TABLE IF NOT EXISTS events (
  id        bigserial PRIMARY KEY,
  queue_id  bigint REFERENCES queue(id) ON DELETE CASCADE,
  clinic_id bigint,
  type      text NOT NULL,                  -- open | click | delivered | bounced | complained | unsubscribed
  url       text,                           -- for a click
  ext_id    text UNIQUE,                    -- Resend's webhook id, so a retried webhook counts once
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_queue ON events (queue_id);

-- Logos and pictures a clinic uploads. Served by /api/img?i=<id>.<hash>.
CREATE TABLE IF NOT EXISTS assets (
  id bigserial PRIMARY KEY, clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  hash text NOT NULL, mime text NOT NULL, size int NOT NULL, bytes bytea NOT NULL, name text,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (clinic_id, hash)
);

-- People who unsubscribed (scope 'marketing' or 'all') or whose address bounced.
CREATE TABLE IF NOT EXISTS suppression (
  clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE, email text NOT NULL,
  scope text NOT NULL DEFAULT 'all', reason text, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (clinic_id, email)
);

-- A marketing group being counted (src/marketing-audience.js), one per clinic. A big clinic's
-- count takes several steps; the state between them is kept here: Cliniko patient ids and
-- scrambled addresses, nothing readable. When the count finishes (or after an hour) only
-- the tally of Cliniko lookups this minute is left.
CREATE TABLE IF NOT EXISTS audience_checks (
  clinic_id bigint PRIMARY KEY REFERENCES clinics(id) ON DELETE CASCADE,
  id text NOT NULL, state jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
-- Patient feedback (the 0 to 10 "How did we do?" question): one answer per email,
-- with the comment they added. Test emails' answers are marked test.
CREATE TABLE IF NOT EXISTS feedback (
  queue_id bigint PRIMARY KEY REFERENCES queue(id) ON DELETE CASCADE,
  clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  score int NOT NULL CHECK (score BETWEEN 0 AND 10), comment text, test boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), alerted_at timestamptz
);
CREATE INDEX IF NOT EXISTS feedback_clinic ON feedback (clinic_id, created_at);
