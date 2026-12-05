// Every clinic setting has a default, so a new clinic works on day one.
// settingsOf() always hands back clean values; anything saved from the admin
// page goes through the same functions, so nothing odd reaches an email.
import { messagesOf, cleanUrl, cleanImage } from "./messages.js";
import { fontKey } from "./fonts.js";

export const BRAND = {
  displayName: "",
  colour: "#1f6f55",      // header band, accents
  buttonColour: "",        // blank = the brand colour
  background: "#f3f5f4",   // around the email
  card: "#ffffff",         // the email itself
  text: "#34433d",
  heading: "#16231e",
  header: "solid",         // solid | light | banner | plain
  headingFont: "georgia",
  bodyFont: "arial",
  logo: "",                // an uploaded image ("<id>.<hash>") or an https address
  logoDark: "",           // optional logo for dark headers
  spacing: "spacious",   // compact | comfortable | spacious
  logoSize: "m",           // s | m | l
  logoAlign: "left",       // left | center
  showName: true,          // the clinic name beside the logo
  buttonShape: "rounded",  // rounded | pill | square
  corners: "rounded",      // rounded | square
  address: "", phone: "", email: "", website: "",
  bookingUrl: "", reviewUrl: "",
  footerNote: "",
  taxNumber: "",           // on receipts when the location has no registration in Cliniko ("GST number 12-345-678")
};

export const DEFAULTS = {
  brand: BRAND,
  sender: { fromName: "", replyTo: "" },
  quiet: { from: 21, to: 8 },
  mode: "test",       // "test" sends every message to testEmail; "live" sends to patients
  testEmail: "",
  locations: {},      // { <Cliniko business id>: { parking, access, phone, reviewUrl, bookingUrl } }
  practitioners: {},  // { <Cliniko practitioner id>: { bookingUrl } }
};

const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || "")) ? String(v).toLowerCase() : d);
const pick = (v, list, d) => (list.includes(v) ? v : d);
const httpUrl = (u) => { const c = cleanUrl(u); return c.startsWith("http") ? c : ""; };
const s = (v, max) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
const email = (v) => { const x = s(v, 200); return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(x) ? x : ""; };
const hour = (v, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && n <= 23 ? n : d; };

export function normaliseBrand(b = {}) {
  return {
    displayName: s(b.displayName, 120),
    colour: hex(b.colour, BRAND.colour),
    buttonColour: b.buttonColour ? hex(b.buttonColour, "") : "",
    background: hex(b.background, BRAND.background),
    card: hex(b.card, BRAND.card),
    text: hex(b.text, BRAND.text),
    heading: hex(b.heading, BRAND.heading),
    header: pick(b.header, ["solid", "light", "banner", "plain"], "solid"),
    headingFont: fontKey(b.headingFont || b.font, BRAND.headingFont),
    bodyFont: fontKey(b.bodyFont, BRAND.bodyFont),
    logo: cleanImage(b.logo),
    logoDark: cleanImage(b.logoDark),
    spacing: pick(b.spacing, ["compact", "comfortable", "spacious"], BRAND.spacing),
    logoSize: pick(b.logoSize, ["s", "m", "l"], "m"),
    logoAlign: pick(b.logoAlign, ["left", "center"], "left"),
    showName: b.showName !== false,
    buttonShape: pick(b.buttonShape, ["rounded", "pill", "square"], "rounded"),
    corners: pick(b.corners, ["rounded", "square"], "rounded"),
    address: s(b.address, 200), phone: s(b.phone, 40), email: email(b.email),
    website: cleanUrl(b.website).startsWith("http") ? cleanUrl(b.website) : "",
    bookingUrl: cleanUrl(b.bookingUrl).startsWith("http") ? cleanUrl(b.bookingUrl) : "",
    reviewUrl: cleanUrl(b.reviewUrl).startsWith("http") ? cleanUrl(b.reviewUrl) : "",
    footerNote: String(b.footerNote ?? "").slice(0, 500),
    taxNumber: s(b.taxNumber, 80),
  };
}

export function normaliseSettings(raw = {}) {
  const locs = {}, pracs = {};
  for (const [id, v] of Object.entries(raw.locations || {}).slice(0, 200)) if (/^\d{1,25}$/.test(id)) {
    const l = { parking: s(v?.parking, 200), access: s(v?.access, 200), phone: s(v?.phone, 40), reviewUrl: httpUrl(v?.reviewUrl), bookingUrl: httpUrl(v?.bookingUrl) };
    if (Object.values(l).some(Boolean)) locs[id] = l;
  }
  for (const [id, v] of Object.entries(raw.practitioners || {}).slice(0, 500)) if (/^\d{1,25}$/.test(id) && httpUrl(v?.bookingUrl)) pracs[id] = { bookingUrl: httpUrl(v.bookingUrl) };
  const q = raw.quiet || {};
  return {
    brand: normaliseBrand(raw.brand),
    sender: { fromName: s(raw.sender?.fromName, 80), replyTo: email(raw.sender?.replyTo) },
    messages: messagesOf(raw.messages),
    quiet: { from: hour(q.from, 21), to: hour(q.to, 8) },
    mode: raw.mode === "live" ? "live" : "test",
    testEmail: email(raw.testEmail),
    locations: locs,
    practitioners: pracs,
  };
}

export const settingsOf = (clinic) => normaliseSettings(clinic?.settings || {});

// The booking link for one visit: the practitioner's own, else the location's,
// else the clinic's, else the website. Read at send time, so a link changed in
// Settings reaches emails already waiting to go.
export function bookingUrlFor(st, d = {}, { sameAppointment = false } = {}) {
  const url = (d.practitionerId && st.practitioners?.[d.practitionerId]?.bookingUrl)
    || (d.businessId && st.locations?.[d.businessId]?.bookingUrl)
    || st.brand?.bookingUrl || st.brand?.website || "";
  return prefillCliniko(url, d, sameAppointment);
}

// A Cliniko online-booking page takes the location, practitioner and type in the
// address, so the patient lands on "pick a time". Only fills what the link
// doesn't already say, and only on Cliniko's own booking pages.
export function prefillCliniko(url, d = {}, sameAppointment = false) {
  let u;
  try { u = new URL(url); } catch { return url; }
  if (u.protocol !== "https:" || !/(^|\.)cliniko\.com$/i.test(u.hostname) || !/^\/bookings\/?$/.test(u.pathname)) return url;
  const add = { business_id: d.businessId, practitioner_id: d.practitionerId, appointment_type_id: d.typeId };
  let changed = false;
  for (const [k, v] of Object.entries(add)) if (v && /^\d{1,25}$/.test(String(v)) && (sameAppointment ? u.searchParams.get(k) !== String(v) : !u.searchParams.has(k))) { u.searchParams.set(k, String(v)); changed = true; }
  return changed ? u.toString() : url;
}

// What a location adds to an email: its parking, how to get in, its own phone
// and review link. Read at send time like the booking link.
export function locationFor(st, d = {}) {
  const l = (d.businessId && st.locations?.[d.businessId]) || {};
  return {
    parking: l.parking || d.parking || "",
    access: l.access || "",
    phone: l.phone || st.brand?.phone || "",
    reviewUrl: l.reviewUrl || st.brand?.reviewUrl || "",
  };
}
