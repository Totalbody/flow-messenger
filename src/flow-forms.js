// Asking Flow Forms for a patient's own form link as an email goes out (owner, 9 Dec: "will messenger be
// able to have the patient id linked in there so the forms are pre filled a bit?"). Flow Forms picks the
// form for the visit (as its iPad does), leaves it out for a patient who has already filled it in, and makes
// a single-use link, filled in from Cliniko and filed straight onto that patient, until the day after the
// visit. The pass is a one-minute "msg" pass (src/flow-link.js format, its own kind, so neither app's other
// passes can ask). The other half is Flow Forms' apps/account/app/api/messenger/form-link/route.ts.
import { makeFlowPass, flowOrigin } from "./flow-link.js";

const secret = () => String(process.env.FLOW_LINK_SECRET || "").trim();
export const formLinksOn = (clinic) => !!(clinic?.flow_clinic_id && secret().length >= 32);

// → { url, own } | { skip: reason } | { none: reason }. Never throws: anything that goes wrong is { none }.
export async function formLinkFor({ flowClinicId, patientId, appointmentId, test, skipDone }, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  if (!flowClinicId || secret().length < 32) return { none: "not linked to Flow Forms" };
  try {
    const r = await fetchImpl(`${flowOrigin()}/api/messenger/form-link`, {
      method: "POST", signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${makeFlowPass(flowClinicId, "msg", secret(), 60)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ patientId: patientId || null, appointmentId: appointmentId || null, test: !!test, skipDone: skipDone !== false }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) return { none: `Flow Forms answered ${r.status}` };
    if (typeof j.url === "string" && /^https:\/\/[^\s"'<>]+$/.test(j.url)) return { url: j.url, own: /[?&]t=/.test(j.url) };
    if (typeof j.skip === "string") return { skip: j.skip.slice(0, 40) };
    return { none: String(j.none || "no form").slice(0, 60) };
  } catch (e) {
    return { none: e?.name === "TimeoutError" ? "Flow Forms didn't answer" : "couldn't reach Flow Forms" };
  }
}

// What the Activity line says about the form button.
export function formNote(f) {
  if (!f) return "";
  if (f.skip === "on file") return "form button left out: they've already filled it in";
  if (f.skip === "seen before") return "form button left out: a regular from before the form's start date";
  if (f.url) return f.own ? "with their own form link" : "with the form's address";
  return `no form button (${f.none})`;
}
