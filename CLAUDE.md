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
- What the proxy's emails needed (owner, 28 Nov: "create all the same emails in flow messenger rather
  than me entering in everything"), all generic, all per message:
  - `who.skipWords`: leave out appointment types whose NAME contains a word ("telehealth"); an
    unknown type name never blocks.
  - `who.reasons` (cancelled only): Cliniko's cancellation reason codes (`REASONS` in
    src/messages.js: 10 feeling better, 20 condition worse, 30 sick, 31 COVID-19, 40 away, 60 work,
    50 other, "none" = no reason given). One follow-up per reason is how the proxy's cohorts map.
  - Cancelled timing can be `{mode:"day", days, hour}` ("3 days later at 10am") as well as
    `{delayMins}`. The queue row keeps `dueAt`, and a row more than 3 days past it is skipped rather
    than sent late.
  - Per location (`settings.locations[id]`): parking, access ("Getting in"), phone, reviewUrl,
    bookingUrl — `locationFor` fills {phone}/{review_url} and the details block from the visit's
    location, falling back to the clinic's. The details block can show the appointment type
    (`{t:"details", type:true}`) and links the address to Google Maps.
  - A Cliniko booking page (https `*.cliniko.com` .../bookings) gets business_id / practitioner_id /
    appointment_type_id added for the visit, unless the link already names them (`prefillCliniko`).
- Import / export (Messages page): a JSON file `{app:"flow-messenger", version:1, clinic, messages,
  brand, locations, practitioners}`. Import shows what's in the file first, then REPLACES the
  messages (confirmed), merges the branding but keeps the current logo, merges locations and
  practitioner links per id, and never touches test/live mode or the test address. Everything goes
  through the same settings save, so normaliseSettings is the only gate. A clinic's own setup (e.g.
  TBP's, built from tbp-cliniko-proxy's wording) is a FILE the clinic imports, never code in this repo.
  Not carried over from the proxy (needs features FM doesn't have): school holidays, invoice reminders/statements, calendar invites, manage-booking links,
  per-patient pre-filled intake links, AI-written cohort bodies.
- Receipts (owner, 3 Dec: "add in receipts as well - triggers when someone pays in cliniko"): trigger
  `paid`, built-in `receipt` (OFF by default — many clinics already email receipts from Cliniko).
  Each run reads `/invoices` with `status:=20` (Paid), `updated_at:>` the window and `issue_date:>=`
  30 days back; an invoice counts only if `closed_at` (when it became paid) is inside the window
  (minus 48h grace once a clinic has been checked; a first check takes no backlog — a patient merge
  restamps updated_at on old invoices, not closed_at). Ref `i<invoice id>`: one receipt per invoice.
  `who.billedTo` "patient" leaves out an invoice whose free-text invoice_to doesn't name the patient
  (blank = theirs); `who.skipPayers` are whole-word names ("ACC", "Southern Cross"). No new/returning,
  never marketing. Lines from `/invoices/:id/invoice_items`: total_including_tax per line, tax from
  tax_rate, Cliniko's own tax_amount when its total matches. Re-read just before sending: deleted,
  archived or no longer paid → skipped; lines and total refreshed. A part-payment sends nothing until
  the invoice is fully paid. Payment method isn't shown (the payments API isn't used).
  `src/receipt.js` is pure (sums, billed-to); the `receipt` block and {invoice_number}/{amount}/
  {paid_date} render it. `src/receipt-pdf.js` (pdfkit) is imported only when a receipt with a PDF
  sends; Helvetica fonts are imported by name so Vercel bundles them; letters outside Latin-1 are
  written plain (ā → a). A PDF that can't be made doesn't stop the email. Tax number: the location's
  business_registration_name/value from Cliniko, else `brand.taxNumber`. Money sign from the
  business's country_code, else the shard. Editor: "Download a sample PDF".
