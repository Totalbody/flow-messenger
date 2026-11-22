import { test } from "node:test";
import assert from "node:assert/strict";
import { renderEmail, MESSAGES } from "../src/templates.js";
import { settingsOf } from "../src/settings.js";

const d = { clinic: "Harbour Physio", firstName: "Sam", when: "Tuesday 1 December at 9:30am", practitioner: "Riley Morgan", location: "12 Example Rd", parking: null };

test("every message renders with subject, html and text", () => {
  for (const k of Object.keys(MESSAGES)) {
    const m = renderEmail(k, d, settingsOf({}).brand);
    assert.ok(m.subject.includes("Sam") || m.subject.length > 5, k);
    assert.ok(m.html.includes("Harbour Physio") && m.html.includes("9:30am"), k);
    assert.ok(!m.text.includes("<"), k);
  }
});

test("patient-typed text is escaped", () => {
  const m = renderEmail("confirmation", { ...d, firstName: '<script>x</script>', practitioner: 'O"Brien' }, settingsOf({}).brand);
  assert.ok(!m.html.includes("<script>"));
});

test("an empty detail is left out rather than shown blank", () => {
  const m = renderEmail("welcome", d, settingsOf({}).brand);
  assert.ok(!m.html.includes(">Parking<"));
});

test("a bad brand colour falls back", () => {
  const m = renderEmail("welcome", d, { ...settingsOf({}).brand, colour: "red;background:url(x)" });
  assert.ok(!m.html.includes("url(x)"));
});
