// Flow Messenger admin. No framework: each page is rendered from state into
// #page, and every control talks back through data- attributes and a few
// delegated listeners (the page's CSP allows no inline handlers).
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));
const plural = (n, w, ws = w + "s") => `${n} ${n === 1 ? w : ws}`;

// Inside Flow Forms (owner, 8 Dec: one login): the app is framed by Flow Forms' Messenger page,
// which hands it a short-lived pass for the signed-in clinic. Nothing is kept in the browser then,
// and there is no menu: Flow Forms' menu opens each page (/?embed=1#/messages, #/activity ...).
const EMBED = window.parent !== window && new URLSearchParams(location.search).get("embed") === "1";
// A framed page may be refused storage by the browser; the app works without it.
const keep = {
  get(store, k) { try { return EMBED && k === "fm_secret" ? null : store.getItem(k); } catch { return null; } },
  set(store, k, v) { try { if (!(EMBED && k === "fm_secret")) store.setItem(k, v); } catch { /* not kept */ } },
  del(store, k) { try { store.removeItem(k); } catch { /* nothing to remove */ } },
};
const S = {
  secret: keep.get(sessionStorage, "fm_secret") || "",
  meta: null, clinics: [], cid: null,
  lists: null, assets: null, dash: null, days: Number(keep.get(localStorage, "fm_days")) || 30,
  edit: null, brand: null, set: null, ui: {}, dirty: false, route: "",
  act: { status: "", kind: "", q: "", newsletter: "", rows: [], more: false },
  fb: { band: "", rows: [], more: false },
};
const clinic = () => S.clinics.find((c) => String(c.id) === String(S.cid)) || null;
const tz = () => clinic()?.timezone || "Pacific/Auckland";

