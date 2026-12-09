// One email, built from a rule and the details of who it is for: the address it goes to (the
// clinic's test address in test mode), the filled-in subject, the HTML and plain text with
// tracked links, the unsubscribe headers and the sender's name. Sending is the caller's job:
// the engine sends one at a time, newsletters a hundred at a time.
import { bookingUrlFor, locationFor } from "./settings.js";
import { renderEmail } from "./templates.js";
import { tokenFor, unsubscribeUrl } from "./track.js";

export function composeEmail({ rowId, rule, data, s, clinicName, toPatient, now, app, form = null }) {
  const test = s.mode !== "live";
  const to = test ? s.testEmail : toPatient;
  if (!to) throw new Error(test ? "Test mode: add a test email address in Settings" : "no email");
  const token = app ? tokenFor(rowId) : null;
  const unsub = app ? unsubscribeUrl(app, token) : null;
  const reason = test ? `This is a test from Flow Messenger${toPatient ? `. In live mode it would go to ${toPatient}` : ""}.` : undefined;
  const full = { ...data, ...(form ? { form } : {}), ...locationFor(s, data), clinic: data.clinic || clinicName, bookingUrl: bookingUrlFor(s, data, { sameAppointment: rule.trigger === "dna" }) };
  const mail = renderEmail(rule, full, s.brand, { appUrl: app, token, unsubscribeUrl: unsub, reason, now });
  return {
    to, test, full,
    subject: test ? `[Test] ${mail.subject}` : mail.subject,
    html: mail.html, text: mail.text,
    headers: unsub ? { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : undefined,
    fromName: s.sender.fromName || s.brand.displayName || clinicName,
    replyTo: s.sender.replyTo || s.brand.email,
  };
}
