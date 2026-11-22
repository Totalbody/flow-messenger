// Every clinic setting has a default, so a new clinic works on day one.
export const DEFAULTS = {
  brand: { colour: "#1f6f55", header: "solid", font: "serif", logo: null, address: "", phone: "", email: "", website: "" },
  sender: { fromName: null, replyTo: null },
  messages: {
    welcome: { on: true },
    confirmation: { on: true },
    reminder: { on: true, hour: 10 },
  },
  quiet: { from: 21, to: 8 },
  mode: "test",       // "test" sends every message to testEmail; "live" sends to patients
  testEmail: null,
  firstVisitWords: ["initial", "new patient", "first"],
};

export function settingsOf(clinic) {
  const s = clinic?.settings || {};
  return {
    ...DEFAULTS, ...s,
    brand: { ...DEFAULTS.brand, ...(s.brand || {}) },
    sender: { ...DEFAULTS.sender, ...(s.sender || {}) },
    messages: Object.fromEntries(Object.entries(DEFAULTS.messages).map(([k, v]) => [k, { ...v, ...((s.messages || {})[k] || {}) }])),
    quiet: { ...DEFAULTS.quiet, ...(s.quiet || {}) },
  };
}