- Tracking (`src/track.js`): HMAC tokens from MESSENGER_SEAL_KEY name one queue row; open pixel and
  signed click redirect in `api/t.js` (a tampered target is refused, never an open redirect);
  one-click List-Unsubscribe in `api/unsubscribe.js`; Resend webhook (`api/resend.js`, Svix signature,
  RESEND_WEBHOOK_SECRET) records delivered/bounced/complained. Test-mode emails never suppress a
  patient, and the dashboard leaves them out of bounces/unsubscribes.
- Public links use APP_URL, else VERCEL_PROJECT_PRODUCTION_URL. The project has Vercel standard
  protection (all_except_custom_domains): per-deployment URLs need a Vercel login, the production
  address does not. Never build patient-facing links from VERCEL_URL.
- Admin app is `admin/index.html` + `app.css` + `app.js` (hash routes: overview, messages, an editor per
  message, branding, activity, settings, add). CSP allows no inline script: everything is wired by
  `data-act` delegation. LESSON: a top-level `const top` (or window/document/location/name...) in a
  classic script clashes with window's own and kills the whole script; node --check can't see it,
  only a real browser run can. Buttons are inline-flex centred by default, so a grid of empty spans
  inside one (colour swatches) needs place-items/place-content stretch or it shrinks to nothing.
- Website pricing (owner, 7 Dec: "update the pricing on messenger website"): `product/index.html` `#pricing`
  is a table by the clinic's Cliniko practitioner count, NZD a month excluding GST, with emails
  included: 1 → $19 / 2,000; 2 to 5 → $29 / 5,000; 6 to 10 → $45 / 10,000; 11 to 15 → $59 / 15,000;
  16 to 25 → $79 / 25,000; 26 or more → $109 / 40,000 (it was a flat NZ$79 per clinic). The bands
  are Flow Forms' (`pricing.ts` there); the prices sit just under Peptalkr's (AUD, by email volume).
  Nothing here bills a clinic or counts its emails yet. The page says confirmations, reminders and
  receipts keep sending past the included emails, so when limits are built they hold back marketing
  only.
