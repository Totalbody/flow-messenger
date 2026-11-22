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
- Next: cancellation, DNA, receipt (PDF), template editing, own-domain setup via Resend's domains API,
  recall + unsubscribe, billing.
- Tests: `npm test` (pure). End-to-end check used a stubbed Cliniko/Resend over local Postgres.