/* ---------- icons ---------- */
const P = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  logo: P('<path d="M4 6h16v12H4z"/><path d="m4 7 8 6 8-6"/>'),
  overview: P('<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z"/>'),
  messages: P('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
  branding: P('<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.9l-.4-1A1.6 1.6 0 0 1 14.3 16H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10.5" cy="7.5" r="1.2"/><circle cx="15" cy="7.5" r="1.2"/>'),
  activity: P('<path d="M3 12h4l3 7 4-14 3 7h4"/>'),
  newsletters: P('<path d="M4 5h12v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M16 9h4v9a2 2 0 0 1-2 2h-4"/><path d="M8 9h4M8 13h4M8 16h2"/>'),
  settings: P('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>'),
  plus: P('<path d="M12 5v14M5 12h14"/>'), up: P('<path d="m18 15-6-6-6 6"/>'), down: P('<path d="m6 9 6 6 6-6"/>'),
  trash: P('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>'), back: P('<path d="M19 12H5M12 19l-7-7 7-7"/>'),
  send: P('<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>'), eye: P('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  click: P('<path d="m9 9 5 12 1.8-5.2L21 14z"/><path d="M7.2 2.2 8 5.1M5.1 8l-2.9-.8M14 4.1 12 6.2M6.2 12l-2.1 2"/>'),
  stop: P('<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>'), alert: P('<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'),
  heading: P('<path d="M6 4v16M18 4v16M6 12h12"/>'), text: P('<path d="M4 6h16M4 12h16M4 18h10"/>'),
  button: P('<rect x="3" y="8" width="18" height="8" rx="4"/>'), image: P('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>'),
  video: P('<rect x="2" y="5" width="15" height="14" rx="2"/><path d="m17 10 5-3v10l-5-3z"/>'), details: P('<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'),
  divider: P('<path d="M3 12h18"/>'), spacer: P('<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>'),
  check: P('<path d="M20 6 9 17l-5-5"/>'), x: P('<path d="M18 6 6 18M6 6l12 12"/>'), menu: P('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  out: P('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'), clock: P('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  phone: P('<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>'), desktop: P('<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>'),
  upload: P('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>'), download: P('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>'), refresh: P('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>'),
  booked: P('<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M9 15l2 2 4-4"/>'),
  before: P('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3"/>'),
  after: P('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/>'),
  cancelled: P('<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M10 14l4 4M14 14l-4 4"/>'),
  dna: P('<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 8-5.7M16 16l5 5M21 16l-5 5"/>'),
  lapsed: P('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>'),
  paid: P('<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>'),
  receipt: P('<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>'),
  birthday: P('<path d="M4 21V12h16v9M2 21h20M4 16c2 1.5 4 1.5 6 0s4-1.5 6 0 2 1 4 0M12 12V8M12 5.5c.8-.7.8-1.8 0-2.5-.8.7-.8 1.8 0 2.5z"/>'),
  score: P('<rect x="2" y="8" width="5" height="8" rx="1"/><rect x="9.5" y="8" width="5" height="8" rx="1"/><rect x="17" y="8" width="5" height="8" rx="1"/>'),
  form: P('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="m9 15 2 2 4-4"/>'),
  feedback: P('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>'),
};
const TCOL = { booked: ["#E6F0EA", "#2E6450"], before: ["#E5EEF8", "#2F5E8C"], after: ["#FCF4D7", "#7A5600"], cancelled: ["#FBE6EC", "#B81E4E"], dna: ["#FDECDD", "#A64B08"], lapsed: ["#F1ECF8", "#5B3F86"], paid: ["#DFF3F1", "#13706A"], birthday: ["#FDE8F3", "#A2306E"] };
const triIcon = (t) => `<span class="ic" style="background:${TCOL[t]?.[0]};color:${TCOL[t]?.[1]}">${I[t] || I.messages}</span>`;

/* ---------- api ---------- */
/* ---------- the pass from Flow Forms (framed only) ---------- */
// The page that frames us is asked for a pass; it answers with a message. Once the server has told
// us where Flow Forms lives, a pass is only taken from there.
const pass = { waiting: [], origin: "" };
function askForPass() {
  // Asked again every second: Flow Forms' page may not be listening yet when this one has loaded.
  const ask = () => window.parent.postMessage({ flowMessenger: "pass" }, "*"); // says nothing secret
  return new Promise((ok) => {
    const done = (got) => { clearInterval(again); clearTimeout(giveUp); pass.waiting = pass.waiting.filter((x) => x !== w); ok(got); };
    const w = { ok: done }, again = setInterval(ask, 1000), giveUp = setTimeout(() => done(false), 20000);
    pass.waiting.push(w); ask();
  });
}
if (EMBED) window.addEventListener("message", (e) => {
  if (e.source !== window.parent || (pass.origin && e.origin !== pass.origin)) return;
  // Flow Forms' answer to "Use my Flow Forms branding": what it handed over, or why not.
  if (e.data && typeof e.data === "object" && "flowMessengerBrand" in e.data && pass.brand) { const done = pass.brand; pass.brand = null; done(e.data.flowMessengerBrand); return; }
  const got = e.data && typeof e.data === "object" ? e.data.flowMessengerPass : null;
  if (typeof got !== "string" || !/^fl1\.[\w-]+\.[\w-]+$/.test(got)) return;
  S.secret = got;
  const waiting = pass.waiting; pass.waiting = [];
  waiting.forEach((w) => w.ok(true));
});

async function api(action, { method = "GET", params = {}, body } = {}, again = true) {
  const qs = new URLSearchParams({ ...(action ? { action } : {}), ...params }).toString();
  const r = await fetch(`/api/clinics${qs ? "?" + qs : ""}`, {
    method, headers: { Authorization: `Bearer ${S.secret}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  // A pass lasts an hour; Flow Forms gives a new one when asked, and the request is made again.
  if (r.status === 401 && EMBED && again && await askForPass()) return api(action, { method, params, body }, false);
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { error: t.slice(0, 200) || `Error ${r.status}` }; }
  if (r.status === 401) { signOut(j.error || "Please sign in again."); throw new Error("signed out"); }
  if (!r.ok) { const e = new Error(j.error || `Error ${r.status}`); e.status = r.status; e.body = j; throw e; }
  return j;
}
const post = (action, body = {}) => api(action, { method: "POST", body: { id: S.cid, ...body } });

let toastT;
function toast(msg, bad) {
  $(".toast")?.remove();
  const d = document.createElement("div");
  d.className = "toast" + (bad ? " bad" : ""); d.textContent = msg; document.body.append(d);
  clearTimeout(toastT); toastT = setTimeout(() => d.remove(), bad ? 6000 : 3500);
}
const fail = (e) => { if (e.message !== "signed out") toast(e.message, true); };

/* ---------- time ---------- */
const dayOf = (d, z = tz()) => new Intl.DateTimeFormat("en-CA", { timeZone: z, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const addDays = (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function when(iso) {
  if (!iso) return "";
  const d = new Date(iso), z = tz();
  const today = dayOf(new Date(), z), day = dayOf(d, z);
  const time = new Intl.DateTimeFormat("en-NZ", { timeZone: z, hour: "numeric", minute: "2-digit", hour12: true }).format(d).replace(/\s/g, "").toLowerCase();
  if (day === today) return `Today ${time}`;
  if (day === addDays(today, -1)) return `Yesterday ${time}`;
  if (day === addDays(today, 1)) return `Tomorrow ${time}`;
  return new Intl.DateTimeFormat("en-NZ", { timeZone: z, day: "numeric", month: "short", ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) }).format(d) + ` ${time}`;
}
const shortDay = (day) => new Intl.DateTimeFormat("en-NZ", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(day + "T12:00:00Z"));
const hr = (h) => `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;
const pct = (a, b) => (b ? Math.round((100 * a) / b) + "%" : "—");
const money = (n, sym = "$") => `${Number(n) < 0 ? "-" : ""}${sym}${Math.abs(Number(n) || 0).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* ---------- boot / sign in ---------- */
function gate(msg = "") {
  if (EMBED) { $("#root").innerHTML = `<div class="gate"><div class="card stack"><p>${esc(msg && msg !== "Please sign in again." ? msg : "Messenger couldn't open. Reload the page, or sign in to Flow Forms again.")}</p></div></div>`; return; }
  $("#root").innerHTML = `<div class="gate"><form class="card stack" data-form="signin">
    <div class="brand"><span class="mark">${I.logo}</span><span><b>Flow Messenger</b></span></div>
    <label class="f"><span>Admin password</span><input type="password" name="secret" autocomplete="current-password" autofocus required></label>
    <button type="submit">Sign in</button><a class="small" href="/">Explore Flow Messenger</a><p class="small err">${esc(msg)}</p></form></div>`;
}
function signOut(msg) { S.secret = ""; keep.del(sessionStorage, "fm_secret"); S.dirty = false; gate(msg); }

async function boot() {
  const f = $("#uifont"); if (f) f.media = "all";
  if (EMBED) { document.body.classList.add("embed"); if (!S.secret && !(await askForPass())) return gate(); }
  if (!S.secret) return gate();
  try {
    const d = await api("");
    S.meta = d.meta; S.clinics = d.clinics;
    if (EMBED) pass.origin = d.meta.flow?.origin || location.origin; // no pass from anywhere else from here on
    const saved = keep.get(localStorage, "fm_clinic");
    S.cid = (S.clinics.find((c) => String(c.id) === saved) || S.clinics[0])?.id ?? null;
    shell();
    route();
  } catch (e) { if (e.message !== "signed out") gate(e.message); }
}

/* ---------- shell + router ---------- */
// Newsletters (owner, 9 Dec: "lets work on the email part first"): the marketing drafts, now sent
// to their group from Messenger's own copy of the clinic's patients. The old Marketing page (switched
// off 8 Dec because counting a group read the whole of Cliniko) leads here.
const PAGES = [["overview", "Overview"], ["messages", "Messages"], ["newsletters", "Newsletters"], ["branding", "Branding"], ["activity", "Activity"], ["feedback", "Feedback"], ["settings", "Settings"]];
function shell() {
  // Framed: Flow Forms' own menu has Messages, Activity and the rest, so there is no menu here.
  if (EMBED) { $("#root").innerHTML = `<div class="shell"><main class="main" id="page"></main></div>`; return; }
  $("#root").innerHTML = `<div class="shell">
    <button class="burger" data-act="menu" aria-label="Menu">${I.menu}</button>
    <aside class="side">
      <div class="brand"><span class="mark">${I.logo}</span><span><b>Flow Messenger</b><small>Patient emails from Cliniko</small></span></div>
      <label class="clinicpick" ${S.clinics.length ? "" : "hidden"}><span>Clinic</span><select data-act="clinic">${S.clinics.map((c) => `<option value="${c.id}"${String(c.id) === String(S.cid) ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
      <nav class="nav" id="nav" aria-label="App navigation">${PAGES.map(([k, l]) => `<a href="#/${k}" data-nav="${k}">${I[k]}${l}</a>`).join("")}</nav>
      <div class="grow"></div>
      <div class="foot nav"><a href="#/add" data-nav="add">${I.plus}Add a clinic</a><a href="#" data-act="signout">${I.out}Sign out</a></div>
    </aside>
    <main class="main" id="page"></main></div>`;
}
function setNav(k) {
  $$("#nav a, .foot a[data-nav]").forEach((a) => {
    if (a.dataset.nav === k) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.body.classList.remove("menu-open");
}

function route() {
  const h = location.hash.replace(/^#\/?/, "") || "overview";
  if (S.dirty && S.route && h !== S.route && !confirm("You have changes that aren't saved. Leave without saving?")) {
    history.replaceState(null, "", "#/" + S.route); return;
  }
  S.dirty = false; S.route = h;
  const [page, sub] = h.split("/");
  if (page === "marketing") { location.hash = "#/newsletters" + (sub ? "/" + sub : ""); return; }
  if (EMBED && (page === "add" || !clinic())) { if (!clinic()) return gate(); location.hash = "#/overview"; return; }
  if (!clinic() && page !== "add") { location.hash = "#/add"; return; }
  setNav(page);
  // Flow Forms lights up its menu for the page shown here (a link in a banner can change it), and
  // keeps its frame where this is (hash), so a link to one message or one newsletter isn't cut back
  // to the bare page. Ids only, never anything about a patient.
  if (EMBED) window.parent.postMessage({ flowMessenger: "page", page, hash: h }, "*");
  const run = { overview, messages: sub ? () => editor(sub) : messages, newsletters: sub ? () => editor(sub, true) : newsletters, branding, activity: () => activity(sub), feedback, settings, add: addClinic }[page] || overview;
  window.scrollTo(0, 0);
  run();
}
window.addEventListener("hashchange", route);
window.addEventListener("beforeunload", (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });

const pageHead = (title, sub, acts = "") => `<div class="top"><div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}</div><div class="acts">${acts}</div></div>`;
function banners() {
  const c = clinic(), s = c.settings, out = [];
  if (S.meta.dryRun) out.push(`<div class="banner info">${I.alert}<div><b>Dry run is on.</b> Nothing is really emailed while <code>MESSENGER_DRY_RUN</code> is 1 — the log shows what would have gone.</div></div>`);
  if (s.mode !== "live") out.push(`<div class="banner">${I.alert}<div><b>Test mode.</b> Every email goes to ${s.testEmail ? esc(s.testEmail) : "<b>no address yet</b>"}, not to patients. Switch to live in <a href="#/settings">Settings</a> when you're happy.</div></div>`);
  if (!c.active) out.push(`<div class="banner">${I.stop}<div><b>${EMBED && s.mode !== "live" ? "Nothing is being sent yet." : "Sending is paused for this clinic."}</b> ${EMBED && s.mode !== "live" ? `Look over your messages first, then tick "Sending is on" in <a href="#/settings">Settings</a>. While you're in test mode, an email for every booking, reminder and follow-up then comes to you instead of the patient.` : `Turn it back on in <a href="#/settings">Settings</a>.`}</div></div>`);
  return out.join("");
}
const page = (html) => { $("#page").innerHTML = html; };

/* ---------- loaders ---------- */
async function loadLists(force) {
  if (S.lists && !force) return S.lists;
  try { S.lists = await api("lists", { params: { id: S.cid } }); } catch (e) { S.lists = { types: [], practitioners: [], locations: [], error: e.message }; }
  return S.lists;
}
async function loadAssets(force) {
  if (S.assets && !force) return S.assets;
  S.assets = (await api("assets", { params: { id: S.cid } })).assets;
  return S.assets;
}
const names = () => Object.fromEntries((S.lists?.types || []).map((t) => [t.id, t.name]));
async function refreshClinic(c) {
  const i = S.clinics.findIndex((x) => String(x.id) === String(c.id));
  if (i >= 0) S.clinics[i] = c; else S.clinics.push(c);
}

/* ---------- overview ---------- */
function setupCard(c) {
  const s = c.settings;
  const replyInbox = s.sender.replyTo || s.brand.email;
  const confirmation = s.messages.find((m) => m.id === "confirmation");
  const receipt = s.messages.find((m) => m.id === "receipt");
  const messageLink = (message) => message ? `#/messages/${encodeURIComponent(message.id)}` : "#/messages";
  return `<div class="card setup-card">
    <div class="ch"><h2>${s.mode === "live" ? "Email setup" : "Test before going live"}</h2><a class="small" href="/"${EMBED ? ' target="_blank" rel="noopener"' : ""}>Product overview</a></div>
    <div class="email-setup">
      <a href="#/settings"><b>${s.testEmail ? "Check your test address" : "Set a test address"}</b><span>${s.testEmail ? esc(s.testEmail) : "Choose an inbox you can check."}</span></a>
      <a href="${messageLink(confirmation)}"><b>Test a booking email</b><span>Check the wording and timing, then select Send me a test.</span></a>
      <a href="${messageLink(receipt)}"><b>Test a receipt</b><span>${receipt?.options?.pdf ? "Send a sample and check the attached PDF." : "Review the receipt and turn on the PDF option if you want an attachment."}</span></a>
    </div>
    <div class="setup-links"><a href="#/branding">Customise branding</a><a href="#/activity" data-status="tests">View test sends</a><a href="#/settings">${replyInbox ? `Replies go to ${esc(replyInbox)}` : "Set the clinic reply inbox"}</a></div>
  </div>`;
}
async function overview() {
  const c = clinic();
  const clinicId = c.id;
  const current = () => S.route === "overview" && S.cid === clinicId;
  page(pageHead("Overview", `Patient emails for ${esc(c.name)}`, seg("days", [[7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "Year"]], S.days))
    + banners() + setupCard(c) + `<div id="ov"><div class="card empty">Loading activity…</div></div>`);
  try {
    const dashboard = await api("dashboard", { params: { id: clinicId, days: S.days } });
    if (!current() || !$("#ov")) return;
    S.dash = dashboard;
  } catch (e) {
    if (current() && $("#ov")) $("#ov").innerHTML = `<div class="card err">${esc(e.message)}</div>`;
    return;
  }
  const d = S.dash, t = d.totals, s = c.settings;
  const msgName = (k) => s.messages.find((m) => m.id === k)?.name || (k === "draft" ? "Draft (test)" : k);
  const kpi = (icon, label, v, sub) => `<div class="kpi"><div class="l"><i>${I[icon]}</i>${label}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
  const top1 = d.skippedReasons[0];
  $("#ov").innerHTML = `
    <div class="kpis">
      ${kpi("send", "Emails sent", t.sent, t.test_sent ? `${t.test_sent} went to the test address` : `in the last ${S.days === 365 ? "year" : S.days + " days"}`)}
      ${kpi("eye", "Opened", pct(t.opened, t.sent), `${t.opened} of ${t.sent} opened`)}
      ${kpi("click", "Clicked", pct(t.clicked, t.sent), `${t.clicked} clicked a link`)}
      ${kpi("clock", "Coming up", d.pending, "scheduled to send")}
      ${kpi("stop", "Not sent", t.skipped, top1 ? esc(top1.reason) : "nothing held back")}
    </div>
    <div class="cols">
      <div class="card"><div class="ch"><h2>Emails per ${S.days > 90 ? "week" : "day"}</h2><div class="legend"><span><b style="background:#CFE2D6"></b>Sent</span><span><b style="background:var(--accent)"></b>Opened</span></div></div>${chart(d.daily)}
        <p class="hint" style="margin-top:12px">Opens are an estimate: some mail apps load pictures by themselves and count as opened, others block them.</p></div>
      <div class="card"><div class="ch"><h2>Coming up</h2><a class="small" href="#/activity" data-status="scheduled">See all</a></div>
        ${d.upcoming.length ? `<div class="list">${d.upcoming.map((u) => `<div class="li"><div class="t"><b>${esc([u.first_name, u.last_name].filter(Boolean).join(" ") || "Patient")}</b><div>${esc(msgName(u.kind))}${u.when ? " · visit " + esc(u.when) : ""}</div></div><span class="pill pending">${esc(when(u.send_at))}</span></div>`).join("")}</div>` : `<p class="empty">Nothing scheduled right now.</p>`}
      </div>
    </div>
    <div class="card"><div class="ch"><h2>By message</h2><a class="small" href="#/messages">Edit messages</a></div>
      ${d.byKind.length ? `<div class="tbl"><table><thead><tr><th>Message</th><th class="num">Sent</th><th>Opened</th><th>Clicked</th><th class="num">Not sent</th><th class="hide-sm">Last sent</th></tr></thead><tbody>
        ${d.byKind.sort((a, b) => b.sent - a.sent).map((r) => `<tr><td><b>${esc(msgName(r.kind))}</b></td><td class="num">${r.sent}</td>
          <td>${pct(r.opened, r.sent)}<div class="bar"><i style="width:${r.sent ? (100 * r.opened) / r.sent : 0}%"></i></div></td>
          <td>${pct(r.clicked, r.sent)}<div class="bar"><i style="width:${r.sent ? (100 * r.clicked) / r.sent : 0}%"></i></div></td>
          <td class="num">${r.skipped}</td><td class="hide-sm muted">${r.last_sent ? esc(when(r.last_sent)) : "—"}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="empty">No emails yet in this period. Messages send by themselves as patients book — or open a message and send yourself a test.</p>`}
    </div>
    ${feedbackCard(d.feedback, s)}
    ${d.skippedReasons.length ? `<div class="card"><h2>Why some weren't sent</h2><div class="list">${d.skippedReasons.map((r) => `<div class="li"><div class="t">${esc(r.reason || "No reason recorded")}</div><span class="pill skipped">${r.n}</span></div>`).join("")}</div>
      <p class="hint" style="margin-top:10px">This is Flow Messenger doing its job: a visit that was cancelled or moved, or a patient who has already rebooked, doesn't get the email.</p></div>` : ""}
    ${t.bounced || t.unsubscribed || t.complained ? `<div class="card"><h2>Addresses that stopped</h2><p class="muted">${plural(t.bounced, "email")} bounced, ${plural(t.unsubscribed, "patient")} unsubscribed${t.complained ? `, ${t.complained} marked as spam` : ""}. They're on the list in <a href="#/settings">Settings</a>.</p></div>` : ""}`;
}
// Patient feedback in one card: the score, how many answered, and how they split.
function npsBlock(f) {
  if (!f || !f.responses) return `<p class="empty">${f?.asked ? `Asked ${plural(f.asked, "patient")}: no answers yet in this period.` : "No answers yet in this period."}</p>`;
  const w = (n) => (100 * n) / f.responses;
  return `<div class="nps"><div class="nps-n"><b>${f.score > 0 ? "+" : ""}${f.score}</b><span>Net Promoter Score</span></div>
    <div class="nps-r"><div class="nps-bar"><i class="p" style="width:${w(f.promoters)}%"></i><i class="m" style="width:${w(f.passives)}%"></i><i class="d" style="width:${w(f.detractors)}%"></i></div>
      <div class="nps-leg"><span><b class="p"></b>${f.promoters} gave 9–10</span><span><b class="m"></b>${f.passives} gave 7–8</span><span><b class="d"></b>${f.detractors} gave 0–6</span></div>
      <p class="hint">${plural(f.responses, "answer")}${f.asked ? ` from ${plural(f.asked, "email")}` : ""} · average ${f.average} out of 10. The score is the % who gave 9 or 10 less the % who gave 0 to 6, from −100 to +100.</p></div></div>`;
}
function feedbackCard(f, s) {
  const msg = s.messages.find((m) => m.content.blocks.some((b) => b.t === "score"));
  if (!f?.responses && !f?.asked && !msg?.on) return "";
  return `<div class="card"><div class="ch"><h2>Patient feedback</h2><a class="small" href="#/feedback">See every answer</a></div>${npsBlock(f)}</div>`;
}
function chart(daily) {
  const map = new Map(daily.map((r) => [r.d, r]));
  const today = dayOf(new Date());
  let bars = [];
  for (let i = S.days - 1; i >= 0; i--) { const d = addDays(today, -i); bars.push({ d, sent: map.get(d)?.sent || 0, opened: map.get(d)?.opened || 0 }); }
  if (S.days > 90) {
    const w = [];
    for (let i = 0; i < bars.length; i += 7) { const g = bars.slice(i, i + 7); w.push({ d: g[0].d, sent: g.reduce((a, b) => a + b.sent, 0), opened: g.reduce((a, b) => a + b.opened, 0) }); }
    bars = w;
  }
  const max = Math.max(1, ...bars.map((b) => b.sent));
  if (!bars.some((b) => b.sent)) return `<p class="empty">No emails sent in this period yet.</p>`;
  return `<div class="chart">${bars.map((b) => `<div class="c" title="${esc(shortDay(b.d))}: ${b.sent} sent, ${b.opened} opened"><div class="b" style="height:${(100 * b.sent) / max}%"><div class="o" style="height:${b.sent ? (100 * b.opened) / b.sent : 0}%"></div></div></div>`).join("")}</div>
    <div class="axis"><span>${esc(shortDay(bars[0].d))}</span><span>${esc(shortDay(bars[Math.floor(bars.length / 2)].d))}</span><span>${S.days > 90 ? "this week" : "today"}</span></div>`;
}

/* ---------- messages list ---------- */
const GROUPS = [["Around appointments", ["booked", "before", "after"]], ["When plans change", ["cancelled", "dna"]], ["Keeping in touch", ["lapsed", "birthday"]], ["Payments", ["paid"]]];
async function messages() {
  const c = clinic(), list = c.settings.messages.filter((message) => message.trigger !== "campaign");
  const menu = `<div class="menu"><button data-act="newmenu">${I.plus}New message</button><div class="pop" hidden id="newpop">
    ${Object.entries(S.meta.triggers).filter(([k]) => k !== "campaign").map(([k, v]) => `<button data-act="new" data-trigger="${k}">${triIcon(k).replace('class="ic"', 'class="ic" style="width:30px;height:30px"')}<span>${esc(v.label)}</span></button>`).join("")}</div></div>`;
  const io = `<button class="ghost" data-act="export" title="Save every message, the branding and the location details as a file">${I.download}Export</button>
    <label class="btn ghost" title="Load messages from a file exported from Flow Messenger">${I.upload}Import<input type="file" accept="application/json,.json" data-import="1" hidden></label>`;
  page(pageHead("Messages", "The emails Flow Messenger sends by itself, and when. Switch them on and off, or open one to change who gets it and what it says.", io + menu) + banners() + `<div id="imp"></div><div class="message-summary"><span><b>${list.filter(m=>m.on).length}</b> active</span><span><b>${list.filter(m=>!m.on).length}</b> inactive</span></div><div id="ml"></div>`);
  drawImport();
  if (!S.dash) api("dashboard", { params: { id: S.cid, days: 30 } }).then((d) => { S.dash = d; drawList(); }).catch(() => {});
  drawList();
  function drawList() {
    const stats = Object.fromEntries((S.dash?.byKind || []).map((r) => [r.kind, r]));
    $("#ml").innerHTML = GROUPS.map(([g, trig]) => {
      const rows = list.filter((m) => trig.includes(m.trigger));
      if (!rows.length) return "";
      return `<h2 style="margin:22px 0 10px">${g}</h2><div class="msgs">${rows.map((m) => {
        const st = stats[m.id];
        return `<div class="mrow${m.on ? "" : " off"}">${triIcon(m.trigger)}
          <div class="t"><b>${esc(m.name)}</b><div>${esc(m.summary)}</div></div>
          <div class="st hide-sm">${st && st.sent ? `${st.sent} sent · ${pct(st.opened, st.sent)} opened<div class="faint small">last 30 days</div>` : m.on ? `None sent<div class="faint small">in the last 30 days</div>` : "Off"}</div>
          <label class="sw" title="${m.on ? "On — click to switch off" : "Off — click to switch on"}"><input type="checkbox" data-act="toggle" data-mid="${esc(m.id)}"${m.on ? " checked" : ""} aria-label="Send ${esc(m.name)}"><i></i></label>
          <a class="btn ghost" href="#/messages/${encodeURIComponent(m.id)}">Edit</a></div>`;
      }).join("")}</div>`;
    }).join("");
  }
}

/* ---------- newsletters ---------- */
// Owner, 9 Dec (Ralf at City Osteopaths wants to leave Mailchimp): a newsletter or special offer
// goes to its group straight from here. The group is counted from Messenger's own copy of the
// clinic's patients (src/patient-sync.js), so a count is one database query rather than a walk
// through every patient in Cliniko, which is what made the old Marketing page too slow.
const N = { copy: null, list: [], counts: {}, max: 50000, stepping: false, poll: null };
const nfmt = (n) => Number(n || 0).toLocaleString("en-NZ");
const patients = (n) => `${nfmt(n)} ${n === 1 ? "patient" : "patients"}`;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

function newsletters() {
  const actions = `<button class="ghost" data-act="newcampaign" data-format="offer">${I.plus}Special offer</button><button data-act="newcampaign" data-format="newsletter">${I.plus}Newsletter</button>`;
  page(pageHead("Newsletters", "Send a newsletter or special offer to the patients who take marketing emails.", actions) + banners()
    + `<div id="news">${N.copy && N.cid === S.cid ? newsHtml() : '<p class="empty">Loading…</p>'}</div>`);
  loadNews();
}
async function loadNews() {
  const cid = S.cid;
  try {
    const d = await api("newsletters", { params: { id: cid } });
    if (cid !== S.cid) return;
    if (N.cid !== cid) N.counts = {};
    Object.assign(N, { cid, copy: d.copy, list: d.newsletters, max: d.max });
  } catch (e) {
    if (e.message !== "signed out" && S.route === "newsletters" && $("#news")) $("#news").innerHTML = `<p class="err">${esc(e.message)}</p>`;
    return;
  }
  if (S.route !== "newsletters" || !$("#news")) return;
  $("#news").innerHTML = newsHtml();
  if (N.copy.on && !N.copy.ready) stepPatientCopy();
  if (N.copy.ready) countDrafts();
  // While one is sending, look again every few seconds.
  clearTimeout(N.poll);
  if (N.list.some((n) => n.status === "sending")) N.poll = setTimeout(() => { if (S.route === "newsletters" && !document.hidden) loadNews(); }, 6000);
}
const newsHtml = () => `<div class="card" id="news-copy">${copyHtml()}</div>${draftsHtml()}${sentHtml()}`;

function copyHtml() {
  const k = N.copy || { on: false };
  const what = `<p class="hint">It keeps each patient's name, email, date of birth, gender, suburb and city, concession type, your own tick-box fields and whether they take marketing emails, plus when and with whom they've had appointments over the last two years. Never their notes. It stays private to this clinic, and turning it off deletes it.</p>`;
  if (!k.on) return `<h2>Your patient list</h2>
    <p>To count and send to a group, Messenger keeps its own copy of your patient list from Cliniko. Counting a group then takes a second, however big the clinic.</p>${what}
    <div class="inline"><button data-act="copystart">${I.refresh}Copy my patient list</button></div>`;
  const err = k.error ? `<p class="err">Cliniko said: ${esc(k.error)}. It tries again by itself.</p>` : "";
  if (!k.ready) {
    const pct = k.total ? Math.min(100, Math.round((k.read / k.total) * 100)) : 0;
    const of = k.total ? ` of ${nfmt(k.total)}` : "";
    return `<h2>Your patient list</h2>
      <p><b>Copying from Cliniko.</b> Step ${k.phase === "visits" ? 2 : 1} of 2: ${k.phase === "visits" ? "appointments" : "patients"}, ${nfmt(k.read)}${of} so far.</p>
      <div class="bar news-bar"><i style="width:${pct}%"></i></div>${err}
      <p class="hint">Cliniko lets Messenger read about 9,000 records a minute, so a big clinic's first copy takes a while. Keep this page open to speed it up; it also carries on by itself every few minutes.</p>
      <div class="inline"><button class="quiet" data-act="copystop">Stop copying</button></div>`;
  }
  return `<h2>Your patient list</h2>
    <p><b>Ready.</b> ${patients(k.patients)}, ${nfmt(k.emails)} with an email address, ${nfmt(k.marketing)} who take marketing emails.</p>${err}
    <p class="hint">Kept up to date from Cliniko every few minutes${k.updatedAt ? ` (last checked ${esc(when(k.updatedAt))})` : ""}. A patient who stops taking marketing emails in Cliniko is left out from then on.</p>
    <details class="news-what"><summary>What's in the copy</summary>${what}<div class="inline"><button class="quiet" data-act="copystop">Stop keeping a copy</button></div></details>`;
}

// Why Send can't be pressed right now (nothing when it can).
function sendBlock() {
  const c = clinic(), s = c.settings;
  if (!N.copy?.ready) return "Once your patient list is copied, each draft shows how many patients it would go to and can be sent.";
  if (s.mode !== "live") return "Test mode is on, so a newsletter can't go to patients yet. Open a draft and use Send me a test to see it in your inbox.";
  if (!c.active) return "Sending is switched off for this clinic (Settings → Sending is on).";
  const busy = N.list.find((n) => n.status === "sending");
  if (busy) return `“${esc(busy.name || "A newsletter")}” is still sending. Send the next one when it has finished.`;
  return "";
}
function draftCount(id) {
  if (!N.copy?.ready) return "";
  const n = N.counts[id];
  return n == null ? `<span class="muted">Counting…</span>` : n === false ? `<span class="muted">Couldn't count</span>` : patients(n);
}
function draftsHtml() {
  const drafts = clinic().settings.messages.filter((m) => m.trigger === "campaign");
  const block = sendBlock();
  return `<div class="card"><h2>Drafts</h2>${block ? `<p class="hint news-why">${block}</p>` : ""}
    ${drafts.length ? `<div class="list">${drafts.map((d) => `<div class="li news-draft"><div class="t"><b>${esc(d.name)}</b><div>${esc(d.content.subject)}</div><div class="aud-for"><span>For</span> ${esc(d.summary || "Everyone who takes marketing emails")}</div></div>
      <div class="news-n" data-nc="${esc(d.id)}">${draftCount(d.id)}</div>
      <div class="inline"><a class="btn ghost" href="#/newsletters/${encodeURIComponent(d.id)}">Edit</a><button data-act="newssend" data-id="${esc(d.id)}"${block ? " disabled" : ""}>${I.send}Send</button></div></div>`).join("")}</div>`
      : '<p class="empty">No drafts yet. Start with a newsletter or a special offer.</p>'}</div>`;
}
function sentHtml() {
  if (!N.list.length) return "";
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "0%");
  return `<div class="card"><h2>Sent</h2><div class="list">${N.list.map((n) => {
    const pill = n.status === "sending" ? `<span class="pill pending">Sending</span>` : n.status === "stopped" ? `<span class="pill skipped">Stopped</span>` : `<span class="pill sent">Sent</span>`;
    const progress = [`${nfmt(n.sent)} of ${nfmt(n.total)} sent`, n.pending ? `${nfmt(n.pending)} still to go` : "", n.skipped ? `${nfmt(n.skipped)} left out` : "", n.failed ? `${nfmt(n.failed)} failed` : ""].filter(Boolean).join(" · ");
    const stats = n.sent ? [`<span><b>${pct(n.opened, n.sent)}</b> opened</span>`, `<span><b>${nfmt(n.clicked)}</b> clicked</span>`, `<span><b>${nfmt(n.unsubscribed)}</b> unsubscribed</span>`, n.bounced ? `<span><b>${nfmt(n.bounced)}</b> bounced</span>` : "", n.complained ? `<span><b>${nfmt(n.complained)}</b> marked as spam</span>` : ""].filter(Boolean).join("") : "";
    return `<div class="li news-sent"><div class="t"><b>${esc(n.name || n.subject)}</b> ${pill}<div>${esc(n.subject)}</div>
        <div>${esc(when(n.created_at))} · ${esc(n.summary || "Everyone who takes marketing emails")}${n.from_email ? ` · from ${esc(n.from_email)}` : ""}</div>
        ${n.from_note ? `<div class="warnline">${esc(n.from_note)}</div>` : ""}
        <div>${progress}${n.status === "stopped" && n.reason ? ` · ${esc(n.reason)}` : ""}</div>
        ${n.status === "sending" ? `<div class="bar news-bar"><i style="width:${pct(n.sent + n.skipped + n.failed, n.total)}"></i></div>` : ""}
        ${stats ? `<div class="news-stats">${stats}</div>` : ""}</div>
      <div class="inline">${n.status === "sending" ? `<button class="danger" data-act="newsstop" data-id="${esc(n.id)}">${I.stop}Stop</button>` : ""}<a class="btn ghost" href="#/activity/n${esc(n.id)}">Each email</a></div></div>`;
  }).join("")}</div><p class="hint">Opened is the share of sent emails opened (some mail apps open every email they receive, so treat it as a guide).</p></div>`;
}

// The first copy, stepped along while this page is open (the cron carries it on when it isn't).
async function stepPatientCopy() {
  if (N.stepping) return;
  N.stepping = true;
  const cid = S.cid;
  try {
    while (S.route === "newsletters" && S.cid === cid && N.copy?.on && !N.copy.ready) {
      const d = await post("patient-copy-step");
      if (S.cid !== cid) break;
      N.copy = d.copy;
      if (S.route !== "newsletters" || !$("#news-copy")) break;
      if (N.copy.ready) { $("#news").innerHTML = newsHtml(); countDrafts(); break; }
      $("#news-copy").innerHTML = copyHtml();
      await wait(d.busy ? 15000 : d.error ? 30000 : Math.max(Math.min(d.waitMs || 0, 60000), 1500) + 300);
    }
  } catch (e) {
    if (e.message !== "signed out" && $("#news-copy")) $("#news-copy").insertAdjacentHTML("beforeend", `<p class="err">${esc(e.message)}</p>`);
  } finally { N.stepping = false; }
}
async function countDrafts() {
  const cid = S.cid;
  for (const d of clinic().settings.messages.filter((m) => m.trigger === "campaign")) {
    try { const r = await post("newsletter-count", { draftId: d.id }); if (S.cid !== cid) return; N.counts[d.id] = r.ready ? r.count : false; }
    catch (e) { if (e.message === "signed out") return; N.counts[d.id] = false; }
    const el = $$("[data-nc]").find((x) => x.dataset.nc === d.id);
    if (el) el.innerHTML = draftCount(d.id);
  }
}

// The draft's group, counted as it stands on screen (audience tab of the editor).
let cntT, cntSeq = 0;
function scheduleCount(ms = 700) {
  clearTimeout(cntT);
  if (!$("#campaign-size")) return;
  cntT = setTimeout(runCount, ms);
}
async function runCount() {
  const out = $("#campaign-size");
  if (!out || !S.edit) return;
  const seq = ++cntSeq;
  out.className = "aud-result busy"; out.textContent = "Counting…";
  try {
    const r = await post("newsletter-count", { rule: S.edit });
    if (seq !== cntSeq || !out.isConnected) return;
    out.className = "aud-result";
    if (!r.ready) {
      const k = r.copy || {};
      out.innerHTML = k.on
        ? `<p>Messenger is still copying your patient list from Cliniko, so it can't count yet. <a href="#/newsletters">See how far it's got</a>.</p>`
        : `<p>To count this group, Messenger needs its own copy of your patient list. <a href="#/newsletters">Set it up on the Newsletters page</a>.</p>`;
      return;
    }
    out.innerHTML = `<div class="n"><b>${nfmt(r.count)}</b><span>${r.count === 1 ? "patient" : "patients"} would get this email</span></div>
      <p>Out of ${nfmt(r.canEmail)} who take marketing emails. Counted by email address, so a family sharing one counts once.${r.count > N.max ? ` That's more than one newsletter can go to (${nfmt(N.max)}): narrow the group.` : ""}</p>`;
  } catch (e) {
    if (seq === cntSeq && out.isConnected && e.message !== "signed out") { out.className = "aud-result bad"; out.textContent = e.message; }
  }
}

/* ---------- import / export ---------- */
const EXPORT_APP = "flow-messenger";
function exportFile() {
  const c = clinic(), s = c.settings;
  const strip = (m) => { const { builtin, summary, ...rest } = m; return rest; };
  const file = { app: EXPORT_APP, version: 1, exportedAt: new Date().toISOString(), clinic: c.name,
    messages: s.messages.map(strip), brand: s.brand, locations: s.locations, practitioners: s.practitioners };
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = `${(c.name || "clinic").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-messages.json`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Saved a copy of your messages");
}
async function readImport(file) {
  let f;
  try { f = JSON.parse(await file.text()); } catch { throw new Error("That file isn't a Flow Messenger export (it couldn't be read)."); }
  if (!f || f.app !== EXPORT_APP || !Array.isArray(f.messages)) throw new Error("That file isn't a Flow Messenger export.");
  if (Number(f.version) > 1) throw new Error("That file is from a newer Flow Messenger. Update this one first.");
  S.imp = { name: file.name, f, use: { messages: true, brand: !!f.brand, places: !!(f.locations || f.practitioners) } };
  if (!S.lists) loadLists().then(drawImport).catch(() => {});
  drawImport();
}
function drawImport() {
  const box = $("#imp"); if (!box) return;
  const x = S.imp; if (!x) { box.innerHTML = ""; return; }
  const f = x.f, L = S.lists, have = (list, id) => !L || (L[list] || []).some((y) => String(y.id) === String(id));
  const locIds = Object.keys(f.locations || {}), pracIds = Object.keys(f.practitioners || {});
  const missing = [...locIds.filter((id) => !have("locations", id)), ...pracIds.filter((id) => !have("practitioners", id))].length;
  const refs = f.messages.filter((m) => [...(m.who?.locations || []).map((id) => ["locations", id]), ...(m.who?.practitioners || []).map((id) => ["practitioners", id]), ...(m.who?.types || []).map((id) => ["types", id])].some(([l, id]) => !have(l, id)));
  const on = f.messages.filter((m) => m.on);
  const tick = (k, label, hint) => `<label class="check"><input type="checkbox" data-imp="${k}"${x.use[k] ? " checked" : ""}><span>${label}<small>${hint}</small></span></label>`;
  box.innerHTML = `<div class="card" style="margin-top:16px"><h2>Import ${esc(x.name)}</h2>
    <p class="muted" style="margin:0 0 12px">${f.clinic ? `Exported from <b>${esc(f.clinic)}</b>. ` : ""}${f.messages.length} messages, ${on.length} of them switched on. Nothing changes until you press Import.</p>
    <div class="stack">
      ${tick("messages", "Messages", `Replaces every message here with the ${f.messages.length} in the file: ${esc(f.messages.slice(0, 6).map((m) => m.name).join(", "))}${f.messages.length > 6 ? " and more" : ""}.`)}
      ${f.brand ? tick("brand", "Branding", "Colours, fonts, header, contact details and links. Your logo stays as it is.") : ""}
      ${f.locations || f.practitioners ? tick("places", "Location details and booking links", `${locIds.length} location${locIds.length === 1 ? "" : "s"} and ${pracIds.length} practitioner link${pracIds.length === 1 ? "" : "s"}, added to what's here.`) : ""}
    </div>
    ${L && (missing || refs.length) ? `<div class="banner" style="margin-top:12px">${I.alert}<div>${missing ? `${missing === 1 ? "1 location or practitioner in the file isn't" : `${missing} locations or practitioners in the file aren't`} in this clinic's Cliniko, so ${missing === 1 ? "its details" : "their details"} won't be used. ` : ""}${refs.length ? `${refs.length} message${refs.length === 1 ? " is" : "s are"} limited to locations, practitioners or appointment types this clinic doesn't have (${esc(refs.slice(0, 3).map((m) => m.name).join(", "))}${refs.length > 3 ? " and more" : ""}) — check who they go to after importing.` : ""}</div></div>` : ""}
    <div class="inline" style="margin-top:14px"><button data-act="doimport"${Object.values(x.use).some(Boolean) ? "" : " disabled"}>${I.check}Import</button><button class="quiet" data-act="cancelimport">Cancel</button>
      <span class="small muted">New messages arrive as they were in the file — switched on or off. Test mode stays as it is.</span></div></div>`;
}
async function doImport() {
  const x = S.imp, f = x.f, cur = clinic().settings, out = {};
  if (x.use.messages) out.messages = f.messages;
  if (x.use.brand && f.brand) out.brand = { ...cur.brand, ...f.brand, logo: cur.brand.logo || f.brand.logo || "", logoDark: cur.brand.logoDark || f.brand.logoDark || "" };
  if (x.use.places) {
    const merge = (a = {}, b = {}) => { const o = { ...a }; for (const [id, v] of Object.entries(b)) o[id] = { ...(a[id] || {}), ...v }; return o; };
    out.locations = merge(cur.locations, f.locations); out.practitioners = merge(cur.practitioners, f.practitioners);
  }
  if (out.messages && !confirm(`Replace your ${cur.messages.length} messages with the ${f.messages.length} in ${x.name}? Anything already scheduled still goes as planned.`)) return;
  const d = await post("settings", { settings: out });
  refreshClinic(d.clinic); S.imp = null; S.dirty = false;
  toast("Imported"); messages();
}

/* ---------- message editor ---------- */
const DEF_TIMING = { booked: { delayMins: 0 }, before: { mode: "day", days: 1, hour: 10 }, after: { mode: "hours", hours: 3 }, cancelled: { delayMins: 60 }, dna: { delayMins: 120 }, lapsed: { weeks: 8, hour: 10 }, paid: { delayMins: 0 }, birthday: { hour: 9 } };
async function editor(id, campaign = false) {
  id = decodeURIComponent(id);
  const c = clinic();
  let rule;
  if (id === "new") {
    const trig = campaign ? "campaign" : S.ui.newTrigger || "booked";
    rule = (await api("starter", { params: { id: S.cid, trigger: trig, ...(campaign ? { format: S.ui.campaignFormat || "newsletter" } : {}) } }).catch(fail))?.rule;
    if (!rule) return;
    rule.isNew = true; // only asks "leave without saving?" once something has been changed
  } else rule = clone(c.settings.messages.find((m) => m.id === id) || {});
  if (!rule.id || campaign !== (rule.trigger === "campaign")) { page(pageHead("Message not found") + `<a href="#/${campaign ? "newsletters" : "messages"}">Go back</a>`); return; }
  S.edit = rule;
  S.ui = { ...S.ui, typesPick: rule.who.types.length ? rule.who.typesMode : "all", reasonPick: rule.who.reasons?.length ? "only" : "all", pracPick: rule.who.practitioners.length ? "only" : "all", locPick: rule.who.locations.length ? "only" : "all", pick: null, editorTab: "design", view: S.ui.view || "desktop", folds: {} };
  drawEditor();
  loadLists().then(() => { if (S.edit === rule) { drawEditor(); } });
  loadAssets().catch(() => {});
}
function drawEditor() {
  const r = S.edit, builtin = S.meta.builtins.some((b) => b.id === r.id);
  const focusId = document.activeElement?.id;
  const tab = S.ui.editorTab || "design";
  const campaign = r.trigger === "campaign";
  const tabs = campaign ? [["design", "Design"], ["audience", "Audience"]] : [["design","Design"],["audience","Audience"],["timing","Timing"]];
  page(`<div class="top"><div><a href="#/${campaign ? "newsletters" : "messages"}" class="small">${I.back.replace("<svg", '<svg style="width:14px;height:14px;vertical-align:-2px"')} ${campaign ? "Newsletters" : "Messages"}</a><h1 style="margin-top:6px">${esc(r.name || "Message")}</h1><p class="sub">${esc(S.meta.triggers[r.trigger].label)}${builtin ? " · built-in message" : ""}</p></div>
    ${campaign ? "" : `<div class="acts"><label class="check" style="align-items:center"><span class="sw"><input type="checkbox" data-o="edit" data-k="on"${r.on ? " checked" : ""}><i></i></span>${r.on ? "On" : "Off"}</label></div>`}</div>
    ${campaign ? `<div class="banner info">${I.alert}<div>Send me a test goes to your test inbox. When the draft is ready, save it and send it to patients from <a href="#/newsletters">Newsletters</a>.</div></div>` : banners()}
    <div class="editor"><div>
      <div class="editor-tabs" role="group" aria-label="Message configuration">${tabs.map(([key,label]) => `<button class="${tab === key ? "on" : ""}" aria-pressed="${tab === key}" data-act="editortab" data-v="${key}">${label}</button>`).join("")}</div>
      ${campaign ? (tab === "audience" ? campaignAudienceFields(r) : "") : `<div class="card" ${tab === "design" ? "hidden" : ""}>
        <div class="sec"><label class="f"><span>Name <em>only you see this</em></span><input id="e-name" data-o="edit" data-k="name" value="${esc(r.name)}" maxlength="80"></label></div>
        <div class="sec" ${tab !== "timing" ? "hidden" : ""}><h3>When it sends</h3>${whenFields(r)}</div>
        <div class="sec" ${tab !== "audience" ? "hidden" : ""}><h3>Who gets it</h3>${whoFields(r)}</div>
        <div ${tab !== "audience" ? "hidden" : ""}>${optionFields(r)}</div>
      </div>`}
      <div class="card" ${tab !== "design" ? "hidden" : ""}>
        ${campaign ? `<div class="sec"><label class="f"><span>Draft name</span><input id="e-name" data-o="edit" data-k="name" value="${esc(r.name)}" maxlength="80"></label></div>` : ""}
        ${r.trigger === "dna" ? `<div class="sec"><button class="ghost" type="button" data-act="dnafee">Add $60 policy reminder</button><p class="hint">Adds a fee reminder to this email. Use a Booking link button to offer rebooking.</p></div>` : ""}
        <div class="sec"><h3>Subject line</h3>
          <div class="stack"><label class="f"><span>Subject</span><input id="e-subject" data-o="edit" data-k="content.subject" value="${esc(r.content.subject)}" maxlength="200"></label>
          <label class="f"><span>Preview text <em>shows after the subject in most inboxes</em></span><input id="e-pre" data-o="edit" data-k="content.preheader" value="${esc(r.content.preheader)}" maxlength="200"></label>
          ${tagRow()}</div></div>
        <div class="sec"><h3>Email content</h3><div class="blocks">${r.content.blocks.map(blockCard).join("") || `<p class="muted">No content yet — add a heading and some text below.</p>`}</div>
          <div class="addblk">${[["heading", "Heading"], ["text", "Text"], ["button", "Button"], ["image", "Picture"], ["video", "Video"], ...(!campaign ? [["details", "Appointment details"]] : []), ...(r.trigger === "paid" ? [["receipt", "Receipt"]] : []), ["score", "Feedback 0–10"], ...(["booked", "before"].includes(r.trigger) && !r.content.blocks.some((b) => b.t === "form") ? [["form", "Form button"]] : []), ["divider", "Line"], ["spacer", "Space"]].map(([t, l]) => `<button data-act="addblock" data-type="${t}">${I[t]}${l}</button>`).join("")}</div></div>
      </div>
      <div class="savebar"><button data-act="save">${I.check}Save</button><button class="ghost" data-act="testsend">${I.send}Send me a test</button>
        ${builtin ? `<button class="quiet" data-act="restore">Restore the original wording</button>` : r.isNew ? "" : `<button class="danger" data-act="delete">${I.trash}Delete</button>`}
        <span class="msg" id="savemsg">${S.dirty ? "Changes not saved yet" : r.isNew ? "New message, not saved yet" : ""}</span></div>
    </div>
    ${previewPane()}</div>`);
  if (focusId && document.getElementById(focusId)) document.getElementById(focusId).focus();
  schedulePreview(0);
  scheduleCount(0);
}
const opt = (v, l, cur) => `<option value="${esc(v)}"${String(v) === String(cur) ? " selected" : ""}>${esc(l)}</option>`;
const hourSel = (k, cur) => `<select data-o="edit" data-k="${k}" data-t="int">${Array.from({ length: 16 }, (_, i) => i + 6).map((h) => opt(h, hr(h), cur)).join("")}</select>`;
function delaySel(cur, zeroLabel = "Straight away") {
  const L = [[0, zeroLabel], [15, "15 minutes later"], [30, "30 minutes later"], [60, "1 hour later"], [120, "2 hours later"], [180, "3 hours later"], [360, "6 hours later"], [720, "12 hours later"], [1440, "1 day later"], [2880, "2 days later"], [4320, "3 days later"], [10080, "1 week later"]];
  if (!L.some(([v]) => v === cur)) L.push([cur, `${cur} minutes later`]);
  return `<select data-o="edit" data-k="timing.delayMins" data-t="int">${L.map(([v, l]) => opt(v, l, cur)).join("")}</select>`;
}
function whenFields(r) {
  const t = r.timing;
  const trig = `<label class="f"><span>Trigger</span><select data-o="edit" data-k="trigger" data-rr="1">${Object.entries(S.meta.triggers).filter(([k]) => k !== "campaign").map(([k, v]) => opt(k, v.label, r.trigger)).join("")}</select></label>`;
  let rest = "";
  if (r.trigger === "booked") rest = `<div class="inline">Send it ${delaySel(t.delayMins)} <span class="muted">after the booking is made</span></div>
    ${r.who.patients === "new" ? `<p class="hint">Goes once per new patient's first booking. If that visit is moved, it isn't sent again.</p>` : `<p class="hint">Also goes again if the appointment is moved to a new time.</p>`}`;
  if (r.trigger === "cancelled") {
    const days = [1, 2, 3, 4, 5, 7, 10, 14, 21, 28]; if (t.mode === "day" && !days.includes(t.days)) days.push(t.days);
    rest = `${seg("timing.mode", [["soon", "Soon after"], ["day", "Days later"]], t.mode === "day" ? "day" : "soon", "edit", true)}
    ${t.mode === "day" ? `<div class="inline">Send it <select data-o="edit" data-k="timing.days" data-t="int">${days.sort((a, b) => a - b).map((d) => opt(d, d === 1 ? "the day after" : `${d} days after`, t.days)).join("")}</select> the cancellation, at ${hourSel("timing.hour", t.hour)}</div>`
      : `<div class="inline">Send it ${delaySel(t.delayMins)} <span class="muted">after the cancellation</span></div>`}
    <p class="hint">Only for a visit cancelled before it happened${t.mode === "day" ? ". A come-back email like this one usually skips patients who have already booked again (Options below)." : ", and only if it was cancelled in the last day."}</p>`;
  }
  if (r.trigger === "dna") rest = `<div class="inline">Send it ${delaySel(t.delayMins, "Straight away")} <span class="muted">after the visit is marked "did not arrive" in Cliniko</span></div>`;
  if (r.trigger === "before") rest = `${seg("timing.mode", [["day", "On a day before"], ["hours", "A number of hours before"]], t.mode, "edit", true)}
    ${t.mode === "hours" ? `<div class="inline">Send it <select data-o="edit" data-k="timing.hours" data-t="int">${[1, 2, 3, 4, 6, 8, 12, 24, 48, 72].map((h) => opt(h, plural(h, "hour"), t.hours)).join("")}</select> before the appointment</div>`
      : `<div class="inline">Send it <select data-o="edit" data-k="timing.days" data-t="int">${Array.from({ length: 14 }, (_, i) => i + 1).map((d) => opt(d, d === 1 ? "the day before" : `${d} days before`, t.days)).join("")}</select> at ${hourSel("timing.hour", t.hour)}</div>`}`;
  if (r.trigger === "after") rest = `${seg("timing.mode", [["hours", "Hours after"], ["day", "On a later day"]], t.mode, "edit", true)}
    ${t.mode === "day" ? `<div class="inline">Send it <select data-o="edit" data-k="timing.days" data-t="int">${[1, 2, 3, 5, 7, 10, 14, 21, 28, 42, 60].map((d) => opt(d, d === 1 ? "the day after" : `${d} days after`, t.days)).join("")}</select> at ${hourSel("timing.hour", t.hour)}</div>`
      : `<div class="inline">Send it <select data-o="edit" data-k="timing.hours" data-t="int">${[1, 2, 3, 4, 6, 12, 24, 48, 72].map((h) => opt(h, plural(h, "hour"), t.hours)).join("")}</select> after the appointment ends</div>`}`;
  if (r.trigger === "paid") rest = `<div class="inline">Send it ${delaySel(t.delayMins)} <span class="muted">after the invoice is paid in full in Cliniko</span></div>
    <p class="hint">One receipt per invoice, once it's fully paid — a part-payment waits for the rest. Just before it goes, Flow Messenger checks the invoice with Cliniko again, so a deleted or reopened invoice gets no receipt.</p>`;
  if (r.trigger === "lapsed") rest = `<div class="inline">Send it <select data-o="edit" data-k="timing.weeks" data-t="int">${[2, 3, 4, 6, 8, 10, 12, 16, 20, 26, 39, 52].map((w) => opt(w, plural(w, "week"), t.weeks)).join("")}</select> after their last visit, at ${hourSel("timing.hour", t.hour)}</div>
    <p class="hint">Only if they haven't been back or booked again since. Patients who unsubscribe from marketing won't get it.</p>`;
  if (r.trigger === "birthday") rest = `<div class="inline">Send it on their birthday at ${hourSel("timing.hour", t.hour)}</div>
    <p class="hint">From the date of birth on their Cliniko file, once a year. A birthday on 29 February is wished on the 28th when there's no 29th.</p>`;
  const q = clinic().settings.quiet;
  return `<div class="stack">${trig}${rest}<p class="hint">Nothing sends between ${hr(q.from)} and ${hr(q.to)} — it waits for the morning (change this in Settings).${r.trigger === "before" ? " A reminder that would otherwise miss the visit goes straight away." : ""}</p></div>`;
}
function checklist(items, key, sel) {
  if (!items.length) return `<p class="hint">${S.lists?.error ? esc(S.lists.error) : S.lists ? "Nothing in Cliniko to pick from." : "Loading from Cliniko…"}</p>`;
  return `<div class="picks">${items.map((x) => `<label class="check"><input type="checkbox" data-list="${key}" value="${esc(x.id)}"${sel.includes(String(x.id)) ? " checked" : ""}>${esc(x.name)}</label>`).join("")}</div>`;
}
const AGE_LABEL = { under18: "Under 18", "18-24": "18–24", "25-34": "25–34", "35-44": "35–44", "45-54": "45–54", "55-64": "55–64", "65+": "65 or older" };
const pastMonths = (n) => (n === 1 ? "the past month" : `the past ${n} months`);
// Tick as many as you like; none ticked means everyone.
function tickChips(key, items, sel) {
  return `<div class="tickchips">${items.map(([v, l]) => `<label class="tickchip"><input type="checkbox" data-list="${key}" value="${esc(v)}"${sel.includes(String(v)) ? " checked" : ""}><span>${esc(l)}</span></label>`).join("")}</div>`;
}
const chosenText = (n) => (n ? `${n} chosen` : "Any");
function fold(key, title, chosen, body) {
  const open = S.ui.folds?.[key] ?? chosen > 0;
  return `<details class="fold" data-fold="${esc(key)}"${open ? " open" : ""}><summary><span>${esc(title)}</span><em data-count>${chosenText(chosen)}</em></summary><div class="fold-body">${body}</div></details>`;
}
function campaignAudienceFields(rule) {
  const w = rule.who, a = (w.campaignAudience ||= {}), L = S.lists || {}, M = S.meta.audience;
  for (const k of ["ageBands", "genders", "places", "categories", "concessions"]) a[k] ||= [];
  a.custom ||= {};
  for (const f of L.customFields || []) a.custom[f.id] ||= [];
  const A = "who.campaignAudience.";
  const monthsSel = (key, none, each, below = 99) => `<select data-o="edit" data-k="${A}${key}" data-t="int" data-rr="1">${[[0, none], ...M.months.filter((n) => n < below).map((n) => [n, each(n)])].map(([v, l]) => opt(v, l, a[key] || 0)).join("")}</select>`;
  const upper = (t) => t[0].toUpperCase() + t.slice(1);
  const multiLoc = (L.locations || []).length > 1 || w.locations.length;
  const visitPicks = a.visitMonths ? `<div class="f"><span>What for, who with, where <em>optional</em></span><div class="folds">
      ${(L.categories || []).length || a.categories.length ? fold("cat", "Kind of appointment", a.categories.length, checklist([...new Set([...(L.categories || []), ...a.categories])].map((c) => ({ id: c, name: c })), A + "categories", a.categories)) : ""}
      ${fold("types", "Appointment type", w.types.length, checklist(L.types || [], "who.types", w.types))}
      ${fold("pracs", "Practitioner", w.practitioners.length, checklist(L.practitioners || [], "who.practitioners", w.practitioners))}
      ${multiLoc ? fold("locs", "Clinic location", w.locations.length, checklist(L.locations || [], "who.locations", w.locations)) : ""}
    </div><span class="hint">One visit has to fit everything you tick here${(L.categories || []).length ? ". A kind of appointment is the category you gave its appointment types in Cliniko" : ""}.</span></div>` : "";
  const own = (L.customFields || []).length ? `<div class="f"><span>Your own Cliniko fields <em>optional</em></span><div class="folds">
      ${L.customFields.map((f) => fold("cf-" + f.id, f.section ? `${f.section}: ${f.name}` : f.name, a.custom[f.id].length, checklist(f.options, `${A}custom.${f.id}`, a.custom[f.id]))).join("")}
    </div><span class="hint">Tick-box and pick-one fields you have added to the patient file in Cliniko. A patient is in the group when any answer you tick is on their file.</span></div>` : "";
  return `<div class="card">
    <div class="sec stack"><h3>Who gets this email</h3>
      <p class="hint">Only patients who have said yes to marketing emails in Cliniko and have an email address. Anyone who has unsubscribed is left out for you. Leave a group clear to include everyone.</p>
      <div class="aud-sum"><span>This group</span><b id="e-sum">${esc(rule.summary || "Everyone who takes marketing emails")}</b></div></div>
    <div class="sec stack"><h3>About the patient</h3>
      <div class="f"><span>Age</span>${tickChips(A + "ageBands", M.ages.map((k) => [k, AGE_LABEL[k] || k]), a.ageBands)}</div>
      <div class="f"><span>Gender</span>${tickChips(A + "genders", Object.entries(M.genders), a.genders)}<span class="hint">From the gender identity on their Cliniko file, or the sex when there isn't one.</span></div>
      <label class="f"><span>Lives in <em>suburb, city or postcode, separated with commas</em></span><input data-o="edit" data-k="${A}places" data-t="list" value="${esc(a.places.join(", "))}" placeholder="e.g. Flat Bush, Botany, 2016" maxlength="400"></label>
      <label class="f"><span>New patients</span>${monthsSel("newMonths", "Any time", (n) => `Added to Cliniko in ${pastMonths(n)}`)}</label>
      ${(L.concessions || []).length ? `<div class="f"><span>Concession <em>optional</em></span><div class="folds">${fold("conc", "Concession type", a.concessions.length, checklist(L.concessions, A + "concessions", a.concessions))}</div></div>` : ""}
      ${own}</div>
    <div class="sec stack"><h3>Their visits</h3>
      <label class="f"><span>Came in during</span>${monthsSel("visitMonths", "Any time (visits don’t matter)", (n) => upper(pastMonths(n)))}</label>
      ${visitPicks}
      <label class="f"><span>Leave out anyone who came in during</span>${monthsSel("notSeenMonths", "Nobody is left out", (n) => upper(pastMonths(n)), a.visitMonths || 99)}
        <span class="hint">For a “we haven’t seen you in a while” email: came in during the past 12 months, but leave out the past 3.</span></label>
      <p class="hint">A visit is an appointment the patient came to: cancelled and did-not-arrive ones don’t count, and neither do group classes yet.</p></div>
    <div class="sec stack"><h3>How many patients</h3>
      <div class="aud-result busy" id="campaign-size" role="status" aria-live="polite">Counting…</div>
      <p class="hint">Counted from your patient list each time you change the group. The group is saved with this draft; send it to patients from the Newsletters page.</p></div>
  </div>`;
}
function whoFields(r) {
  const L = S.lists || {}, w = r.who;
  if (r.trigger === "birthday") return `<div class="stack">
    <label class="f"><span>Patients seen in</span><select data-o="edit" data-k="who.seenMonths" data-t="int" data-rr="1">${[[6, "The past 6 months"], [12, "The past year"], [24, "The past 2 years"], [36, "The past 3 years"], [60, "The past 5 years"], [0, "Anyone on file"]].map(([v, l]) => opt(v, l, w.seenMonths)).join("")}</select>
      <span class="hint">Only patients who came to a visit in that time and have an email address. Archived patients are left out.</span></label>
    <label class="check"><input type="checkbox" data-o="edit" data-k="options.consentOnly"${r.options.consentOnly ? " checked" : ""}><span>Only patients who said yes to marketing emails in Cliniko<small>Leave it off to wish every current patient. Anyone who unsubscribes from marketing emails never gets it either way.</small></span></label>
    <div class="sumline" id="e-sum">${esc(r.summary || "")}</div></div>`;
  const multiLoc = (L.locations || []).length > 1 || w.locations.length;
  return `<div class="stack">
    ${r.trigger === "paid" ? `<div class="f"><span>Billed to</span>${seg("who.billedTo", [["patient", "The patient"], ["any", "Anyone"]], w.billedTo || "patient", "edit", true)}
      <span class="hint">${w.billedTo === "any" ? "Every paid invoice gets a receipt, whoever it's made out to. It goes to the patient's email address in Cliniko." : "Left out when the invoice is made out to someone else — Cliniko's \u201cInvoice to\u201d doesn't have the patient's name. A blank one counts as the patient's."}</span>
      <label class="f" style="margin-top:8px"><span>Leave out invoices billed to <em>optional — separate names with commas</em></span><input data-o="edit" data-k="who.skipPayers" data-t="list" value="${esc((w.skipPayers || []).join(", "))}" placeholder="e.g. ACC, Southern Cross" maxlength="400"></label></div>`
    : `<div class="f"><span>Patients</span>${seg("who.patients", [["all", "Everyone"], ["new", "New patients"], ["returning", "Returning patients"]], w.patients, "edit", true)}
      <span class="hint">${w.patients === "new" ? "Only a patient's first visit to the clinic." : w.patients === "returning" ? "Only patients who have been before." : "Every patient with an email address in Cliniko."}</span></div>`}
    <div class="f"><span>Appointment types${r.trigger === "paid" ? ` <em>of the visit the invoice is for</em>` : ""}</span>${seg("ui.typesPick", [["all", "All types"], ["only", "Only these"], ["except", "All except these"]], S.ui.typesPick, "ui", true)}
      ${S.ui.typesPick !== "all" ? checklist(L.types || [], "who.types", w.types) : ""}
      <label class="f" style="margin-top:8px"><span>Leave out types whose name includes <em>optional — separate words with commas</em></span><input data-o="edit" data-k="who.skipWords" data-t="list" value="${esc((w.skipWords || []).join(", "))}" placeholder="e.g. telehealth" maxlength="300"></label></div>
    ${r.trigger === "cancelled" ? `<div class="f"><span>Cancellation reason</span>${seg("ui.reasonPick", [["all", "Any reason"], ["only", "Only these reasons"]], S.ui.reasonPick, "ui", true)}
      ${S.ui.reasonPick !== "all" ? checklist(Object.entries(S.meta.reasons || {}).map(([id, name]) => ({ id, name })), "who.reasons", w.reasons || []) : ""}
      <span class="hint">The reason chosen in Cliniko when the appointment was cancelled — so a patient who's feeling better gets a different email from one who was sick.</span></div>` : ""}
    <div class="f"><span>Practitioners</span>${seg("ui.pracPick", [["all", "Any practitioner"], ["only", "Only these"]], S.ui.pracPick, "ui", true)}
      ${S.ui.pracPick !== "all" ? checklist(L.practitioners || [], "who.practitioners", w.practitioners) : ""}</div>
    ${multiLoc ? `<div class="f"><span>Locations</span>${seg("ui.locPick", [["all", "Every location"], ["only", "Only these"]], S.ui.locPick, "ui", true)}
      ${S.ui.locPick !== "all" ? checklist(L.locations || [], "who.locations", w.locations) : ""}</div>` : ""}
    <div class="sumline" id="e-sum">${esc(r.summary || "")}</div></div>`;
}
function optionFields(r) {
  const o = r.options, rows = [];
  if (r.trigger === "booked" && r.who.patients !== "new") rows.push(["skipIfWelcomed", "Skip it when the patient gets a welcome email", "So a new patient isn't sent a welcome and a confirmation for the same booking."]);
  if (["cancelled", "dna", "lapsed"].includes(r.trigger)) rows.push(["skipIfRebooked", "Don't send if they've already booked again", "Checked with Cliniko just before it goes."]);
  if (r.trigger === "paid") rows.push(["pdf", "Attach a PDF copy", "A one-page receipt in your colours with your logo, for patients to keep or send to their insurer."]);
  else if (r.trigger !== "birthday") rows.push(["marketing", "This is a marketing email", "Patients can stop marketing emails without stopping their appointment emails. Use it for news, offers and come-back emails."]);
  if (r.content.blocks.some((b) => b.t === "score")) rows.push(["alertLow", "Email us when a patient scores 6 or less", "Goes to the reply-to address in Settings (or your test address in test mode), with their comment if they leave one."]);
  if (r.trigger === "birthday") rows.push(["marketing", "This is a marketing email", "On by default for birthdays, so patients who stop marketing emails don't get it."]);
  const every = ["after", "lapsed"].includes(r.trigger) ? `<label class="f"><span>Send it to the same patient</span><select data-o="edit" data-k="options.askEveryMonths" data-t="int" data-rr="1">${[[0, "After every visit"], [1, "At most once a month"], [3, "At most once every 3 months"], [6, "At most once every 6 months"], [12, "At most once a year"]].map(([v, l]) => opt(v, l, o.askEveryMonths || 0)).join("")}</select>
    <span class="hint">${r.content.blocks.some((b) => b.t === "score") ? "So regular patients aren't asked how we did after every visit." : "Checked just before it goes."}</span></label>` : "";
  const sample = r.trigger === "paid" ? `<div class="inline"><button class="ghost" data-act="samplepdf">${I.download}Download a sample PDF</button><span class="hint">Made-up details, your branding. The tax number comes from each location in Cliniko, or Branding if it has none.</span></div>` : "";
  return `<div class="sec"><h3>Options</h3><div class="stack">${every}${rows.map(([k, l, h]) => `<label class="check"><input type="checkbox" data-o="edit" data-k="options.${k}"${o[k] ? " checked" : ""}><span>${l}<small>${h}</small></span></label>`).join("")}${sample}</div></div>`;
}
function tagRow(target) {
  const rt = S.meta.receiptTags || [], paid = S.edit?.trigger === "paid";
  const campaignTags = ["first_name", "last_name", "clinic", "clinic_booking_url", "review_url", "website", "phone"];
  return `<div><span class="hint">Insert a detail — click one to add it where your cursor is:</span><div class="tagrow" style="margin-top:6px">${Object.entries(S.meta.tags).filter(([k]) => S.edit?.trigger === "campaign" ? campaignTags.includes(k) : paid || !rt.includes(k)).map(([k, v]) => `<button data-act="tag" data-tag="${k}" title="${esc(v)}">{${k}}</button>`).join("")}</div></div>`;
}
const LABEL = { heading: "Heading", text: "Text", button: "Button", image: "Picture", video: "Video", details: "Appointment details", receipt: "Receipt", score: "Feedback 0–10", form: "Form button", divider: "Line", spacer: "Space" };
function alignSeg(i, cur, opts = [["left", "Left"], ["center", "Centre"]]) { return seg(`content.blocks.${i}.align`, opts, cur, "edit", true); }
function blockCard(b, i, all) {
  const k = (f) => `content.blocks.${i}.${f}`;
  let body = "";
  if (b.t === "heading") body = `<input id="b${i}-text" data-o="edit" data-k="${k("text")}" value="${esc(b.text)}" placeholder="Heading" maxlength="200">${alignSeg(i, b.align)}`;
  if (b.t === "text") body = `<textarea id="b${i}-text" data-o="edit" data-k="${k("text")}" rows="4" placeholder="Write here…">${esc(b.text)}</textarea>
    <span class="hint">**bold**, *italic*, [link words](https://…) and a blank line for a new paragraph.</span>${alignSeg(i, b.align)}`;
  if (b.t === "button") body = `<div class="grid2"><label class="f"><span>Button words</span><input id="b${i}-text" data-o="edit" data-k="${k("text")}" value="${esc(b.text)}" maxlength="60"></label>
    <label class="f"><span>Goes to</span><input id="b${i}-url" data-o="edit" data-k="${k("url")}" value="${esc(b.url)}" placeholder="https://…"></label></div>
    <div class="tagrow">${[["{booking_url}", "Booking link"], ["{clinic_booking_url}", "Clinic booking link"], ["{review_url}", "Review link"], ["{website}", "Website"]].map(([v, l]) => `<button data-act="seturl" data-i="${i}" data-v="${v}">${l}</button>`).join("")}</div>
    ${/\{booking_url\}/.test(b.url) ? `<span class="hint">Uses the appointment practitioner’s booking link first, then the location’s, then the clinic’s. Choose <b>Clinic booking link</b> to always use the clinic's.</span>` : ""}${alignSeg(i, b.align)}`;
  if (b.t === "image") body = `<div class="imgpick"><div class="shot">${b.src ? `<img src="${esc(imgUrl(b.src))}" alt="">` : "No picture"}</div>
      <div class="inline"><button class="ghost" data-act="pickimg" data-i="${i}">${I.image}Choose…</button><label class="btn ghost">${I.upload}Upload<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-up="block:${i}" hidden></label>${b.src ? `<button class="quiet" data-act="clearimg" data-i="${i}">Remove</button>` : ""}</div></div>
    ${S.ui.pick === i ? assetPicker(i, b.src) : ""}
    <div class="grid2"><label class="f"><span>Description <em>for screen readers</em></span><input id="b${i}-alt" data-o="edit" data-k="${k("alt")}" value="${esc(b.alt)}" maxlength="200"></label>
    <label class="f"><span>Link <em>optional</em></span><input id="b${i}-url" data-o="edit" data-k="${k("url")}" value="${esc(b.url)}" placeholder="https://…"></label></div>
    <label class="f"><span>Width <em>${b.width}%</em></span><input type="range" min="20" max="100" step="5" data-o="edit" data-k="${k("width")}" data-t="int" value="${b.width}"></label>${alignSeg(i, b.align, [["left", "Left"], ["center", "Centre"]])}`;
  if (b.t === "video") body = `<label class="f"><span>Video link <em>YouTube, Vimeo or any web address</em></span><input id="b${i}-url" data-o="edit" data-k="${k("url")}" value="${esc(b.url)}" placeholder="https://www.youtube.com/watch?v=…"></label>
    <label class="f"><span>Button words</span><input id="b${i}-text" data-o="edit" data-k="${k("text")}" value="${esc(b.text)}" maxlength="60"></label>
    <span class="hint">Email can't play video, so patients see the video's picture and a button that opens it. YouTube links show their picture automatically.</span>`;
  if (b.t === "details") {
    const headings = [["title", "Card heading", "Your appointment"], ["practitioner", "Practitioner", "Your practitioner"], ["location", "Location", "Clinic location"], ["parking", "Parking", "Parking"], ["access", "Entry instructions", "Getting here"]];
    body = `<p class="muted small">Appointment details come from Cliniko and your location settings. Leave a heading blank to use its default.</p>
    <div class="grid2">${headings.map(([key, name, placeholder]) => `<label class="f"><span>${name}</span><input data-o="edit" data-k="${k("headings." + key)}" value="${esc(b.headings?.[key] || "")}" placeholder="${placeholder}" maxlength="60"></label>`).join("")}</div>
    <label class="check"><input type="checkbox" data-o="edit" data-k="${k("type")}"${b.type ? " checked" : ""}>Show the appointment type too</label>`;
  }
  if (b.t === "receipt") body = `<p class="muted small">${S.edit.trigger === "paid" ? "The invoice number and the day it was paid, each item and its price, the tax and the total, who it was for and your tax number — filled in from Cliniko for each payment." : "Only shows in a message sent when an invoice is paid."}</p>`;
  if (b.t === "score") body = `<label class="f"><span>Question</span><input id="b${i}-q" data-o="edit" data-k="${k("question")}" value="${esc(b.question)}" maxlength="200"></label>
    <div class="grid2"><label class="f"><span>Under the 0</span><input id="b${i}-low" data-o="edit" data-k="${k("low")}" value="${esc(b.low)}" maxlength="40"></label>
    <label class="f"><span>Under the 10</span><input id="b${i}-high" data-o="edit" data-k="${k("high")}" value="${esc(b.high)}" maxlength="40"></label></div>
    <span class="hint">Eleven buttons, 0 to 10. A tap opens a short page where the patient can add a comment and press Send. Patients who give 9 or 10 are then asked for a review (your review link). Every answer is on the Feedback page.</span>`;
  if (b.t === "form") {
    const linked = clinic()?.flowLinked, visit = ["booked", "before"].includes(S.edit.trigger);
    body = `<p class="muted small">${!visit ? "Only works in a message sent before a visit (when booked, or before the appointment)." : linked
      ? "Each patient gets a link of their own: your Flow Forms form for that visit (picked by appointment type, like the iPad), already filled in from their Cliniko file, and filed straight onto their record. It stops working the day after the visit. In test mode you get the form without anyone's details."
      : "Your clinic isn't on Flow Forms here, so patients get the form address you put below (a blank form). With Flow Forms, each patient gets their own form, already filled in."}</p>
    <label class="f"><span>Words above the button <em>optional</em></span><textarea id="b${i}-lead" data-o="edit" data-k="${k("lead")}" rows="2" maxlength="400">${esc(b.lead)}</textarea></label>
    <div class="grid2"><label class="f"><span>Button words</span><input id="b${i}-text" data-o="edit" data-k="${k("text")}" value="${esc(b.text)}" maxlength="60"></label>
    <label class="f"><span>Under the button <em>only with their own link</em></span><input id="b${i}-note" data-o="edit" data-k="${k("note")}" value="${esc(b.note)}" maxlength="200"></label></div>
    ${linked ? `<label class="check"><input type="checkbox" data-o="edit" data-k="${k("skipDone")}"${b.skipDone ? " checked" : ""}>Leave the button out if they've already filled in this form <span class="hint">uses the form's own "offer it again after" setting in Flow Forms</span></label>` : ""}
    <label class="f"><span>${linked ? "If Flow Forms can't be reached, use this address <em>optional</em>" : "Your form's address"}</span><input id="b${i}-url" data-o="edit" data-k="${k("url")}" value="${esc(b.url)}" placeholder="https://…"></label>${alignSeg(i, b.align)}`;
  }
  if (b.t === "divider") body = `<p class="muted small">A thin line across the email.</p>`;
  if (b.t === "spacer") body = `<label class="f"><span>Height <em>${b.size}px</em></span><input type="range" min="8" max="64" step="4" data-o="edit" data-k="${k("size")}" data-t="int" value="${b.size}"></label>`;
  return `<div class="blk"><div class="bh"><b>${I[b.t]}${LABEL[b.t]}</b>
    <button class="icon" data-act="mv" data-i="${i}" data-d="-1" title="Move up"${i === 0 ? " disabled" : ""}>${I.up}</button>
    <button class="icon" data-act="mv" data-i="${i}" data-d="1" title="Move down"${i === all.length - 1 ? " disabled" : ""}>${I.down}</button>
    <button class="icon" data-act="rmblock" data-i="${i}" title="Remove">${I.trash}</button></div><div class="bb">${body}</div></div>`;
}
const imgUrl = (ref) => (/^\d+\.[0-9a-f]{16}$/.test(ref) ? `/api/img?i=${ref}` : ref);
function assetPicker(i, cur) {
  if (!S.assets) return `<p class="hint">Loading your pictures…</p>`;
  if (!S.assets.length) return `<p class="hint">No pictures uploaded yet — use Upload.</p>`;
  return `<div class="thumbs">${S.assets.map((a) => `<button data-act="useasset" data-i="${i}" data-ref="${esc(a.ref)}" class="${a.ref === cur ? "on" : ""}" title="${esc(a.name || "")}"><img src="/api/img?i=${esc(a.ref)}" alt="${esc(a.name || "")}" loading="lazy"></button>`).join("")}</div>`;
}
function previewPane(selectFor) {
  return `<aside class="preview ${S.ui.view === "phone" ? "phone" : ""}" id="pv">
    <div class="preview-head"><h2>Email preview</h2><div class="preview-controls">${selectFor || ""}${seg("ui.view", [["desktop", "Computer"], ["phone", "Phone"]], S.ui.view || "desktop", "ui", true)}</div></div>
    <div class="pv"><div class="meta"><b id="pv-subject">…</b><span id="pv-pre"></span></div><div class="frame"><iframe id="pv-frame" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" title="Email preview"></iframe></div></div>
    <p class="hint">Shown with a made-up patient (Sam Taylor) so you can see the details filled in.</p></aside>`;
}

let pvT, pvSeq = 0;
function schedulePreview(ms = 450) {
  clearTimeout(pvT);
  pvT = setTimeout(async () => {
    const seq = ++pvSeq;
    const rule = S.route.startsWith("branding") ? clinic().settings.messages.find((m) => m.id === S.ui.pvMsg) || clinic().settings.messages[0] : S.edit;
    const brand = S.route.startsWith("branding") ? S.brand : clinic().settings.brand;
    if (!rule || !$("#pv-frame")) return;
    try {
      const p = await post("preview", { rule, settings: { brand }, names: names() });
      if (seq !== pvSeq || !$("#pv-frame")) return;
      $("#pv-subject").textContent = p.subject;
      $("#pv-pre").textContent = p.preheader;
      $("#pv-frame").srcdoc = p.html.replace("<head>", '<head><base target="_blank">');
      if ($("#e-sum")) $("#e-sum").textContent = p.summary;
    } catch (e) { fail(e); }
  }, ms);
}

/* ---------- branding ---------- */
const EMAIL_THEMES = [
  ["Essential","Light header, clean details","light","rounded","rounded","left"],
  ["Modern","Bold branded header","solid","rounded","rounded","left"],
  ["Wellness","Soft, centred styling","plain","pill","rounded","center"],
  ["Clinical","Minimal and square","plain","square","square","left"],
  ["Signature","Branded banner, centred logo","banner","rounded","rounded","center"],
];
const PRESETS = [["Sage", "#3a6e5b", "#f3f6f2"], ["Ocean", "#1d6fe6", "#eef3fb"], ["Teal", "#0f8a96", "#eef7f8"], ["Navy", "#1f3157", "#f1f3f7"], ["Plum", "#6b3f7a", "#f6f1f7"], ["Coral", "#c2543a", "#fbf2ef"], ["Forest", "#245c3c", "#eff4f0"], ["Charcoal", "#2f3a40", "#f2f3f4"], ["Gold", "#8a6a12", "#f8f4e8"], ["Berry", "#a3214f", "#faf0f3"]];
function branding() {
  const c = clinic();
  S.brand = clone(c.settings.brand);
  S.ui = { ...S.ui, view: S.ui.view || "desktop", pvMsg: c.settings.messages.find((m) => m.on)?.id || c.settings.messages[0]?.id };
  drawBranding();
}
function drawBranding() {
  const b = S.brand, c = clinic(), F = S.meta.fonts;
  const col = (k, label, hint = "") => `<label class="f"><span>${label}${hint ? ` <em>${hint}</em>` : ""}</span><div class="colour"><input type="color" aria-label="${label} colour picker" data-o="brand" data-k="${k}" value="${esc(b[k] || b.colour)}"><input type="text" aria-label="${label} hex colour" data-o="brand" data-k="${k}" value="${esc(b[k])}" maxlength="7" placeholder="${k === "buttonColour" ? "same as main" : ""}"></div></label>`;
  const fontSel = (k) => `<select data-o="brand" data-k="${k}" data-rr="1">${Object.entries(F).map(([v, f]) => opt(v, f.label, b[k])).join("")}</select>`;
  const mini = { solid: `<i style="top:0;left:0;right:0;height:16px;border-radius:0;background:${b.colour}"></i><i style="top:22px;height:30px"></i>`, light: `<i style="top:0;left:0;right:0;height:16px;border-radius:0;border-bottom:3px solid ${b.colour}"></i><i style="top:22px;height:30px"></i>`, banner: `<i style="top:0;left:0;right:0;height:30px;border-radius:0;background:${b.colour}"></i><i style="top:16px;height:36px;box-shadow:0 1px 3px rgba(0,0,0,.1)"></i>`, plain: `<i style="top:8px;height:44px"></i>` };
  const pvSel = `<select data-o="ui" data-k="ui.pvMsg" data-rr="1" aria-label="Message to preview">${c.settings.messages.map((m) => opt(m.id, m.name, S.ui.pvMsg)).join("")}</select>`;
  useFonts([b.headingFont, b.bodyFont]);
  page(pageHead("Branding", "How every email from this clinic looks. Changes show on the right straight away.") + banners() + `<div class="editor"><div>
    ${EMBED ? `<div class="card flowbrand"><div><h3>Same look as your forms</h3><p class="hint">Bring in the logo, colour and practice details from Flow Forms' Branding. Your fonts, header style and links here stay as they are.</p></div><button class="ghost" data-act="flowbrand">Use my Flow Forms branding</button></div>` : ""}<div class="card"><div class="sec"><h3>Email themes</h3><p class="hint">Choose a layout to start with. You can fine-tune the colours, logo and fonts below.</p><div class="theme-grid">${EMAIL_THEMES.map(([name,desc,header],i)=>`<button class="theme-choice" data-act="emailtheme" data-v="${i}"><span class="theme-sample ${header}"><i></i><i></i><i></i></span><strong>${name}</strong><small>${desc}</small></button>`).join("")}</div></div><div class="sec"><h3>Clinic logos</h3><p class="hint">Upload a logo for light backgrounds and optionally a white or reversed version for dark backgrounds. The email selects the appropriate logo automatically.</p>
      <div class="dual-logos">${[["logo","Light backgrounds","For white or pale headers"],["logoDark","Dark backgrounds","For dark or bold coloured headers"]].map(([key,title,desc])=>`<div class="logo-card"><h4>${title}</h4><p class="hint">${desc}</p><div class="logo-preview ${key==="logoDark"?"logo-preview-dark":""}">${b[key]?`<img src="${esc(imgUrl(b[key]))}" alt="${title} logo">`:"No logo uploaded"}</div><div class="inline"><label class="btn ghost">${I.upload}${b[key]?"Change":"Upload"}<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-up="${key}" hidden></label>${b[key]?`<button class="quiet" data-act="nologo" data-key="${key}">Remove</button>`:""}</div></div>`).join("")}</div>
      <p class="hint" style="margin-top:12px">Transparent PNGs work best. If only one logo is uploaded, it will appear on a contrasting background when needed.</p>
      <div class="logo-options" style="margin-top:18px"><div class="f"><span>Size</span>${seg("logoSize", [["s", "Small"], ["m", "Medium"], ["l", "Large"]], b.logoSize, "brand", true)}</div>
        <div class="f"><span>Position</span>${seg("logoAlign", [["left", "Left"], ["center", "Centre"]], b.logoAlign, "brand", true)}</div>
        <label class="check logo-name-option"><input type="checkbox" data-o="brand" data-k="showName"${b.showName ? " checked" : ""}>Show the clinic name beside it</label></div>
      <label class="f" style="margin-top:14px"><span>Clinic name in emails <em>blank = ${esc(c.name)}</em></span><input data-o="brand" data-k="displayName" value="${esc(b.displayName)}" maxlength="120"></label></div>

    <div class="sec"><h3>Colours</h3>
      <div class="f"><span>Colour palettes</span><div class="swatches">${PRESETS.map(([n, m, bg]) => `<button type="button" class="palette-choice" data-act="preset" data-c="${m}" data-bg="${bg}" title="${n}" aria-label="${n} colour palette" aria-pressed="${b.colour === m && b.background === bg}" style="--sw-main:${m};--sw-bg:${bg}"><span class="palette-chip" aria-hidden="true"></span><span class="palette-name">${n}</span></button>`).join("")}</div></div>
      <div class="grid2" style="margin-top:14px">${col("colour", "Main colour", "header and links")}${col("buttonColour", "Buttons", "blank = main colour")}${col("background", "Around the email")}${col("card", "Email background")}${col("heading", "Headings")}${col("text", "Text")}</div></div>

    <div class="sec"><h3>Header style</h3><div class="tiles">${[["solid", "Solid"], ["light", "Light"], ["banner", "Banner"], ["plain", "Plain"]].map(([v, l]) => `<button data-act="set" data-o="brand" data-k="header" data-v="${v}" class="${b.header === v ? "on" : ""}"><span class="mini">${mini[v]}</span>${l}</button>`).join("")}</div></div>

    <div class="sec"><h3>Fonts</h3><div class="grid2">
      <label class="f"><span>Headings</span>${fontSel("headingFont")}<span class="fontsample" style="font-family:${esc(F[b.headingFont]?.stack)};font-weight:700">See you tomorrow, Sam</span></label>
      <label class="f"><span>Text</span>${fontSel("bodyFont")}<span class="fontsample" style="font-family:${esc(F[b.bodyFont]?.stack)};font-size:15px">Just a reminder about your appointment on Tuesday.</span></label></div>
      <p class="hint" style="margin-top:8px">Web fonts show in Apple Mail and most phones; Gmail and Outlook use a close standard font instead.</p></div>

    <div class="sec"><h3>Email spacing</h3><p class="hint">Choose how much room to leave between email sections. Spacious is the default.</p><div style="margin-top:12px">${seg("spacing", [["compact","Compact"],["comfortable","Comfortable"],["spacious","Spacious"]], b.spacing || "spacious", "brand", true)}</div></div><div class="sec"><h3>Shape</h3><div class="grid2"><div class="f"><span>Buttons</span>${seg("buttonShape", [["rounded", "Rounded"], ["pill", "Pill"], ["square", "Square"]], b.buttonShape, "brand", true)}</div>
      <div class="f"><span>Corners</span>${seg("corners", [["rounded", "Rounded"], ["square", "Square"]], b.corners, "brand", true)}</div></div></div></div>

    <div class="card"><h2>Contact details and links</h2><div class="grid2">
      <label class="f"><span>Address</span><input data-o="brand" data-k="address" value="${esc(b.address)}"></label>
      <label class="f"><span>Phone</span><input data-o="brand" data-k="phone" value="${esc(b.phone)}"></label>
      <label class="f"><span>Email <em>replies go here</em></span><input type="email" data-o="brand" data-k="email" value="${esc(b.email)}"></label>
      <label class="f"><span>Website</span><input data-o="brand" data-k="website" value="${esc(b.website)}" placeholder="https://"></label>
      <label class="f"><span>Online booking link <em>{booking_url}</em></span><input data-o="brand" data-k="bookingUrl" value="${esc(b.bookingUrl)}" placeholder="https://"><span class="hint">Practitioners and locations can have their own: <a href="#settings">Settings → Booking links</a>.</span></label>
      <label class="f"><span>Review link <em>{review_url}</em></span><input data-o="brand" data-k="reviewUrl" value="${esc(b.reviewUrl)}" placeholder="https://"></label>
      <label class="f"><span>Tax number on receipts <em>if Cliniko has none</em></span><input data-o="brand" data-k="taxNumber" value="${esc(b.taxNumber)}" placeholder="e.g. GST number 12-345-678" maxlength="80"><span class="hint">Receipts use each location's registration from Cliniko (Settings → Businesses) when it has one.</span></label></div>
      <label class="f" style="margin-top:14px"><span>Footer note <em>optional, at the bottom of every email</em></span><textarea data-o="brand" data-k="footerNote" rows="2">${esc(b.footerNote)}</textarea></label></div>
    <div class="savebar"><button data-act="savebrand">${I.check}Save branding</button><span class="msg" id="savemsg">${S.dirty ? "Changes not saved yet" : ""}</span></div>
    </div>${previewPane(pvSel)}</div>`);
  schedulePreview(0);
}
const loadedFonts = new Set();
function useFonts(keys) {
  const fams = keys.map((k) => S.meta.fonts[k]).filter((f) => f?.google).map((f) => f.label.replace(/\s*\(.*\)$/, "")).filter((f) => !loadedFonts.has(f));
  if (!fams.length) return;
  fams.forEach((f) => loadedFonts.add(f));
  const l = document.createElement("link"); l.rel = "stylesheet";
  l.href = `https://fonts.googleapis.com/css2?${fams.map((f) => "family=" + encodeURIComponent(f).replace(/%20/g, "+") + ":wght@400;700").join("&")}&display=swap`;
  document.head.append(l);
}

/* ---------- activity ---------- */
const STATUS = [["", "All"], ["scheduled", "Scheduled"], ["sent", "Sent"], ["opened", "Opened"], ["clicked", "Clicked"], ["notsent", "Not sent"], ["failed", "Failed"], ["bounced", "Bounced"], ["unsubscribed", "Unsubscribed"], ["tests", "Tests"]];
async function activity(sub) {
  const c = clinic();
  const want = keep.get(sessionStorage, "fm_status"); if (want != null) { S.act.status = want; keep.del(sessionStorage, "fm_status"); }
  // #/activity/n<id>: the emails one newsletter sent (they stay out of the everyday list).
  const nid = /^n(\d{1,18})$/.exec(sub || "")?.[1] || "";
  if (nid !== S.act.newsletter) { S.act.newsletter = nid; S.act.rows = []; }
  const news = nid && N.list.find((n) => String(n.id) === nid);
  page(pageHead("Activity", nid ? `The emails from the newsletter ${news ? `“${esc(news.name)}”` : "you picked"}. <a href="#/activity">Back to everyday emails</a>` : "Track emails and receipts, including why a message failed or was skipped.") + `<div class="card">
    <div class="filters"><div class="chips">${STATUS.map(([v, l]) => `<button data-act="status" data-v="${v}" class="${S.act.status === v ? "on" : ""}">${l}</button>`).join("")}</div></div>
    <div class="filters"><input type="search" id="actq" aria-label="Search activity" placeholder="Search patient, email or subject" value="${esc(S.act.q)}">
      <select id="actkind" aria-label="Filter by message"><option value="">Every message</option>${c.settings.messages.map((m) => opt(m.id, m.name, S.act.kind)).join("")}</select>
      <button class="ghost" data-act="actrefresh">${I.refresh}Refresh</button></div>
    <div id="actbody"><p class="empty">Loading…</p></div></div>`);
  loadActivity(false);
}
async function loadActivity(more) {
  try {
    const d = await api("activity", { params: { id: S.cid, status: S.act.status, kind: S.act.kind, q: S.act.q, newsletter: S.act.newsletter, offset: more ? S.act.rows.length : 0 } });
    S.act.rows = more ? [...S.act.rows, ...d.rows] : d.rows; S.act.more = d.more;
  } catch (e) { $("#actbody").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const ms = Object.fromEntries(clinic().settings.messages.map((m) => [m.id, m.name]));
  const st = (r) => {
    if (r.status === "pending") return `<span class="pill pending">Scheduled</span>`;
    if (r.status === "skipped") return `<span class="pill skipped">Skipped</span>`;
    if (r.status === "failed") return `<span class="pill failed">Send failed</span>`;
    if (r.bounced_at) return `<span class="pill bad">Bounced</span>`;
    if (r.reason?.startsWith("dry run:")) return `<span class="pill test">Dry run</span>`;
    if (r.test || r.test_send) return `<span class="pill test">Sent to test address</span>`;
    if (r.delivered_at) return `<span class="pill sent">Delivered</span>`;
    return `<span class="pill sent">Sent</span>`;
  };
  const eng = (r) => [r.opened_at ? `<span title="Opened ${esc(when(r.opened_at))}">${I.eye.replace("<svg", '<svg style="width:15px;height:15px;vertical-align:-3px;color:var(--accent)"')} ${r.opens > 1 ? r.opens : ""}</span>` : "",
    r.clicked_at ? `<span title="Clicked ${esc(when(r.clicked_at))}">${I.click.replace("<svg", '<svg style="width:15px;height:15px;vertical-align:-3px;color:var(--accent)"')} ${r.clicks > 1 ? r.clicks : ""}</span>` : "",
    r.unsubscribed_at ? `<span class="pill skipped">Unsubscribed</span>` : "", r.complained_at ? `<span class="pill bad">Spam</span>` : ""].filter(Boolean).join(" ");
  $("#actbody").innerHTML = S.act.rows.length ? `<div class="tbl"><table class="activity-table"><thead><tr><th>Message</th><th>Status</th><th>When</th><th>Recipient</th><th>Opened / clicked</th></tr></thead><tbody>
    ${S.act.rows.map((r) => {
      const details = r.invoice_number
        ? [`Receipt #${r.invoice_number}`, r.amount ? money(r.amount, r.currency || "$") : ""].filter(Boolean).join(" · ")
        : r.when ? "Visit " + r.when : "";
      const reason = r.reason || (r.status === "skipped" || r.status === "failed" ? "No reason recorded." : "");
      return `<tr>
        <td><b>${esc(ms[r.kind] || (r.kind === "draft" ? "Draft" : r.kind))}</b>${r.subject ? `<div class="small muted">${esc(r.subject)}</div>` : ""}${details ? `<div class="small muted">${esc(details)}</div>` : ""}</td>
        <td>${st(r)}${reason ? `<div class="small muted activity-reason">${esc(reason)}</div>` : ""}</td>
        <td class="activity-date">${esc(when(r.sent_at || r.send_at))}</td>
        <td><b>${esc([r.first_name, r.last_name].filter(Boolean).join(" ") || (r.test_send ? "Sample patient" : "—"))}</b><div class="small muted">${esc(r.to_email || "")}</div></td>
        <td>${eng(r) || `<span class="faint">—</span>`}</td>
      </tr>`;
    }).join("")}</tbody></table></div>
    ${S.act.more ? `<div style="text-align:center;margin-top:14px"><button class="ghost" data-act="actmore">Show more</button></div>` : ""}` : `<p class="empty">Nothing here yet.</p>`;
}

/* ---------- feedback ---------- */
const FB_BANDS = [["", "All"], ["promoters", "9–10"], ["passives", "7–8"], ["detractors", "0–6"], ["comments", "With a comment"]];
async function feedback() {
  const c = clinic(), msg = c.settings.messages.find((m) => m.content.blocks.some((b) => b.t === "score"));
  page(pageHead("Feedback", "What patients said when asked how their visit went.", seg("days", [[7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "Year"]], S.days)) + banners()
    + (msg && !msg.on ? `<div class="banner info">${I.alert}<div>The <b>${esc(msg.name)}</b> email is off, so no patient is being asked. <a href="#/messages/${encodeURIComponent(msg.id)}">Open it</a> to look it over and switch it on.</div></div>` : "")
    + `<div class="card"><div id="fbsum"><p class="empty">Loading…</p></div></div>
    <div class="card"><div class="filters"><div class="chips">${FB_BANDS.map(([v, l]) => `<button data-act="fbband" data-v="${v}" class="${S.fb.band === v ? "on" : ""}">${l}</button>`).join("")}</div></div><div id="fbbody"><p class="empty">Loading…</p></div></div>`);
  api("dashboard", { params: { id: c.id, days: S.days } }).then((d) => { S.dash = d; if (S.route === "feedback" && $("#fbsum")) $("#fbsum").innerHTML = npsBlock(d.feedback); }).catch((e) => { if ($("#fbsum")) $("#fbsum").innerHTML = `<p class="err">${esc(e.message)}</p>`; });
  loadFeedback(false);
}
async function loadFeedback(more) {
  try {
    const d = await api("feedback", { params: { id: S.cid, band: S.fb.band, offset: more ? S.fb.rows.length : 0 } });
    S.fb.rows = more ? [...S.fb.rows, ...d.rows] : d.rows; S.fb.more = d.more;
  } catch (e) { if ($("#fbbody")) $("#fbbody").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  if (!$("#fbbody")) return;
  const band = (n) => (n >= 9 ? "p" : n >= 7 ? "m" : "d");
  $("#fbbody").innerHTML = S.fb.rows.length ? `<div class="fblist">${S.fb.rows.map((r) => `<div class="fb"><span class="fbs ${band(r.score)}">${r.score}</span>
      <div class="t"><b>${esc([r.first_name, r.last_name].filter(Boolean).join(" ") || "Patient")}</b><div class="small muted">${esc([r.when && "Visit " + r.when, r.practitioner && "with " + r.practitioner, r.appointment_type].filter(Boolean).join(" · "))}</div>
        ${r.comment ? `<p class="fbc">${esc(r.comment)}</p>` : ""}</div>
      <div class="small muted fbd">${esc(when(r.updated_at || r.created_at))}${r.to_email ? `<div><a href="mailto:${esc(r.to_email)}">Reply</a></div>` : ""}</div></div>`).join("")}</div>
    ${S.fb.more ? `<div style="text-align:center;margin-top:14px"><button class="ghost" data-act="fbmore">Show more</button></div>` : ""}`
    : `<p class="empty">No answers here yet. Answers from test emails aren't counted.</p>`;
}

/* ---------- settings ---------- */
async function settings() {
  const c = clinic();
  S.set = { mode: c.settings.mode, testEmail: c.settings.testEmail, sender: clone(c.settings.sender), quiet: clone(c.settings.quiet), locations: clone(c.settings.locations || {}), practitioners: clone(c.settings.practitioners || {}), name: c.name, active: c.active };
  drawSettings();
  loadLists().then(() => { if (S.route === "settings") drawSettings(); });
  api("suppression", { params: { id: S.cid } }).then((d) => { S.sup = d.rows; if (S.route === "settings") drawSup(); }).catch(() => {});
}
function drawSettings() {
  const s = S.set, m = S.meta, L = S.lists;
  const check = (ok, title, detail) => `<div>${ok ? I.check.replace("<svg", '<svg style="color:var(--accent)"') : I.alert.replace("<svg", '<svg style="color:var(--warn)"')}<span><b>${title}</b><br><span class="muted small">${detail}</span></span></div>`;
  page(pageHead("Settings", `Sending and set-up for ${esc(clinic().name)}`) + `<div class="cols"><div>
    <div class="card"><h2>Sending</h2><div class="stack">
      <div class="f"><span>Who receives emails</span>${seg("mode", [["test", "Test mode"], ["live", "Live to patients"]], s.mode, "set", true)}
        <span class="hint">${s.mode === "live" ? "Emails go to patients' own addresses from Cliniko." : "Every email goes to the test address below, marked [Test], so you can see exactly what patients would get."}</span></div>
      <label class="f"><span>Test address</span><input type="email" data-o="set" data-k="testEmail" value="${esc(s.testEmail)}" placeholder="you@yourclinic.co.nz"></label>
      <div class="grid2"><label class="f"><span>From name <em>blank = clinic name</em></span><input data-o="set" data-k="sender.fromName" value="${esc(s.sender.fromName)}" maxlength="80"></label>
      <label class="f"><span>Replies go to</span><input type="email" data-o="set" data-k="sender.replyTo" value="${esc(s.sender.replyTo)}" placeholder="reception@yourclinic.co.nz"></label></div>
      <p class="hint">${m.newsletterOwn ? `Appointment emails are sent from <b>${esc(m.fromEmail)}</b>, newsletters from <b>${esc(m.newsletterFromEmail)}</b>.` : `Emails are sent from <b>${esc(m.fromEmail || "the sending address")}</b>.`} Set “Replies go to” to your reception or shared clinic mailbox. If you leave it blank, replies use the email in Branding, or the sending address if neither is set.</p></div></div>
    <div class="card"><h2>Quiet hours</h2><div class="inline">Don't send between <select data-o="set" data-k="quiet.from" data-t="int">${Array.from({ length: 24 }, (_, h) => opt(h, hr(h), s.quiet.from)).join("")}</select> and <select data-o="set" data-k="quiet.to" data-t="int">${Array.from({ length: 24 }, (_, h) => opt(h, hr(h), s.quiet.to)).join("")}</select></div>
      <p class="hint" style="margin-top:8px">Clinic time (${esc(tz())}). Anything due overnight waits for the morning.</p></div>
    <div class="card"><h2>Locations</h2>${L?.locations?.length ? `<div class="stack">${L.locations.map((l) => `<div class="locrow"><div class="lochead"><b>${esc(l.name)}</b> <span class="muted small">${esc(l.address)}</span></div><div class="grid2">
        <label class="f"><span>Parking</span><input data-loc="${esc(l.id)}" data-lk="parking" value="${esc(s.locations[l.id]?.parking || "")}" placeholder="e.g. Free parking at the back" maxlength="200"></label>
        <label class="f"><span>Getting in <em>optional</em></span><input data-loc="${esc(l.id)}" data-lk="access" value="${esc(s.locations[l.id]?.access || "")}" placeholder="e.g. Use the side door by the pool" maxlength="200"></label>
        <label class="f"><span>Phone <em>blank = the clinic's</em></span><input data-loc="${esc(l.id)}" data-lk="phone" value="${esc(s.locations[l.id]?.phone || "")}" placeholder="${esc(clinic().settings.brand.phone || "09 123 4567")}" maxlength="40"></label>
        <label class="f"><span>Review link <em>blank = the clinic's</em></span><input data-loc="${esc(l.id)}" data-lk="reviewUrl" value="${esc(s.locations[l.id]?.reviewUrl || "")}" placeholder="https://g.page/r/…"></label>
        <label class="f"><span>Booking link <em>optional</em></span><input data-loc="${esc(l.id)}" data-lk="bookingUrl" value="${esc(s.locations[l.id]?.bookingUrl || "")}" placeholder="${clinicLinkHint()}"></label></div></div>`).join("")}</div><p class="hint" style="margin-top:8px">Parking and getting in show in the appointment details block; {phone} and {review_url} use the location's own when set. A location's booking link is used when the practitioner has none of their own. A Cliniko booking page fills in the location, practitioner and appointment type for the patient.</p>` : `<p class="muted">${L?.error ? esc(L.error) : L ? "No locations in Cliniko." : "Loading from Cliniko…"}</p>`}</div>
    <div class="card"><h2>Booking links</h2>${L?.practitioners?.length ? `<p class="hint" style="margin:-4px 0 12px">The <b>Book again</b> button in a cancellation, missed-visit or "it's been a while" email goes to the booking page of the practitioner they saw. Leave a practitioner blank to use the location's link, then the clinic's (Branding).</p><div class="stack">${L.practitioners.map((p) => `<label class="f"><span>${esc(p.name)}</span><input data-prac="${esc(p.id)}" value="${esc(s.practitioners[p.id]?.bookingUrl || "")}" placeholder="${clinicLinkHint()}"></label>`).join("")}</div>` : `<p class="muted">${L?.error ? esc(L.error) : L ? "No practitioners in Cliniko." : "Loading from Cliniko…"}</p>`}</div>
    <div class="card"><h2>Clinic</h2><div class="stack"><label class="f"><span>Name</span><input data-o="set" data-k="name" value="${esc(s.name)}" maxlength="120"></label>
      <label class="check"><input type="checkbox" data-o="set" data-k="active"${s.active ? " checked" : ""}><span>Sending is on<small>Untick to pause every email for this clinic.</small></span></label></div></div>
    <div class="savebar"><button data-act="saveset">${I.check}Save settings</button><span class="msg" id="savemsg">${S.dirty ? "Changes not saved yet" : ""}</span></div>
  </div><div>
    <div class="card"><h2>Set-up checks</h2><div class="ok-list">
      ${check(Boolean(L && !L.error), "Cliniko", L?.error ? esc(L.error) : L ? "Connected. Clinic details loaded." : "Checking the connection…")}
      ${check(!!m.fromEmail, "Sending address", m.fromEmail ? esc(m.fromEmail) : "FROM_EMAIL isn't set.")}
      ${check(!!m.newsletterOwn, "Newsletter address", m.newsletterOwn ? `Newsletters go from ${esc(m.newsletterFromEmail)}, so their bounces and spam reports can't affect your appointment emails.`
        : m.newsletterFromBad ? "NEWSLETTER_FROM_EMAIL isn't an email address, so newsletters go from the main sending address."
        : "Optional: newsletters go from the main sending address. Verify a domain of their own in Resend (e.g. news.yourdomain) and put an address on it in NEWSLETTER_FROM_EMAIL.")}
      ${check(!!m.appUrl, "Opens and clicks", m.appUrl ? `Tracked through ${esc(m.appUrl)}` : "No address to track through.")}
      ${check(m.webhook, "Bounces and spam reports", m.webhook ? "Resend tells us about bounces." : `Optional: add a webhook in Resend to <b>${esc(m.appUrl)}/api/resend</b> and put its signing secret in RESEND_WEBHOOK_SECRET.`)}
      ${check(!m.dryRun, "Really sending", m.dryRun ? "Dry run is on (MESSENGER_DRY_RUN=1) — nothing is emailed." : "Emails are really sent.")}
    </div><div class="inline" style="margin-top:14px"><button class="ghost" data-act="run">${I.refresh}Check Cliniko now</button><span class="small muted" id="runmsg">${clinic().checkedAt ? "Last checked " + esc(when(clinic().checkedAt)) : "Not checked yet"}</span></div></div>
    <div class="card"><h2>Stopped addresses</h2><div id="sup"><p class="muted">Loading…</p></div></div>
  </div></div>`);
  drawSup();
}
function clinicLinkHint() {
  const b = clinic().settings.brand;
  return b.bookingUrl || b.website ? "Blank = the clinic's link" : "https://";
}
function drawSup() {
  const el = $("#sup"); if (!el) return;
  if (!S.sup) return;
  const why = { bounced: "Bounced", complained: "Marked as spam", unsubscribed: "Unsubscribed" };
  el.innerHTML = S.sup.length ? `<div class="list">${S.sup.map((r) => `<div class="li"><div class="t"><b>${esc(r.email)}</b><div>${why[r.reason] || "Unsubscribed"}${r.scope === "marketing" ? " from marketing only" : ""} · ${esc(when(r.created_at))}</div></div><button class="quiet" data-act="unsup" data-email="${esc(r.email)}">Allow again</button></div>`).join("")}</div>`
    : `<p class="muted">Nobody has unsubscribed or bounced. Every email carries an unsubscribe link; patients who use it are listed here and not emailed again.</p>`;
}

/* ---------- add a clinic ---------- */
function addClinic() {
  const zones = ["Pacific/Auckland", "Pacific/Chatham", "Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Adelaide", "Australia/Perth", "Australia/Hobart", "Australia/Darwin", "Europe/London", "America/Toronto", "America/Vancouver"];
  page(pageHead("Add a clinic", "Connect a Cliniko account. Nothing is sent to patients until you switch it to live.") + `<form class="card stack" data-form="add" style="max-width:640px">
    <label class="f"><span>Cliniko API key <em>Cliniko → My info → Manage API keys</em></span><input name="key" type="password" autocomplete="off" required></label>
    <div class="grid2"><label class="f"><span>Clinic name <em>optional — read from Cliniko</em></span><input name="name" maxlength="120"></label>
    <label class="f"><span>Time zone</span><select name="timezone">${zones.map((z) => opt(z, z.replace(/_/g, " "), "Pacific/Auckland")).join("")}</select></label></div>
    <label class="f"><span>Send test emails to</span><input name="testEmail" type="email" placeholder="you@yourclinic.co.nz"></label>
    <div class="inline"><button type="submit">Add clinic</button><span class="small err" id="adderr"></span></div></form>`);
}

/* ---------- shared controls ---------- */
function seg(key, opts, cur, o = "days", rr = false) {
  return `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-act="set" data-o="${o}" data-k="${key}" data-v="${esc(v)}"${rr ? ' data-rr="1"' : ""} class="${String(v) === String(cur) ? "on" : ""}">${esc(l)}</button>`).join("")}</div>`;
}
function target(o) { return o === "brand" ? S.brand : o === "set" ? S.set : o === "ui" ? S : S.edit; }
function setPath(obj, path, val) {
  const ks = path.split("."); let x = obj;
  for (const k of ks.slice(0, -1)) { if (x[k] == null) x[k] = {}; x = x[k]; }
  x[ks[ks.length - 1]] = val;
}
function dirty() { if ($("#campaign-size")) scheduleCount(); S.dirty = true; const m = $("#savemsg"); if (m) m.textContent = "Changes not saved yet"; }
function afterChange(o, k, rr) {
  if (o === "days") return;
  if (o === "ui" && k === "ui.view") { $("#pv")?.classList.toggle("phone", S.ui.view === "phone"); $$("#pv .seg button").forEach((b) => b.classList.toggle("on", b.dataset.v === S.ui.view)); return; }
  if (o === "ui" && k === "ui.pvMsg") { schedulePreview(0); return; }
  if (o === "ui") { // the who-picker modes
    const w = S.edit.who;
    if (S.ui.typesPick === "all") w.types = []; else w.typesMode = S.ui.typesPick;
    if (S.ui.pracPick === "all") w.practitioners = [];
    if (S.ui.locPick === "all") w.locations = [];
    if (S.ui.reasonPick === "all") w.reasons = [];
    else if (!Array.isArray(w.reasons)) w.reasons = [];
    dirty(); drawEditor(); return;
  }
  if (o !== "days") dirty();
  if (o === "edit") {
    if (k === "trigger") {
      S.edit.timing = clone(DEF_TIMING[S.edit.trigger]);
      if (S.edit.trigger === "paid") { const w = S.edit.who; w.patients = "all"; w.billedTo ||= "patient"; w.skipPayers ||= []; S.edit.options.marketing = false; S.edit.options.pdf ??= true; }
    }
    if (k === "timing.mode") {
      const d = clone(DEF_TIMING[S.edit.trigger]), m = S.edit.timing.mode, tr = S.edit.trigger;
      S.edit.timing = tr === "before" ? (m === "hours" ? { mode: "hours", hours: 2 } : d)
        : tr === "cancelled" ? (m === "day" ? { mode: "day", days: 3, hour: 10 } : d)
        : (m === "day" ? { mode: "day", days: 1, hour: 10 } : d);
    }
    if (k === "who.campaignAudience.visitMonths") { // what for / who with / where describe a visit, so they go when visits stop mattering
      const w = S.edit.who, a = w.campaignAudience;
      if (!a.visitMonths) { w.types = []; w.practitioners = []; w.locations = []; a.categories = []; }
      else if (a.notSeenMonths >= a.visitMonths) a.notSeenMonths = 0;
    }
    if (rr || k === "on") return drawEditor();
    if (k === "name") { const h = $(".top h1"); if (h) h.textContent = S.edit.name || "Message"; }
    if (/\.(width|size)$/.test(k)) { const lab = document.activeElement?.closest(".f")?.querySelector("em"); if (lab) lab.textContent = getPath(S.edit, k) + (k.endsWith("width") ? "%" : "px"); }
    schedulePreview();
  }
  if (o === "brand") { if (rr || k === "header" || /Size|Align|Shape|corners/.test(k)) return drawBranding(); schedulePreview(); }
  if (o === "set" && rr) drawSettings();
}
const getPath = (obj, path) => path.split(".").reduce((x, k) => (x == null ? x : x[k]), obj);

/* ---------- events ---------- */
let lastField = null;
document.addEventListener("focusin", (e) => { if (e.target.matches("input[data-k]:not([type=range]):not([type=color]):not([type=checkbox]), textarea[data-k]")) lastField = e.target; });

function bind(el) {
  const o = el.dataset.o || "edit", k = el.dataset.k;
  let v = el.type === "checkbox" ? el.checked : el.value;
  if (el.dataset.t === "int") v = Number(v);
  if (el.dataset.t === "list") v = String(v).split(",").map((x) => x.trim()).filter(Boolean);
  if (o === "brand" && el.type === "text" && /colour|background|card|heading|text$/i.test(k) && k !== "text") {
    if (v === "" && k === "buttonColour") { /* blank = main colour */ } else if (!/^#[0-9a-f]{6}$/i.test(v)) return;
  }
  setPath(target(o), o === "ui" ? k : k, v);
  $$(`[data-o="${o}"][data-k="${k}"]`).forEach((x) => { if (x !== el && x.type !== "checkbox" && x.tagName !== "BUTTON") x.value = v; });
  afterChange(o, k, el.dataset.rr);
}
document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.matches("[data-k]") && el.tagName !== "SELECT" && el.type !== "checkbox") bind(el);
  if (el.id === "actq") { clearTimeout(S.qT); S.qT = setTimeout(() => { S.act.q = el.value; loadActivity(false); }, 350); }
  if (el.dataset.loc) { const loc = S.set.locations[el.dataset.loc] ||= {}; loc[el.dataset.lk || "parking"] = el.value; dirty(); }
  if (el.dataset.prac) { S.set.practitioners[el.dataset.prac] = { bookingUrl: el.value }; dirty(); }
});
document.addEventListener("change", async (e) => {
  const el = e.target;
  if (el.matches("[data-k]") && (el.tagName === "SELECT" || el.type === "checkbox")) return bind(el);
  if (el.dataset.list) {
    const arr = getPath(S.edit, el.dataset.list);
    const i = arr.indexOf(el.value);
    if (el.checked && i < 0) arr.push(el.value); else if (!el.checked && i >= 0) arr.splice(i, 1);
    const count = el.closest(".fold")?.querySelector("[data-count]"); if (count) count.textContent = chosenText(arr.length);
    dirty(); schedulePreview(); return;
  }
  if (el.dataset.act === "clinic") {
    if (S.dirty && !confirm("You have changes that aren't saved. Switch clinic anyway?")) { el.value = S.cid; return; }
    S.cid = el.value; keep.set(localStorage, "fm_clinic", S.cid); S.lists = S.assets = S.dash = S.sup = null; S.dirty = false; S.act.rows = []; S.act.kind = "";
    location.hash = "#/" + (S.route.split("/")[0] || "overview"); route(); return;
  }
  if (el.dataset.act === "toggle") {
    const list = clone(clinic().settings.messages), m = list.find((x) => x.id === el.dataset.mid);
    m.on = el.checked;
    try { const d = await post("settings", { settings: { messages: list } }); refreshClinic(d.clinic); toast(`${m.name} is ${m.on ? "on" : "off"}`); messages(); } catch (er) { el.checked = !el.checked; fail(er); }
    return;
  }
  if (el.id === "actkind") { S.act.kind = el.value; loadActivity(false); return; }
  if (el.dataset.import) { const file = el.files?.[0]; el.value = ""; if (file) readImport(file).catch(fail); return; }
  if (el.dataset.imp && S.imp) { S.imp.use[el.dataset.imp] = el.checked; drawImport(); return; }
  if (el.dataset.up) {
    const file = el.files?.[0]; if (!file) return;
    const [kind, idx] = el.dataset.up.split(":");
    try {
      toast("Uploading…");
      const dataUrl = await prepImage(file, ["logo","logoDark"].includes(kind) ? 720 : 1200, ["logo","logoDark"].includes(kind) ? 300 : 1600);
      const up = await post("upload", { dataUrl, name: file.name });
      S.assets = null; loadAssets().catch(() => {});
      if (["logo","logoDark"].includes(kind)) { S.brand[kind] = up.ref; dirty(); drawBranding(); }
      else { S.edit.content.blocks[Number(idx)].src = up.ref; S.ui.pick = null; dirty(); drawEditor(); }
      toast("Picture added");
    } catch (er) { fail(er); }
  }
});

document.addEventListener("toggle", (e) => { const d = e.target; if (d.dataset?.fold) (S.ui.folds ||= {})[d.dataset.fold] = d.open; }, true);

document.addEventListener("submit", async (e) => {
  const f = e.target.closest("form[data-form]"); if (!f) return;
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(f));
  if (f.dataset.form === "signin") { S.secret = fd.secret; keep.set(sessionStorage, "fm_secret", S.secret); boot(); return; }
  if (f.dataset.form === "add") {
    const btn = f.querySelector("button[type=submit]"); btn.disabled = true; $("#adderr").textContent = "";
    try {
      const d = await api("create", { method: "POST", body: fd });
      S.clinics.push(d.clinic); S.cid = d.clinic.id; keep.set(localStorage, "fm_clinic", S.cid); S.lists = S.assets = S.dash = null;
      shell(); location.hash = "#/messages"; toast(`${d.clinic.name} added — in test mode`);
    } catch (er) { $("#adderr").textContent = er.message; btn.disabled = false; }
  }
});

const ACT = {
  // Newsletters page.
  async copystart(el) {
    el.disabled = true;
    try { const d = await post("patient-copy-start"); N.copy = d.copy; N.cid = S.cid; $("#news").innerHTML = newsHtml(); stepPatientCopy(); }
    catch (e) { fail(e); el.disabled = false; }
  },
  async copystop(el) {
    if (!confirm("Stop keeping a copy of your patient list? The copy is deleted, and newsletters can't be counted or sent until you copy it again.")) return;
    el.disabled = true;
    try { const d = await post("patient-copy-stop"); N.copy = d.copy; N.counts = {}; $("#news").innerHTML = newsHtml(); toast("Patient copy deleted"); }
    catch (e) { fail(e); el.disabled = false; }
  },
  async newssend(el) {
    const draft = clinic().settings.messages.find((m) => m.id === el.dataset.id);
    if (!draft) return;
    el.disabled = true;
    try {
      const r = await post("newsletter-count", { draftId: draft.id, names: names() });
      if (!r.ready) { toast("Your patient list is still being copied from Cliniko.", true); return; }
      if (!r.count) { toast("Nobody in this group takes marketing emails.", true); return; }
      if (!confirm(`Send “${draft.name}” to ${patients(r.count)} now?\n\nSubject: ${draft.content.subject}\nFor: ${r.summary}${S.meta.newsletterFromEmail ? `\nFrom: ${S.meta.newsletterFromEmail}` : ""}\n\nIt goes out over the next few minutes. You can stop it while it's sending, but an email that has gone can't be taken back.`)) return;
      let body = { draftId: draft.id, expect: r.count };
      for (let i = 0; i < 3; i++) {
        try {
          const d = await post("newsletter-send", body);
          toast(`Sending to ${patients(d.total)}`);
          await loadNews();
          return;
        } catch (e) {
          if (e.body?.changed) { if (!confirm(e.message)) return; body = { ...body, expect: e.body.count }; continue; }
          if (e.body?.recent) {
            if (!confirm(`“${draft.name}” was sent to ${patients(e.body.recent.total)} ${when(e.body.recent.at)}. Send it again anyway?`)) return;
            body = { ...body, again: true }; continue;
          }
          throw e;
        }
      }
    } catch (e) { fail(e); } finally { if (el.isConnected) el.disabled = !!sendBlock(); }
  },
  async newsstop(el) {
    if (!confirm("Stop this newsletter? Anyone it hasn't reached yet won't get it.")) return;
    el.disabled = true;
    try { await post("newsletter-stop", { newsletterId: el.dataset.id }); toast("Stopped"); await loadNews(); }
    catch (e) { fail(e); el.disabled = false; }
  },
  editortab(el) { S.ui.editorTab = el.dataset.v; drawEditor(); },
  export: () => exportFile(),
  doimport: (el) => { el.disabled = true; doImport().catch(fail).finally(() => { el.disabled = false; }); },
  cancelimport: () => { S.imp = null; drawImport(); },
  menu() { document.body.classList.toggle("menu-open"); },
  signout(el, e) { e.preventDefault(); signOut(""); },
  set(el) {
    const o = el.dataset.o, k = el.dataset.k, raw = el.dataset.v;
    if (o === "days") { S.days = Number(raw); keep.set(localStorage, "fm_days", S.days); (S.route === "feedback" ? feedback : overview)(); return; }
    if (o === "set" && k === "mode" && raw === "live" && S.set.mode !== "live" && !confirm("Live mode emails real patients from now on. Have you sent yourself a test of each message that's switched on?")) return;
    setPath(target(o), k, /^\d+$/.test(raw) && k.endsWith("hours") ? Number(raw) : raw);
    el.parentElement.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === el));
    afterChange(o, k, el.dataset.rr);
  },
  newmenu() { const p = $("#newpop"); p.hidden = !p.hidden; },
  newcampaign(el) { S.ui.campaignFormat = el.dataset.format; location.hash = "#/newsletters/new"; },
  dnafee() {
    const blocks = S.edit.content.blocks;
    const text = "A $60 fee applies to late cancellations and missed appointments. If you have questions about the fee, please reply to this email.";
    if (!blocks.some((block) => block.t === "text" && block.text === text)) {
      const firstButton = blocks.findIndex((block) => block.t === "button");
      blocks.splice(firstButton < 0 ? blocks.length : firstButton, 0, { t: "text", text, align: "left" });
    }
    if (!blocks.some((block) => block.t === "button" && block.url === "{booking_url}")) {
      blocks.push({ t: "button", text: "Rebook this appointment", url: "{booking_url}", align: "left" });
    }
    dirty(); drawEditor();
  },
  new(el) { S.ui.newTrigger = el.dataset.trigger; location.hash = "#/messages/new"; },
  addblock(el) {
    const t = el.dataset.type, b = { heading: { t, text: "A heading", align: "left" }, text: { t, text: "", align: "left" }, button: { t, text: "Book online", url: "{booking_url}", align: "left" }, image: { t, src: "", alt: "", url: "", width: 100, align: "center" }, video: { t, url: "", text: "Watch the video" }, details: { t }, receipt: { t }, score: { t, question: "How likely are you to recommend {clinic} to a friend or family member?", low: "Not likely", high: "Very likely" }, form: { t, lead: "Please fill in your form before your visit. It only takes a few minutes.", text: "Fill in my form", note: "This link is just for you, so please don't forward it.", url: "", skipDone: true, align: "left" }, divider: { t }, spacer: { t, size: 20 } }[t];
    S.edit.content.blocks.push(b); dirty(); drawEditor();
    const cards = $$(".blk"); cards[cards.length - 1]?.scrollIntoView({ block: "center", behavior: "smooth" });
    if (t === "image") { S.ui.pick = S.edit.content.blocks.length - 1; drawEditor(); }
  },
  mv(el) { const i = Number(el.dataset.i), j = i + Number(el.dataset.d), bl = S.edit.content.blocks; [bl[i], bl[j]] = [bl[j], bl[i]]; dirty(); drawEditor(); },
  rmblock(el) { S.edit.content.blocks.splice(Number(el.dataset.i), 1); S.ui.pick = null; dirty(); drawEditor(); },
  seturl(el) { S.edit.content.blocks[Number(el.dataset.i)].url = el.dataset.v; dirty(); drawEditor(); },
  pickimg(el) { const i = Number(el.dataset.i); S.ui.pick = S.ui.pick === i ? null : i; if (!S.assets) loadAssets().then(drawEditor).catch(fail); drawEditor(); },
  useasset(el) { S.edit.content.blocks[Number(el.dataset.i)].src = el.dataset.ref; S.ui.pick = null; dirty(); drawEditor(); },
  clearimg(el) { S.edit.content.blocks[Number(el.dataset.i)].src = ""; dirty(); drawEditor(); },
  tag(el) {
    const f = lastField && document.body.contains(lastField) ? lastField : $("#e-subject");
    if (!f) return;
    const t = `{${el.dataset.tag}}`, s = f.selectionStart ?? f.value.length, e2 = f.selectionEnd ?? s;
    f.value = f.value.slice(0, s) + t + f.value.slice(e2); f.focus(); f.setSelectionRange(s + t.length, s + t.length);
    f.dispatchEvent(new Event("input", { bubbles: true }));
  },
  restore() {
    const b = S.meta.builtins.find((x) => x.id === S.edit.id);
    if (!b || !confirm("Put back the original subject and words for this message? Your timing and who-gets-it settings stay.")) return;
    S.edit.content = clone(b.content); dirty(); drawEditor();
  },
  async save(el) {
    el.disabled = true;
    const list = clone(clinic().settings.messages), r = clone(S.edit); delete r.isNew;
    const i = list.findIndex((m) => m.id === r.id); if (i >= 0) list[i] = r; else list.push(r);
    try {
      const d = await post("settings", { settings: { messages: list } }); refreshClinic(d.clinic);
      const wasNew = S.edit.isNew;
      S.edit = clone(clinic().settings.messages.find((m) => m.id === r.id)); S.dirty = false;
      toast("Saved");
      if (wasNew) {
        const section = r.trigger === "campaign" ? "newsletters" : "messages";
        S.route = section + "/" + r.id;
        history.replaceState(null, "", "#/" + section + "/" + encodeURIComponent(r.id));
      }
      drawEditor();
    } catch (er) { fail(er); el.disabled = false; }
  },
  async testsend(el) {
    el.disabled = true;
    try { const d = await post("test-send", { rule: S.edit, settings: { brand: clinic().settings.brand } }); toast(d.dryRun ? `Dry run: a test to ${d.to} was logged, not emailed` : d.fromNote ? `Test sent to ${d.to}, but ${d.fromNote}` : `Test sent to ${d.to}`, !!d.fromNote); }
    catch (er) { fail(er); }
    el.disabled = false;
  },
  async samplepdf(el) {
    el.disabled = true;
    try {
      const d = await post("pdf", { rule: S.edit, settings: { brand: clinic().settings.brand } });
      const bytes = Uint8Array.from(atob(d.content), (ch) => ch.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      const a = document.createElement("a"); a.href = url; a.download = d.filename.replace(/\.pdf$/, "-sample.pdf");
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (er) { fail(er); }
    el.disabled = false;
  },
  async delete() {
    if (!confirm(`Delete "${S.edit.name}"? Anything it has scheduled won't be sent.`)) return;
    const list = clinic().settings.messages.filter((m) => m.id !== S.edit.id);
    try { const d = await post("settings", { settings: { messages: list } }); refreshClinic(d.clinic); S.dirty = false; toast("Deleted"); location.hash = S.edit.trigger === "campaign" ? "#/newsletters" : "#/messages"; } catch (er) { fail(er); }
  },
  emailtheme(el) { const theme = EMAIL_THEMES[Number(el.dataset.v)]; if (!theme) return; const [, , header, buttonShape, corners, logoAlign] = theme; Object.assign(S.brand,{header,buttonShape,corners,logoAlign}); dirty(); drawBranding(); },
  preset(el) { S.brand.colour = el.dataset.c; S.brand.background = el.dataset.bg; S.brand.buttonColour = ""; dirty(); drawBranding(); },
  nologo(el) { const key = el.dataset.key === "logoDark" ? "logoDark" : "logo"; S.brand[key] = ""; dirty(); drawBranding(); },
  // Framed in Flow Forms: ask the page around us to hand over the clinic's Flow Forms logo, colour
  // and practice details. It goes server to server; this page only hears what was taken.
  async flowbrand(el) {
    if (S.dirty && !confirm("You have branding changes that aren't saved. Bring in your Flow Forms branding anyway?")) return;
    el.disabled = true;
    const got = await new Promise((ok) => {
      const t = setTimeout(() => { pass.brand = null; ok(null); }, 30000);
      pass.brand = (v) => { clearTimeout(t); ok(v); };
      window.parent.postMessage({ flowMessenger: "brand" }, pass.origin || "*");
    });
    el.disabled = false;
    if (!Array.isArray(got)) return toast("We couldn't reach Flow Forms just now. Try again in a moment.", true);
    if (!got.length) return toast("There's no logo or colour saved in Flow Forms' Branding yet.", true);
    try { const all = await api(""); S.clinics = all.clinics; S.dirty = false; branding(); toast(`Brought in from Flow Forms: ${got.join(", ")}`); }
    catch (er) { fail(er); }
  },
  async savebrand(el) {
    el.disabled = true;
    try { const d = await post("settings", { settings: { brand: S.brand } }); refreshClinic(d.clinic); S.brand = clone(clinic().settings.brand); S.dirty = false; toast("Branding saved"); drawBranding(); }
    catch (er) { fail(er); el.disabled = false; }
  },
  async saveset(el) {
    const s = S.set;
    const badLink = (u) => u && !/^(https?:\/\/|www\.)\S+$/i.test(String(u).trim());
    const L = S.lists || {}, nm = (list, id) => (list || []).find((x) => x.id === id)?.name || "A";
    const bad = [...Object.entries(s.practitioners || {}).filter(([, v]) => badLink(v.bookingUrl)).map(([id]) => nm(L.practitioners, id)),
      ...Object.entries(s.locations || {}).filter(([, v]) => badLink(v.bookingUrl)).map(([id]) => nm(L.locations, id))];
    if (bad.length) return fail(new Error(`${bad[0]}'s booking link should start with https://`));
    el.disabled = true;
    try {
      const d = await post("settings", { name: s.name, active: !!s.active, settings: { mode: s.mode, testEmail: s.testEmail, sender: s.sender, quiet: s.quiet, locations: s.locations, practitioners: s.practitioners } });
      refreshClinic(d.clinic); S.dirty = false; toast("Settings saved");
      const sel = $(".clinicpick select option[value='" + S.cid + "']"); if (sel) sel.textContent = d.clinic.name;
      settings();
    } catch (er) { fail(er); el.disabled = false; }
  },
  async run(el) {
    el.disabled = true; $("#runmsg").textContent = "Checking…";
    try {
      const d = await post("run");
      const ch = d.check || {};
      $("#runmsg").textContent = `Checked: ${plural(ch.queued || 0, "email")} scheduled, ${plural(d.sent?.sent || 0, "email")} sent.`;
      const all = await api(""); S.clinics = all.clinics;
    } catch (er) { $("#runmsg").textContent = ""; fail(er); }
    el.disabled = false;
  },
  async unsup(el) {
    if (!confirm(`Email ${el.dataset.email} again? Only do this if they've asked to hear from you.`)) return;
    try { await post("unsuppress", { email: el.dataset.email }); S.sup = S.sup.filter((r) => r.email !== el.dataset.email); drawSup(); toast("They'll get emails again"); } catch (er) { fail(er); }
  },
  status(el) { S.act.status = el.dataset.v; $$(".chips button").forEach((b) => b.classList.toggle("on", b === el)); loadActivity(false); },
  actmore() { loadActivity(true); },
  actrefresh() { loadActivity(false); },
  fbband(el) { S.fb.band = el.dataset.v; $$(".chips button").forEach((b) => b.classList.toggle("on", b === el)); loadFeedback(false); },
  fbmore() { loadFeedback(true); },
};
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-status]"); if (a) keep.set(sessionStorage, "fm_status", a.dataset.status);
  if (!e.target.closest(".menu")) { const p = $("#newpop"); if (p) p.hidden = true; }
  const el = e.target.closest("[data-act]");
  if (!el || el.tagName === "SELECT" || (el.tagName === "INPUT" && el.type !== "button")) return;
  const fn = ACT[el.dataset.act]; if (!fn) return;
  if (el.tagName === "BUTTON" || el.tagName === "A") e.preventDefault();
  fn(el, e);
});
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();

/* ---------- pictures ---------- */
function readDataUrl(file) { return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); }); }
async function prepImage(file, maxW, maxH) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error("Please choose a PNG, JPEG, GIF or WebP picture.");
  if (file.type === "image/gif" && file.size <= 1.4e6) return readDataUrl(file); // keep any animation
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("That picture couldn't be read.")); i.src = url; });
    const k = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    let d = file.type === "image/jpeg" ? c.toDataURL("image/jpeg", 0.86) : c.toDataURL("image/png");
    if (d.length > 1.9e6) d = c.toDataURL("image/jpeg", 0.82);
    if (d.length > 1.95e6) throw new Error("That picture is too big even after shrinking it.");
    return d;
  } finally { URL.revokeObjectURL(url); }
}
