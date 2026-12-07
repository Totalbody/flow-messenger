# Flow Messenger

Automatic patient emails for Cliniko clinics. Each clinic sets up its own messages — welcome,
confirmation, reminder, thank you, cancellation, missed appointment, "haven't seen you in a while",
plus any of its own — with its own logo, colours, fonts, pictures and video links, and sees what was
sent, opened and clicked.

## How it works
- `api/cron.js` runs every 5 minutes (Vercel cron). For each clinic it asks Cliniko which
  appointments changed since the last check (cancelled ones are read separately — Cliniko hides
  them from the plain list), plus the days the clinic's messages look ahead to.
- Messages are rules (`src/messages.js`): a trigger (booked, before, after, cancelled, missed,
  not seen for N weeks), a timing, who gets it (new/returning patients, appointment types,
  practitioners, locations) and a list of content blocks (heading, text, button, picture, video,
  appointment details, line, space).
- A message can also leave out appointment types by a word in their name ("telehealth"), and a
  cancellation follow-up can be limited to Cliniko's cancellation reasons (feeling better,
  condition worse, sick, away, work, other) and sent a set number of days later at a set hour.
- Each location can carry its own parking and "getting in" notes, phone, review link and booking
  link. A Cliniko booking page link is filled in with the visit's location, practitioner and type.
- Receipts: when an invoice is paid in full in Cliniko, the patient can be emailed a receipt — each
  item, the tax, the total and the location's tax number — with a PDF copy attached, in the
  clinic's colours with its logo. Invoices billed to someone else (an insurer, an employer) or to
  names the clinic lists ("ACC") are left out. It's off until a clinic switches it on.
- Import / export: Messages → Export saves a clinic's messages, branding and location details as a
  file; Import loads one (it shows what's inside first, and keeps the clinic's logo and test/live
  mode).
- `src/triggers.js` (pure, tested) decides what each appointment needs and when. Matches go into
  the `queue` table; its unique key (clinic, message, appointment + start time) means nobody gets
  the same email twice. Each row is checked against Cliniko again just before it sends, so a
  cancelled, moved or rebooked visit doesn't get a stale email.
- `src/templates.js` renders the blocks in the clinic's branding; Resend sends them.
- Booking links: a "Book again" button (`{booking_url}`) goes to the booking page of the
  practitioner the patient saw, else their location's, else the clinic's — set in Settings and
  looked up when the email sends. `{clinic_booking_url}` is always the clinic's.
- Tracking: a small picture counts opens (an estimate — mail apps differ), links go through a
  signed redirect (`api/t.js`) that counts clicks and can't be used as an open redirect, and every
  email carries a one-click unsubscribe (`api/unsubscribe.js`). Bounces and complaints come from
  Resend's webhook (`api/resend.js`).
- New clinics start in **test mode**: every email goes to the clinic's test address with
  "[Test]" in the subject, and an unsubscribe from a test email stops nobody. Live is chosen on
  purpose in Settings.
- Nothing sends between the clinic's quiet hours (default 9pm–8am, clinic time).

## Set up on Vercel
1. New Vercel project from this repo (no framework, region syd1).
2. Add a Neon Postgres database (sets `DATABASE_URL`). Tables are created on first run.
3. Environment variables:
   - `CRON_SECRET` — any long random string (Vercel's cron sends it automatically)
   - `ADMIN_SECRET` — the password for the admin page
   - `MESSENGER_SEAL_KEY` — 32+ random characters; encrypts Cliniko keys and signs tracking
     links. Never change it later.
   - `RESEND_API_KEY` and `FROM_EMAIL` (e.g. `messages@yourdomain`, a domain verified in Resend).
     Each email goes out as "<Clinic name> <FROM_EMAIL>".
   - optional `MESSENGER_DRY_RUN=1` to record sends without emailing anyone
   - optional `APP_URL` — the public address for tracking, pictures and unsubscribe links.
     Unset, the project's production address is used (`VERCEL_PROJECT_PRODUCTION_URL`), which
     Vercel's standard protection leaves public. Never point it at a per-deployment URL: those
     sit behind Vercel's login, so patients' links would break.
   - optional `RESEND_WEBHOOK_SECRET` — from a Resend webhook pointed at `/api/resend`
     (events: delivered, bounced, complained). Without it bounces aren't recorded.
4. Open the site, sign in with `ADMIN_SECRET`, add a clinic with its Cliniko key and a test address.

## Tests
`npm test`

### Guided clinic pilot access

The platform administrator creates the clinic in Test mode, selects it, and generates an access code under Settings → Pilot access. Give it privately to the clinic’s designated contact. Enter the code in the regular sign-in form. The clinic can manage its own message setup and view its own activity. Platform-wide actions, including the manual queue run, remain administrator-only.

A code expires after 30 days. Generate a replacement or revoke access from the same Settings card. The app displays the code on issuance and stores only its digest. This pilot uses one credential per clinic. Named staff accounts, self-service signup and billing require separate work.
