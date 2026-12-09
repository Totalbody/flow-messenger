import { cleanAudience } from "./marketing-audience.js";
// Messages are rules: WHEN (a trigger and its timing), WHO (which visits and
// patients) and WHAT (subject + content blocks). The built-ins below are just
// rules with fixed ids; a clinic can switch them off, edit every word, and add
// its own. Everything a clinic saves goes through normaliseRule, so the engine
// and the renderer only ever see clean values.

export const TRIGGERS = {
  booked:    { label: "When an appointment is booked" },
  before:    { label: "Before the appointment" },
  after:     { label: "After the appointment" },
  cancelled: { label: "When an appointment is cancelled" },
  dna:       { label: "When a patient doesn't arrive" },
  lapsed:    { label: "When a patient hasn't been back" },
  paid:      { label: "When an invoice is paid" },
  birthday:  { label: "On a patient's birthday" },
  campaign:  { label: "Newsletter draft" },
};

// Cliniko's own cancellation reasons (its API sends the code). "none" = no reason given.
export const REASONS = {
  "10": "Feeling better", "20": "Condition worse", "30": "Sick", "31": "COVID-19",
  "40": "Away", "60": "Work", "50": "Other", none: "No reason given",
};

export const BLOCK_TYPES = ["heading", "text", "button", "image", "video", "details", "receipt", "score", "form", "divider", "spacer"];

// Words a clinic can put in curly brackets. The engine fills them per patient.
export const TAGS = {
  first_name: "Patient's first name",
  last_name: "Patient's last name",
  clinic: "Clinic name",
  when: "Day and time of the visit",
  date: "Day of the visit",
  time: "Time of the visit",
  day: "today / tomorrow / on Tuesday 1 December",
  practitioner: "Practitioner",
  appointment_type: "Appointment type",
  location: "Clinic address",
  booking_url: "Booking link — their practitioner's own if they have one, else the clinic's",
  clinic_booking_url: "The clinic's booking link, whoever they saw",
  review_url: "Your review link",
  website: "Your website",
  phone: "Clinic phone — the location's own, if set",
  invoice_number: "Invoice number (receipts)",
  amount: "Amount paid (receipts)",
  paid_date: "Day it was paid (receipts)",
};
// Only a receipt has these; the editor offers them for "When an invoice is paid".
export const RECEIPT_TAGS = ["invoice_number", "amount", "paid_date"];

const T = (text, extra = {}) => ({ t: "text", text, ...extra });
const H = (text) => ({ t: "heading", text });
const B = (text, url) => ({ t: "button", text, url });
const D = () => ({ t: "details" });
const R = () => ({ t: "receipt" });
// The 0 to 10 question. Wording a clinic leaves blank falls back to these.
export const SCORE_DEFAULTS = { question: "How likely are you to recommend {clinic} to a friend or family member?", low: "Not likely", high: "Very likely" };
const SC = () => ({ t: "score", ...SCORE_DEFAULTS });
// The patient's form (owner, 9 Dec): a button to their Flow Forms form, made for them as the email goes.
export const FORM_DEFAULTS = {
  lead: "Please fill in your form before your visit. It only takes a few minutes.",
  text: "Fill in my form",
  note: "This link is just for you, so please don't forward it.",
};
// Messages with a visit still to come: the only ones a form button is offered in.
export const FORM_TRIGGERS = ["booked", "before"];
const FM = () => ({ t: "form", ...FORM_DEFAULTS, url: "", skipDone: true });

