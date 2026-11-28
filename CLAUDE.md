# Flow Messenger — notes for Claude

- Separate product from Recoup and Flow Forms (owner, 22 Nov 2026: "build flow messenger separately
  first"). Plain Vercel functions (`api/`), ESM, `pg` to Neon, one static admin page (`index.html`).
- Engine: one cron every 5 min (`src/engine.js`): Cliniko changes → `src/triggers.js` (pure) → `queue`
  → Resend. Queue unique key (clinic, kind, ref) is the no-duplicates guarantee; ref includes the
  start time for confirmation/reminder so a moved visit is re-sent and its old pending rows skipped.
- Cliniko hides cancelled appointments from the plain list: they are read with `q[]=cancelled_at:>`.
  Ids can exceed JS numbers — `src/cliniko.js` keeps long ids as strings.
- Clinic-local time via Intl (`src/time.js`); never use server time for "tomorrow".
- Each clinic's Cliniko key is sealed with `MESSENGER_SEAL_KEY`, bound to `clinic:<id>`.
- New clinics are in test mode (all mail to `settings.testEmail`). Live must be chosen on purpose.
- Admin is a single `ADMIN_SECRET` for the prototype; clinic logins come later.
- Ported ideas from tbp-cliniko-proxy (TBP's own crons). Nothing TBP-specific belongs here; per-clinic
  things are settings.
- Messages are rules (owner, 28 Nov: "people can fully customise it"): `src/messages.js` normalises
  them (triggers booked/before/after/cancelled/dna/lapsed; who = new/returning, appointment types
  only/except, practitioners, locations; content = blocks). Built-ins keep their ids (welcome,
  confirmation, reminder, after, cancelled, dna, lapsed); a clinic's own are `m_xxxx`. Saved lists
  keep their order, missing built-ins come back, junk is dropped. Welcome replaces the confirmation
  for a first visit. Everything is checked against Cliniko again just before it sends.
- Branding (`settings.brand`): logo (uploaded to `assets`, served by `api/img.js`), colours (hex
  only), header style, heading/text fonts from `src/fonts.js` (web fonts with safe fallbacks),
  button/corner shape, contact details and booking/review links. Pictures are uploads too; a video
  block is a picture + button (email can't play video), YouTube links show their own thumbnail.
- Booking links (owner, 28 Nov: "a booking link for therapist x rather than the clinic's"): {booking_url}
  is resolved at SEND time by `bookingUrlFor` (src/settings.js): `settings.practitioners[id].bookingUrl`,
  else `settings.locations[id].bookingUrl`, else `brand.bookingUrl`, else the website. The queue row
  keeps `practitionerId`/`businessId` of the visit (for lapsed, the last visit), not the link, so a
  link changed in Settings reaches emails already waiting. `{clinic_booking_url}` is always the clinic's.
  Set on Settings → Locations and Booking links (http(s) only; anything else is dropped).
- Tracking (`src/track.js`): HMAC tokens from MESSENGER_SEAL_KEY name one queue row; open pixel and
  signed click redirect in `api/t.js` (a tampered target is refused, never an open redirect);
  one-click List-Unsubscribe in `api/unsubscribe.js`; Resend webhook (`api/resend.js`, Svix signature,
  RESEND_WEBHOOK_SECRET) records delivered/bounced/complained. Test-mode emails never suppress a
  patient, and the dashboard leaves them out of bounces/unsubscribes.
- Public links use APP_URL, else VERCEL_PROJECT_PRODUCTION_URL. The project has Vercel standard
  protection (all_except_custom_domains): per-deployment URLs need a Vercel login, the production
  address does not. Never build patient-facing links from VERCEL_URL.
- Admin app is `index.html` + `app.css` + `app.js` (hash routes: overview, messages, an editor per
  message, branding, activity, settings, add). CSP allows no inline script: everything is wired by
  `data-act` delegation. LESSON: a top-level `const top` (or window/document/location/name...) in a
  classic script clashes with window's own and kills the whole script; node --check can't see it,
  only a real browser run can. Buttons are inline-flex centred by default, so a grid of empty spans
  inside one (colour swatches) needs place-items/place-content stretch or it shrinks to nothing.
- Next: receipt (PDF), own-domain sending via Resend's domains API, clinic logins, billing.
- Tests: `npm test` (pure). End-to-end checks (scratch only, never committed) run the real handlers
  over local Postgres with a stubbed Cliniko and Resend, plus a Playwright walk of every admin page
  at desktop and phone width.
