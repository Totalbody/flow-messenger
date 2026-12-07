"use strict";
const get = (id) => document.getElementById(id);
const forms = ["email", "verify", "factor", "connect", "complete"];
let email = "", token = "", factorId = "";
function show(id, title, hint) {
  for (const name of forms) get(name).hidden = name !== id;
  get("heading").textContent = title;
  get("hint").textContent = hint;
  get("error").textContent = "";
}
async function request(url, body, credential = "") {
  const response = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json", ...(credential && { Authorization: "Bearer " + credential }) },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Try again shortly.");
  return data;
}
const auth = (action, data, credential) => request("/api/signup-auth", { action, ...data }, credential);
function submit(id, callback) {
  get(id).addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    get("error").textContent = "";
    try { await callback(Object.fromEntries(new FormData(event.currentTarget))); }
    catch (error) { get("error").textContent = error.message; }
    finally { button.disabled = false; }
  });
}
function emailStep() {
  email = token = factorId = "";
  show("email", "Verify your work email", "We’ll send a one-time code to your inbox.");
}
async function factorStep() {
  show("factor", "Set up your authenticator", "Open Authy or another authenticator app.");
  const qr = get("qr"), manual = get("manual"), retry = get("retry-factor");
  qr.hidden = manual.hidden = true;
  qr.removeAttribute("src");
  manual.textContent = "";
  retry.hidden = true;
  get("factor").querySelector('button:not([type])').disabled = true;
  try {
    const data = await auth("factor", {}, token);
    factorId = data.factorId;
    if (data.secret) {
      if (/^data:image\/svg\+xml[;,]/.test(data.qr || "")) {
        qr.src = data.qr;
        qr.hidden = false;
      }
      manual.textContent = "Manual setup key: " + data.secret;
      manual.hidden = false;
      get("hint").textContent = "Scan the QR or enter the manual key, then type the code from your app.";
    } else {
      get("hint").textContent = "Enter the current six-digit code from your authenticator app.";
    }
    get("factor").querySelector('button:not([type])').disabled = false;
  } catch (error) {
    retry.hidden = false;
    get("error").textContent = error.message;
  }
}
submit("email", async (values) => {
  email = values.email.trim();
  await auth("send", { email });
  show("verify", "Check your inbox", "Enter the verification code we sent to " + email + ".");
});
submit("verify", async ({ code }) => {
  token = (await auth("verify", { email, code })).token;
  get("verify").reset();
  await factorStep();
});
submit("factor", async ({ code }) => {
  token = (await auth("mfa", { factorId, code }, token)).token;
  get("factor").reset();
  get("qr").removeAttribute("src");
  get("manual").textContent = "";
  const response = await fetch("/api/clinics", { headers: { Authorization: "Bearer " + token } });
  if (response.ok && (await response.json()).clinics.length) {
    sessionStorage.setItem("fm_secret", token);
    window.location.assign("/");
    return;
  }
  show("connect", "Connect Cliniko", "Your 14-day trial starts in Test mode. You can preview emails before switching on patient sending.");
  get("connect").elements.replyTo.value = email;
});
submit("connect", async ({ key, replyTo }) => {
  const result = await request("/api/onboarding", { key, replyTo }, token);
  get("connect").reset();
  sessionStorage.setItem("fm_secret", token);
  show("complete", "Your clinic is connected", "Open Flow Messenger to customise and test your emails.");
  get("clinic-status").textContent = result.clinic.name + " · Trial ends " + new Date(result.clinic.trialEndsAt)
    .toLocaleDateString("en-NZ", { dateStyle: "medium", timeZone: "Pacific/Auckland" });
  for (const [label, rows] of [["Cliniko locations", result.locations], ["Cliniko practitioners", result.practitioners]]) {
    if (!rows?.length) continue;
    const title = document.createElement("h2"), list = document.createElement("ul");
    title.textContent = label;
    for (const row of rows) {
      const item = document.createElement("li"); item.textContent = row.name; list.append(item);
    }
    get("clinic-lists").append(title, list);
  }
});
get("different-email").addEventListener("click", emailStep);
get("retry-factor").addEventListener("click", factorStep);
fetch("/api/signup-auth").then((response) => {
  if (response.ok) emailStep();
  else show("", "Join the guided pilot", "Self-service signup is unavailable. Request access to get help setting up your clinic.");
}).catch(() => show("", "Join the guided pilot", "We couldn’t check signup availability. Request guided access below."));