export const BUILTINS = [
  {
    id: "welcome", name: "Welcome", on: true, trigger: "booked", timing: { delayMins: 0 },
    who: { patients: "new" }, options: {},
    content: {
      subject: "Welcome to {clinic}, {first_name}",
      preheader: "Everything you need for your first visit",
      blocks: [H("Welcome, {first_name}"), T("We're looking forward to meeting you on **{when}**."), T("Please arrive 5 minutes early and wear clothes you can move in."), D(), FM()],
    },
  },
  {
    id: "confirmation", name: "Booking confirmation", on: true, trigger: "booked", timing: { delayMins: 0 },
    who: { patients: "all" }, options: { skipIfWelcomed: true },
    content: {
      subject: "You're booked in, {first_name}",
      preheader: "{when}",
      blocks: [H("You're booked in"), T("Thanks {first_name}, your appointment is confirmed."), D()],
    },
  },
  {
    id: "reminder", name: "Reminder", on: true, trigger: "before", timing: { mode: "day", days: 1, hour: 10 },
    who: { patients: "all" }, options: {},
    content: {
      subject: "See you {day}, {first_name}",
      preheader: "{when}",
      blocks: [H("See you {day}"), T("Just a reminder about your appointment. If you can't make it, please reply to this email or give us a call, so someone else can have the time."), D()],
    },
  },
  {
    id: "after", name: "Thank you", on: false, trigger: "after", timing: { mode: "hours", hours: 3 },
    who: { patients: "all" }, options: {},
    content: {
      subject: "Thanks for coming in, {first_name}",
      preheader: "We'd love to hear how it went",
      blocks: [H("Thanks for coming in"), T("We hope your visit went well, {first_name}. If you have a minute, a review helps other people find us."), B("Leave a review", "{review_url}")],
    },
  },
  {
    id: "cancelled", name: "Cancellation", on: false, trigger: "cancelled", timing: { delayMins: 60 },
    who: { patients: "all" }, options: { skipIfRebooked: true },
    content: {
      subject: "Your appointment has been cancelled",
      preheader: "We'd love to see you when you're ready",
      blocks: [H("Sorry we won't see you"), T("Your appointment on **{when}** has been cancelled. When you're ready, we'd love to see you again."), B("Book again", "{booking_url}")],
    },
  },
  {
    id: "dna", name: "Missed appointment", on: false, trigger: "dna", timing: { delayMins: 120 },
    who: { patients: "all" }, options: { skipIfRebooked: true },
    content: {
      subject: "We missed you, {first_name}",
      preheader: "We hope everything is okay",
      blocks: [H("We missed you"), T("We were expecting you on **{when}**. We hope everything is okay. If you'd like to rebook, reply to this email or book online."), B("Book again", "{booking_url}")],
    },
  },
  {
    id: "lapsed", name: "Haven't seen you in a while", on: false, trigger: "lapsed", timing: { weeks: 8, hour: 10 },
    who: { patients: "all" }, options: { skipIfRebooked: true, marketing: true },
    content: {
      subject: "It's been a while, {first_name}",
      preheader: "We're here when you need us",
      blocks: [H("How are you going, {first_name}?"), T("It's been a little while since your last visit to {clinic}. If anything is niggling, we're here to help."), B("Book a visit", "{booking_url}")],
    },
  },
  {
    // Off until a clinic chooses it: many already email receipts from Cliniko itself.
    id: "receipt", name: "Receipt", on: false, trigger: "paid", timing: { delayMins: 0 },
    who: { patients: "all", billedTo: "patient", skipPayers: [] }, options: { pdf: true },
    content: {
      subject: "Your receipt from {clinic}",
      preheader: "Receipt {invoice_number} · {amount} paid {paid_date}",
      blocks: [H("Thanks for your payment"), T("Hi {first_name}, here's your receipt for your records."), R()],
    },
  },
  {
    // Off until a clinic chooses it. Only patients seen lately, and never twice in a year.
    id: "birthday", name: "Happy birthday", on: false, trigger: "birthday", timing: { hour: 9 },
    who: { patients: "all", seenMonths: 24 }, options: { marketing: true },
    content: {
      subject: "Happy birthday, {first_name}!",
      preheader: "From all of us at {clinic}",
      blocks: [H("Happy birthday, {first_name}!"), T("Everyone at {clinic} hopes you have a great day, and a year that keeps you moving.")],
    },
  },
  {
    // Patient satisfaction (NPS). Each number is a link; the answer and any comment show on Feedback.
    id: "feedback", name: "How did we do?", on: false, trigger: "after", timing: { mode: "day", days: 1, hour: 10 },
    who: { patients: "all" }, options: { askEveryMonths: 3, alertLow: true },
    content: {
      subject: "How was your visit, {first_name}?",
      preheader: "One quick question, one tap",
      blocks: [H("How did we do?"), T("Thanks for coming in, {first_name}. One quick question — just tap a number."), SC()],
    },
  },
];

export const BUILTIN_IDS = new Set(BUILTINS.map((m) => m.id));