- Website off pilot (owner, 7 Dec: "take it off pilot … look like it's already working and up for
  subscription - the join clinic button hard to find - lets offer free trail 14 days"). No pilot,
  "proposed" or "New Zealand clinics" wording is left on the site. "Start free trial" is the green
  button in the header (every width), the hero, the pricing card, a closing band and the footer; all
  go to Flow's sign-up, https://app.flowforms.nz/start?app=messenger (owner, 8 Dec: "buy either forms or
  messenger or both"): one sign-in, Messenger ticked first, Forms offered beside it, a real 14-day
  trial with no card. `product/join/` now only forwards there (old links); its enquiry form is gone.
  "Open app" became "Sign in" (app.flowforms.nz/sign-in). The
  planned-signup preview video (`product/join/flow-messenger-signup-preview.*`) is no longer linked;
  the files stay. The FAQ says Flow Forms can be tried at the same time with the same sign-in.
- Marketing groups (owner, 7 Dec: "need audience target groups like gender/age groups, past 3/5/12
  months - and whatever groups we can do with the cliniko categories"). A marketing draft's Audience
  tab builds a group (`who.campaignAudience`, `cleanAudience` in `src/marketing-audience.js`): age
  groups and gender (tick any; gender = gender_identity, else Cliniko's sex, as Female / Male /
  Another gender / Not recorded), lives in (whole words in suburb, city, state or postcode), new
  patients (created_at in the past N months), concession type, the clinic's OWN Cliniko tick-box and
  pick-one patient fields (`choiceFields`, from `/settings/public`; any ticked answer on the file),
  and visits: came in during the past N months (`MONTHS` 1 to 24) for a kind of appointment
  (Cliniko's appointment type CATEGORY, resolved to today's types by `typesFor`), appointment type,
  practitioner, location; and "leave out anyone who came in during the past M months" (lapsed).
  Types/practitioners/locations/categories need a time, so they default visits to 12 months. A draft
  saved before this (`ageBand`, typed `gender`) is carried over. `describeAudience` is the group in
  words (the draft's summary on the Marketing list). Only patients with
  `accepted_email_marketing` and an email, not archived, not on our suppression list; counted as
  distinct addresses. A visit = an individual appointment that happened (not cancelled, not DNA,
  before now); group classes aren't read.
  Counting ("Count the patients", action `campaign-audience`) reads Cliniko live, in STEPS, because
  a real clinic is more lookups than Cliniko's 200 a minute: `startScan`/`stepScan` are a small
  state machine (visits, then patients; pages of 100, 4 side by side, `LIMITS` 90 a minute so two
  minutes back to back stay under 200, 20 s a step, 400 pages a list then `partial`). The browser
  posts `{rule}` then `{check}` until `done`, waiting `waitMs` between. State lives in
  `audience_checks`, ONE row per clinic (a new count replaces the old; a stale `check` gets 410):
  patient ids and scrambled (sha256) addresses only, emptied to the minute's tally when the count
  ends or after an hour. No patient list is stored anywhere. NOT built: sending a draft to its group
  (drafts are still test-send only), a stored patient index, occupation / referral source groups,
  and reading treatment notes with AI for body areas (owner asked "at some stage": health
  information used for marketing and sent to an AI provider is a privacy decision first; the
  tick-box field route, e.g. "Main area treated", works today). Cliniko's API docs host is blocked
  here: field names came from redguava/cliniko-api on GitHub; `/concession_types` is read
  best-effort (a failure just hides that group).
- Marketing switched OFF (owner, 8 Dec: "take this part out for now it runs slowly when we have a
  large database the selection criteria is not quite right for me. Take off the website as well …
  we can just do recalls for now and maybe a newsletter to current patients?"). `MARKETING = false`
  at the top of `app.js` takes Marketing out of the menu and sends `#/marketing` to the Overview; the
  drafts, audience groups and count code above all stay, unreachable, and saved drafts are untouched.
  The website's "Marketing drafts" video card and "Newsletter draft" sample are unlinked (files
  stay). Recalls are the built-in "Haven't seen you in a while" (`lapsed`) message on Messages.
  Before turning it back on: the live count was too slow for a big clinic and the groups weren't
  what she wanted; ask what criteria she needs first. A newsletter to current patients needs
  SENDING built (with a cap per send), which doesn't exist. SUPERSEDED 9 Dec: it is back as
  Newsletters (next entry), counted from Messenger's own patient copy and with sending built.
- Inside Flow Forms (owner, 8 Dec: "add flow messenger into flow forms … option b same page? Same
  login etc"). Flow Forms' staff app has a Messenger page that frames this admin app
  (`/?embed=1`): `EMBED` in `app.js` shows NO menu at all (Flow Forms' own menu has Messages and Activity and opens each page as `/?embed=1#/<page>`; a first cut with a row of tabs was dropped the same day), tells the page around it which page it is showing ({ flowMessenger: "page", page }) so that menu follows a link clicked in here, keeps nothing in browser
  storage, hides the clinic picker / Add a clinic / Sign out, and gets its sign-in from the page
  around it by postMessage ({ flowMessenger: "pass" } → { flowMessengerPass }), asked again every
  second until answered and again on a 401. The pass (`src/flow-link.js`) is
  `fl1.<json>.<hmac>` signed with `FLOW_LINK_SECRET` (= Flow Forms' `MESSENGER_LINK_SECRET`, 32+
  characters; unset = no pass ever works) naming Flow Forms' clinic id: "ui" passes (an hour) come
  from the browser, "srv" passes (a minute) from Flow Forms' server. In `api/clinics.js` a ui pass
  is pinned to the ONE clinic whose `clinics.flow_clinic_id` matches, whatever id the request
  carries, and can't create clinics; `flow-link` (srv only) makes sure that clinic exists: a key
  print first, the Cliniko key only when needed, an unlinked clinic with the same key adopted, a new
  one in test mode AND PAUSED (`active` false; owner, 8 Dec: "I'm getting lots of test messages" — the first cron run after her clinic was linked sent 45 test emails, one per booked visit; the clinic ticks "Sending is on" in Settings when ready). The admin password still sees every clinic at the plain address.
  `vercel.json`: `/` may be framed only by https://app.flowforms.nz (frame-ancestors; a second
  Flow Forms address needs adding there), every other path keeps X-Frame-Options DENY.
  `FLOW_APP_URL` (default https://app.flowforms.nz) is the only origin a pass is taken from once
  the app has loaded. Clinic logins of Messenger's own are no longer the plan: Flow Forms is the
  login. Billing for the add-on is not built.
- Flow Forms branding (owner, 8 Dec: "should the flow forms logo also be used in messenger as well? … yes build that"). Action `flow-brand` (POST, "srv" pass only; `flowBrand` in `api/clinics.js`, body up to 4.3 MB): Flow Forms hands over `{brand: {logo, logoDark (data URLs), colour, displayName, phone, email, website, address}}`; pictures go through `saveImage` (the same check as an upload), only what is given is taken, and fonts, header style, booking/review links and the rest of `settings.brand` are left alone. Flow Forms sends it once when a clinic is first made here, and again when the clinic presses "Use my Flow Forms branding" on the Branding page (framed only: the page asks the page around it, { flowMessenger: "brand" } → { flowMessengerBrand: [what was taken] | null }, then reloads the clinic). After that the two brandings are separate.
- Billing as a Flow Forms add-on (owner, 8 Dec: "link the current stripe we have for forms to messenger as well same company just an add on"). Flow Forms bills it: Messenger itself charges nothing. Action `flow-hold` (POST, "srv" pass only; `{hold: true|false}`) sets the linked clinic's `active` (sending on/off) and answers `{wasActive, active}`: Flow Forms holds a clinic whose 14 free days ended with nothing to bill, and lets it go again once Messenger is on its Flow Forms bill (only when it had held a clinic that was sending). Logged as `messenger: flow-hold`.
- Messenger on its own (owner, 8 Dec: "buy either forms or messenger or both … if just messenger then
  they should see just that"). Sign-up is Flow Forms' (`/start`, `/onboarding` there): a clinic picks
  Forms, Messenger or both, each on one Flow plan. A Messenger-only clinic is a Flow Forms clinic with
  `forms` false, so its sign-in, Cliniko key, team and Billing are Flow Forms'; this app is made for it
  the first time a Messenger page opens there (flow-link: test mode AND paused, as before). Nothing
  changed here for it.
- Birthdays and patient feedback (owner, 8 Dec: "can we add in birthday emails as well. and patient
  satisfaction or nps if we dont have that as well"). Both built-ins start OFF.
  BIRTHDAY: trigger `birthday`, built-in `birthday` ("Happy birthday", 9am, marketing so a
  marketing unsubscribe stops it). Cliniko finds patients only by an EXACT date_of_birth, so a day's
  birthdays are one `/patients?q[]=date_of_birth:=` per birth year (`birthdayDates`, 105 years;
  29 Feb wished on 28 Feb in a non-leap year), 20 a run (`BIRTHDAY_DATES_PER_RUN`), progress in
  `clinics.birthday_scan` {day, done}: about 30 minutes after local midnight the day is done. Only a
  patient with an email, not archived, with a visit that happened in the past `who.seenMonths` (24
  default; 0 = anyone; read with one appointments lookup per birthday patient) and, if
  `options.consentOnly`, accepted_email_marketing, is queued; nobody else is written anywhere.
  Ref `b<patient id>@<year>`: once a year. A wish that quiet hours would push into tomorrow isn't
  queued, and one still waiting the next day is skipped ("the birthday has passed"). Re-read just
  before sending: archived / gone → skipped. The queue row keeps the last visit's
  practitioner/location so {booking_url} works.
  FEEDBACK (NPS): block type `score` (question, low/high words; `SCORE_DEFAULTS`) renders 0 to 10 as
  eleven links signed per row and number (`scoreUrl`/`verifyScore` in src/track.js). Built-in
  `feedback` ("How did we do?"): trigger after, the day after at 10am, `options.askEveryMonths` 3
  (any after/lapsed message can have it: skipped if that patient was sent the same message within N
  months) and `options.alertLow`. `api/feedback.js`: GET only SHOWS a page with the tapped number
  chosen (mail apps' link scanners open every link, so nothing is recorded on a GET; it counts as a
  click); the patient can change it, add a comment (2000 chars) and press Send (POST) → `feedback`
  table (one answer per email, upserted; `test` for test emails). 9-10 are then asked for a review
  (the visit location's review link, else the clinic's); 0-6 are emailed to the clinic once
  (`alerted_at`: reply-to, else the brand email; the test address in test mode). No script on the
  page (CSP default-src 'none'). Dashboard `feedback` = `nps()` (src/nps.js: % 9-10 less % 0-6) over
  real answers in the period, plus how many were asked; action `feedback` lists answers (bands
  promoters/passives/detractors/comments). Admin: a Feedback page (`#/feedback`, also in Flow Forms'
  Messenger menu), a Patient feedback card on the Overview, "Feedback 0–10" in the block list,
  birthday on Messages under "Keeping in touch".
- The address is the website (owner, 8 Dec: "whats the messenger website address as it takes me to the
  login page? should take me to website"). https://messenger.flowforms.nz/ shows the website
  (`product/index.html`, rewritten to `/`; `/product/` and `/product/index.html` redirect there), whose
  Sign in goes to Flow Forms. The admin page moved to `admin/index.html` (the admin password is now at
  /admin/; `/index.html` redirects there). Flow Forms still frames `/?embed=1`: vercel.json rewrites `/`
  WITH an `embed` query to the admin page and gives that alone the frame-ancestors CSP; `/` without
  it is the website with X-Frame-Options DENY. The website's "New" section, two Harbour samples
  (`product/harbour/feedback.html` → `feedback-answer.html` → `feedback-thanks.html`, `birthday.html`,
  with card pictures) and an FAQ cover birthdays and feedback; samples are rendered by renderEmail in
  the Harbour look (scratch script, not committed).
- Switching sending on starts clean (owner, 9 Dec: "when we merge messenger into form the email message just started sending test emails why was that? If I turn on the emails again … will it start randomly firing off?"). The 45 test emails came from the first check catching up: the day's pass reads the coming visits, and a reminder whose time had already passed (or a thank-you within 12 hours) was sent at once. Now, when sending goes from off to on (Settings' "Sending is on", or Flow Forms' flow-hold letting go), `clinics.sending_since` and `checked_at` are set to now: nothing that changed while it was off is read, and no email whose own time is before `sending_since` is sent late (`beforeStart` in src/triggers.js: reminders, thank-yous, recalls, cancellations, receipts, birthdays). Emails still to come are queued for their normal times. Saving Settings while already on changes nothing. Clinics that were never switched off (sending_since null) work as before. Tests in test/restart.test.js.
- The patient's own form link (owner, 9 Dec: "will messenger be able to have the patient id linked in there so the forms are pre filled a bit?" … "yes build it"; her tbp-cliniko-proxy emails already did this). Block `form` (`FORM_DEFAULTS` in src/messages.js: lead words, button words, a "just for you" note, `url` = a plain form address to fall back on, `skipDone`), offered in the editor only for `FORM_TRIGGERS` (booked, before); the built-in welcome now ends with one (a clinic's saved welcome keeps its own blocks: add it there). As the email goes (`sendDue`), a clinic linked to Flow Forms (`flow_clinic_id`) asks Flow Forms for the link (`formLinkFor` in src/flow-forms.js: POST `FLOW_APP_URL/api/messenger/form-link` with a one-minute pass of kind "msg", which `readFlowPass` here never accepts, and Flow Forms takes only that kind). Answers: `{url, own}` (own = `?t=` token: the form for that visit, filled in from Cliniko, filed onto the patient, until the day after the visit), `{skip}` (already filled in, or a regular before the form's start date: no button), `{none}` (Forms off, no form, can't reach: the fallback address, else no button). The email always goes. Test mode (and "Send me a test") asks with `test`, so the form's plain address comes back and nobody's details. The patient's own link is put in as it is, never through click tracking, and is never stored here (only the email has it; queue data is saved without it); Activity says "with their own form link" / "form button left out: they've already filled it in" / "no form button (…)" (`formNote`). The preview shows the button with a made-up link when the clinic is on Flow Forms. Tests in test/form-link.test.js; checked end to end with Flow Forms' real route (17 checks, scratch rig).
- Newsletters (owner, 9 Dec, for Ralf at City Osteopaths replacing Mailchimp: "it looked through
  the database 27K and that took a while … whats your thoughts on how to sort this to make it work
  faster … lets work on the email part first"). Marketing is back as **Newsletters** (`#/newsletters`;
  `#/marketing` redirects there, drafts keep their ids, `MARKETING` is gone from `app.js`).
  WHY IT IS FAST NOW: Messenger keeps its OWN copy of a clinic's patients and visits in its own Neon
  (`patients`, `visits`, `patient_sync`; `src/patient-sync.js`), so a group is one SQL query
  (`audienceWhere` in `src/newsletter.js`, the same rules `patientMatches` applied to the live scan)
  answering in milliseconds. NOT Recoup's database: not every clinic has Recoup, and a product
  reading another product's patient records is a privacy line, so Messenger copies from Cliniko itself.
  THE COPY, opt-in per clinic ("Copy my patient list" on Newsletters): first every patient, then visits
  of the last 25 months and ones booked ahead (`COPY.visitMonths`), in steps under Cliniko's limit
  (`COPY.perMinute` 90, 4 side by side, a lease so two runs never read at once); the page steps the
  first read while open, the cron carries on. Then five small streams on the 5-minute cron (changed /
  archived patients; changed / cancelled / deleted visits) and a full re-read weekly (`refreshDays` 7)
  for what Cliniko hides from them. ONLY what a group needs: names, email, the marketing yes/no,
  DOB, gender, suburb/city/postcode words (never the street), concession, ticked custom choices;
  type/practitioner/location per visit. "Stop keeping a copy" empties it (refused while a
  newsletter is sending) and it goes with the clinic (cascade).
  COUNT (`newsletter-count`, the draft as on screen) = distinct addresses with marketing yes, an
  email, not archived, not on our suppression list, in the group; the editor's Audience tab counts by
  itself as the group changes, and each draft on Newsletters shows its count.
  SEND (`newsletter-send`, Send button, asks first naming the count): refused in test mode, while
  sending is off, with no subject, before the copy is ready, while another newsletter is sending,
  over `NEWS.maxAudience` 50,000, and when the group changed since the count (`expect`, 409
  `changed`); the same draft within `againHours` 24 asks again. It writes a `newsletters` row
  (the draft as it was) and ONE queue row per address (`newsletter_id`, ref `n<id>@<email>`, a
  shared family address gets it once), then `sendNewsletters` (cron, after the appointment emails)
  sends batches of `BATCH_MAX` 100 through Resend's batch endpoint (`sendBatch` in src/send.js),
  `pauseMs` 600 apart, `perRun` 6,000 a run. Just before each batch every address is re-checked:
  suppressed or no longer taking marketing in the copy → skipped. A busy Resend retries in 2 minutes
  (`maxAttempts` 5). Stop (`newsletter-stop`) skips what hasn't gone. Every email carries one-click
  List-Unsubscribe and the footer "you agreed to hear from <clinic>" (`src/templates.js`).
  `src/compose.js` is the one renderer the engine and newsletters share. Newsletter rows stay out
  of the everyday Activity log and the Overview figures; "Each email" opens `#/activity/n<id>`.
  The Sent list shows sent / to go, opened %, clicked, unsubscribed per newsletter.
  FRAMED IN FLOW FORMS: Newsletters is in Flow Forms' Messenger menu; the frame now follows the
  hash Messenger posts (`{flowMessenger:"page", page, hash}`), so a link to one draft or one
  newsletter's emails isn't cut back to the bare page (this also fixed Feedback's "Open it").
  NOT BUILT: a band allowance per send (pricing says marketing is what limits would hold back),
  writing an unsubscribe back to Cliniko's marketing tick, importing a Mailchimp list (only Cliniko
  patients who ticked marketing are reachable, which may be far fewer than her Mailchimp list),
  sending from each clinic's own domain (newsletters have their own address, next entry, but it is
  Flow's, not the clinic's), SMS (next). Checked on
  local Postgres with a stand-in Cliniko: SQL count equal to the old live scan over 19 groups, the
  copy read/streams/refresh, the send queue and batches (scratch suites, not committed) and a
  Playwright walk of the page, editor and Activity at desktop and phone width (22 checks).
- Newsletters send from their own address (owner, 9 Dec: "so we could still be on just the
  transactional email prices rather than the marketing ones using this way right?" … "yes for now").
  `NEWSLETTER_FROM_EMAIL` (optional env, e.g. news@news.flowforms.nz, a domain verified in Resend):
  newsletters and a newsletter draft's "Send me a test" go from it; reminders, receipts, birthdays
  and feedback stay on `FROM_EMAIL`. Why: a complaint or bounce run on a newsletter then lands on a
  domain of its own and can't drag down the one that carries appointment emails. SAME Resend account,
  same `/emails` and `/emails/batch` API, so it is billed as ordinary sending (Resend's API plans),
  not as Resend's marketing "Broadcasts" product. That holds only while Resend prices by API use;
  the rules still apply either way (consent, one-click unsubscribe, low bounces and complaints).
  FALLBACK (src/send.js `newsletterAddress` / `senderRefused`): unset, not an email address, or
  refused by Resend (403/422 naming the domain or the `from` field) → the run switches to
  `FROM_EMAIL` for the rest of that newsletter and retries the batch, `newsletters.from_email` /
  `from_note` record what it went from and why (the Sent list shows "from …" and the reason in warn
  colour), a `console.warn` names the refused address. A recipient refused (`to`, 422) is NOT read as
  a sender refusal. "Send me a test" falls back the same way and says so in its toast and Activity.
  Settings → set-up checks gained "Newsletter address" (own address set / not an email address /
  optional), the send confirm names the From address. PRICING (owner, 9 Dec: "pricing of this
  (proposed pricing 0 NOT SET YET"): newsletters cost nothing extra for now and nothing here counts
  or bills them; the add-on price is not decided. Tests: test/send.test.js (3); end to end on local
  Postgres with a stub Resend (scratch, 20 checks: unset / own accepted / own refused mid-run with
  a bad recipient in the same batch / test sends from both addresses).
- Next: SMS (two-way, unpaid-invoice reminders), each clinic's own domain via Resend's domains API, newsletter pricing (not set), billing limits.
- Tests: `npm test` (pure). End-to-end checks (scratch only, never committed) run the real handlers
  over local Postgres with a stubbed Cliniko and Resend, plus a Playwright walk of every admin page
  at desktop and phone width.
