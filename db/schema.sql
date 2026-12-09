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

-- Messenger's own copy of the clinic's patients, for newsletters (src/patient-sync.js). Only
-- what a newsletter group needs: names, the email and whether they said yes to marketing
-- emails in Cliniko, date of birth, gender, the suburb/city/postcode words (never the street),
-- concession type and ticked custom-field choices. Copied only once a clinic switches it on;
-- "Stop and delete the copy" empties it, and it goes with the clinic.
CREATE TABLE IF NOT EXISTS patients (
  clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE, id text NOT NULL,
  first_name text, preferred_name text, last_name text, email text,
  marketing boolean NOT NULL DEFAULT false, archived boolean NOT NULL DEFAULT false,
  dob date, gender text, area text, concession_id text, ticks text[],
  created_at timestamptz, updated_at timestamptz, synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (clinic_id, id)
);
CREATE INDEX IF NOT EXISTS patients_email ON patients (clinic_id, email) WHERE email IS NOT NULL;
-- Their individual appointments over the last two years (and ones booked ahead): when, with whom,
-- where and what type. Cancelled, missed and deleted visits are left out.
CREATE TABLE IF NOT EXISTS visits (
  clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE, id text NOT NULL,
  patient_id text NOT NULL, starts_at timestamptz NOT NULL, practitioner_id text, business_id text, type_id text,
  synced_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (clinic_id, id)
);
CREATE INDEX IF NOT EXISTS visits_patient ON visits (clinic_id, patient_id, starts_at);
-- Where the copy has got to (a row = the clinic switched it on).
CREATE TABLE IF NOT EXISTS patient_sync (
  clinic_id bigint PRIMARY KEY REFERENCES clinics(id) ON DELETE CASCADE,
  state jsonb NOT NULL DEFAULT '{}', lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
-- A newsletter that was sent (src/newsletter.js): the draft as it was when Send was pressed, its
-- group and how many it went to. Its emails are queue rows carrying newsletter_id.
CREATE TABLE IF NOT EXISTS newsletters (
  id bigserial PRIMARY KEY, clinic_id bigint NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  draft_id text NOT NULL, name text, subject text, rule jsonb NOT NULL, audience jsonb NOT NULL DEFAULT '{}',
  summary text, total int NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'sending', reason text,
  created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS newsletters_clinic ON newsletters (clinic_id, created_at);
-- The address it really went from, and why when that wasn't the newsletter address (src/send.js).
ALTER TABLE newsletters ADD COLUMN IF NOT EXISTS from_email text, ADD COLUMN IF NOT EXISTS from_note text;
ALTER TABLE queue ADD COLUMN IF NOT EXISTS newsletter_id bigint REFERENCES newsletters(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS queue_due_msg ON queue (send_at) WHERE status = 'pending' AND newsletter_id IS NULL;
CREATE INDEX IF NOT EXISTS queue_news ON queue (newsletter_id, id) WHERE status = 'pending' AND newsletter_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS queue_news_all ON queue (newsletter_id) WHERE newsletter_id IS NOT NULL;
