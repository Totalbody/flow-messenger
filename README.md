# Flow Messenger

Automatic patient emails for Cliniko clinics: welcome, confirmation and reminder so far.

## How it works
- `api/cron.js` runs every 5 minutes (Vercel cron). For each clinic it asks Cliniko which
  appointments changed since the last check, plus everything booked tomorrow.
- `src/triggers.js` decides what each appointment needs and when (pure, tested).
- Matches go into the `queue` table with a send time. Its unique key (clinic, message, appointment
  + start time) means nobody gets the same email twice. Cancelled or moved visits drop their
  pending messages.
- Due rows are rendered by `src/templates.js` (one shared layout) and sent through Resend.
- New clinics start in **test mode**: every email goes to the clinic's test address, with the
  patient's address in the subject. Switch to Live on the admin page.

## Set up on Vercel
1. New Vercel project from this repo (no framework, region syd1).
2. Add a Neon Postgres database (sets `DATABASE_URL`). Tables are created on first run.
3. Environment variables:
   - `CRON_SECRET` — any long random string (Vercel's cron sends it automatically)
   - `ADMIN_SECRET` — the password for the admin page
   - `MESSENGER_SEAL_KEY` — 32+ random characters; encrypts Cliniko keys. Never change it later.
   - `RESEND_API_KEY` and `FROM_EMAIL` (e.g. `hello@yourdomain`, a domain verified in Resend)
   - optional `MESSENGER_DRY_RUN=1` to record sends without emailing anyone
4. Open the site, sign in with `ADMIN_SECRET`, add a clinic with its Cliniko key and a test address.

## Tests
`npm test`