const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (v, max) => String(v ?? "").replace(/\r\n?/g, "\n").slice(0, max);
// Words an appointment type's name may contain ("telehealth"), lower case.
const words = (a) => [...new Set((Array.isArray(a) ? a : String(a ?? "").split(",")).map((w) => String(w).trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 10);
// Who an invoice may be billed to ("ACC", "Southern Cross"), as the clinic typed them.
const phrases = (a) => { const seen = new Set(); return (Array.isArray(a) ? a : String(a ?? "").split(",")).map((w) => String(w).replace(/\s+/g, " ").trim().slice(0, 60)).filter((w) => w && !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase())).slice(0, 20); };
const ids = (a) => (Array.isArray(a) ? a : []).map(String).filter((x) => /^\d{1,25}$/.test(x)).slice(0, 200);

// A link a clinic typed: http(s), mailto:, tel:, or one of our tags. Anything else is dropped.
export function cleanUrl(u) {
  const s = String(u ?? "").trim().slice(0, 1000);
  if (!s) return "";
  if (/^\{(booking_url|clinic_booking_url|review_url|website)\}$/.test(s)) return s;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s;
  if (/^mailto:[^\s"'<>]+$/i.test(s) || /^tel:[+\d\s()-]+$/i.test(s)) return s;
  if (/^www\.[^\s"'<>]+$/i.test(s)) return "https://" + s;
  return "";
}

// An image we host: "<asset id>.<hash>". An older absolute URL is kept as-is.
export const cleanImage = (v) => { const s = String(v ?? "").trim(); return /^\d{1,12}\.[0-9a-f]{16}$/.test(s) ? s : cleanUrl(s).startsWith("http") ? cleanUrl(s) : ""; };

function cleanBlock(b) {
  if (!b || !BLOCK_TYPES.includes(b.t)) return null;
  const align = b.align === "center" ? "center" : "left";
  switch (b.t) {
    case "heading": return { t: "heading", text: str(b.text, 200), align };
    case "text": return { t: "text", text: str(b.text, 4000), align };
    case "button": return { t: "button", text: str(b.text, 60) || "Find out more", url: cleanUrl(b.url), align };
    case "image": return { t: "image", src: cleanImage(b.src), alt: str(b.alt, 200), url: cleanUrl(b.url), width: clampInt(b.width, 20, 100, 100), align: b.align === "left" ? "left" : "center" };
    case "video": return { t: "video", url: cleanUrl(b.url).startsWith("http") ? cleanUrl(b.url) : "", text: str(b.text, 60) || "Watch the video" };
    case "spacer": return { t: "spacer", size: clampInt(b.size, 8, 64, 20) };
    case "details": {
      const headings = Object.fromEntries(["title", "practitioner", "location", "parking", "access"]
        .map((key) => [key, str(b.headings?.[key], 60).trim().replace(/\s+/g, " ")])
        .filter(([, value]) => value));
      return { t: "details", ...(b.type ? { type: true } : {}), ...(Object.keys(headings).length ? { headings } : {}) };
    }
    case "receipt": return { t: "receipt" };
    case "form": return { t: "form", lead: str(b.lead ?? FORM_DEFAULTS.lead, 400).trim(), text: str(b.text, 60).trim() || FORM_DEFAULTS.text,
      note: str(b.note ?? FORM_DEFAULTS.note, 200).trim(), url: cleanUrl(b.url).startsWith("http") ? cleanUrl(b.url) : "", skipDone: b.skipDone !== false, align };
    case "score": return { t: "score", question: str(b.question, 200).trim() || SCORE_DEFAULTS.question, low: str(b.low, 40).trim() || SCORE_DEFAULTS.low, high: str(b.high, 40).trim() || SCORE_DEFAULTS.high };
    default: return { t: b.t };
  }
}

function cleanTiming(trigger, t = {}) {
  switch (trigger) {
    case "booked": return { delayMins: clampInt(t.delayMins, 0, 7 * 24 * 60, 0) };
    case "cancelled": return t.mode === "day"
      ? { mode: "day", days: clampInt(t.days, 1, 30, 3), hour: clampInt(t.hour, 6, 21, 10) }
      : { delayMins: clampInt(t.delayMins, 0, 7 * 24 * 60, 60) };
    case "dna": return { delayMins: clampInt(t.delayMins, 0, 7 * 24 * 60, 120) };
    case "before": return t.mode === "hours"
      ? { mode: "hours", hours: clampInt(t.hours, 1, 72, 2) }
      : { mode: "day", days: clampInt(t.days, 1, 14, 1), hour: clampInt(t.hour, 6, 21, 10) };
    case "after": return t.mode === "day"
      ? { mode: "day", days: clampInt(t.days, 1, 60, 1), hour: clampInt(t.hour, 6, 21, 10) }
      : { mode: "hours", hours: clampInt(t.hours, 1, 72, 3) };
    case "lapsed": return { weeks: clampInt(t.weeks, 1, 104, 8), hour: clampInt(t.hour, 6, 21, 10) };
    case "paid": return { delayMins: clampInt(t.delayMins, 0, 7 * 24 * 60, 0) };
    case "birthday": return { hour: clampInt(t.hour, 6, 21, 9) };
    default: return {};
  }
}

export function normaliseRule(r, fallback) {
  const base = fallback || {};
  const trigger = TRIGGERS[r?.trigger] ? r.trigger : (base.trigger || "booked");
  const who = r?.who || base.who || {};
  const opt = r?.options || base.options || {};
  const content = r?.content || base.content || {};
  const blocks = (Array.isArray(content.blocks) ? content.blocks : []).map(cleanBlock).filter(Boolean).slice(0, 40);
  return {
    id: String(r?.id || base.id || ""),
    name: str(r?.name ?? base.name, 80) || "Message",
    on: trigger !== "campaign" && !!(r?.on ?? base.on),
    trigger,
    timing: cleanTiming(trigger, r?.timing || (trigger === base.trigger ? base.timing : {})),
    who: {
      // A receipt is about an invoice, not a first or later visit.
      patients: !["paid", "birthday"].includes(trigger) && ["all", "new", "returning"].includes(who.patients) ? who.patients : "all",
      types: ids(who.types), typesMode: who.typesMode === "except" ? "except" : "only",
      practitioners: ids(who.practitioners), locations: ids(who.locations),
      skipWords: words(who.skipWords),
      reasons: trigger === "cancelled" ? [...new Set((Array.isArray(who.reasons) ? who.reasons : []).map(String).filter((x) => x in REASONS))] : [],
      // A marketing draft's group (src/marketing-audience.js). Naming an appointment type,
      // practitioner or location is about a visit, so it gets a time to look in.
      ...(trigger === "campaign" ? { campaignAudience: cleanAudience(who.campaignAudience, !!(ids(who.types).length || ids(who.practitioners).length || ids(who.locations).length)) } : {}),
      // Birthdays: only patients with a visit in the past N months (0 = anyone on file).
      ...(trigger === "birthday" ? { seenMonths: clampInt(who.seenMonths, 0, 120, 24) } : {}),
      ...(trigger === "paid" ? { billedTo: who.billedTo === "any" ? "any" : "patient", skipPayers: phrases(who.skipPayers) } : {}),
    },
    options: {
      skipIfWelcomed: !!opt.skipIfWelcomed,
      skipIfRebooked: !!opt.skipIfRebooked,
      marketing: trigger === "campaign" || (trigger !== "paid" && !!opt.marketing),
      ...(trigger === "paid" ? { pdf: opt.pdf !== false } : {}),
      // Birthdays: only patients who ticked "accepts marketing emails" in Cliniko.
      ...(trigger === "birthday" ? { consentOnly: !!opt.consentOnly } : {}),
      // Don't send it again to a patient who had it in the past N months (0 = every time).
      ...(["after", "lapsed"].includes(trigger) ? { askEveryMonths: clampInt(opt.askEveryMonths, 0, 24, 0) } : {}),
      // A score of 6 or less (with any comment) is emailed to the clinic.
      ...(blocks.some((b) => b.t === "score") ? { alertLow: opt.alertLow !== false } : {}),
    },
    content: {
      subject: str(content.subject, 200) || "A message from {clinic}",
      preheader: str(content.preheader, 200),
      blocks,
    },
  };
}

// The clinic's message list: its own saved rules (built-ins edited in place),
// with any built-in it has never seen appended, and the 0.1 shape migrated.
export function messagesOf(saved) {
  const byId = new Map(BUILTINS.map((m) => [m.id, m]));
  if (!Array.isArray(saved)) {
    const legacy = saved || {};
    return BUILTINS.map((m) => {
      const old = legacy[m.id];
      const r = { ...m, on: old && typeof old.on === "boolean" ? old.on : m.on };
      if (m.id === "reminder" && old?.hour != null) r.timing = { ...m.timing, hour: old.hour };
      return normaliseRule(r, m);
    });
  }
  const out = [], seen = new Set();
  for (const r of saved.slice(0, 50)) {
    const id = String(r?.id || "");
    if (!id || seen.has(id)) continue;
    if (!byId.has(id) && !/^m_[a-z0-9]{4,16}$/.test(id)) continue;
    seen.add(id);
    out.push(normaliseRule(r, byId.get(id)));
  }
  for (const m of BUILTINS) if (!seen.has(m.id)) out.push(normaliseRule(m, m));
  return out;
}

export function newMessageId() {
  return "m_" + Math.random().toString(36).slice(2, 10);
}

// A blank rule for "+ New message", started from the built-in for that trigger.
export function starterFor(trigger, format) {
  if (trigger === "campaign") {
    const offer = format === "offer";
    const name = offer ? "Special offer" : "Newsletter";
    return normaliseRule({
      id: newMessageId(), trigger, name,
      content: { subject: offer ? "A special offer from {clinic}" : "News from {clinic}",
        blocks: [H(name), T(offer ? "Add the offer details and expiry date here." : "Share your clinic news and updates here.")] },
    });
  }
  const b = BUILTINS.find((m) => m.trigger === trigger) || BUILTINS[1];
  return normaliseRule({ ...b, id: newMessageId(), name: "New message", on: false, trigger }, b);
}
