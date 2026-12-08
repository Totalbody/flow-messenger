import { test } from "node:test";
import assert from "node:assert/strict";
import { messagesOf, normaliseRule, BUILTINS, FORM_DEFAULTS } from "../src/messages.js";
import { renderEmail } from "../src/templates.js";
import { formLinkFor, formNote } from "../src/flow-forms.js";
import { makeFlowPass, readFlowPass } from "../src/flow-link.js";

process.env.MESSENGER_SEAL_KEY ||= "x".repeat(40);
process.env.FLOW_LINK_SECRET = "f".repeat(40);
const FC = "11111111-2222-4333-8444-555555555555";
const welcome = messagesOf([]).find((m) => m.id === "welcome");
const data = { clinic: "Harbour Physio", tz: "Pacific/Auckland", firstName: "Jamie", startsAt: "2026-12-10T21:30:00Z", when: "Friday" };
const opts = { appUrl: "https://messenger.example", token: "tok" };

test("the welcome has a form button, which shows only with a link", () => {
  const fb = welcome.content.blocks.find((b) => b.t === "form");
  assert.deepEqual({ ...fb, align: undefined }, { t: "form", ...FORM_DEFAULTS, url: "", skipDone: true, align: undefined });
  const none = renderEmail(welcome, data, {}, opts);
  assert.ok(!none.html.includes(FORM_DEFAULTS.text) && !none.text.includes(FORM_DEFAULTS.text));
});

test("their own link goes in as it is (no click tracking), with the note under it", () => {
  const url = "https://intake.example/f/harbour/general?t=abc123";
  const m = renderEmail(welcome, { ...data, form: { url, own: true } }, {}, opts);
  assert.ok(m.html.includes(`href="${url}"`));
  assert.ok(m.html.includes(FORM_DEFAULTS.lead) && m.html.includes("don&#39;t forward") || m.html.includes("don't forward"));
  assert.ok(m.text.includes(`${FORM_DEFAULTS.text}: ${url}`));
});

test("already filled in: no button; a plain address: no 'just for you' note", () => {
  const rule = normaliseRule({ ...welcome, content: { ...welcome.content, blocks: [...welcome.content.blocks.filter((b) => b.t !== "form"), { t: "form", url: "https://forms.example/general" }] } }, BUILTINS[0]);
  const skip = renderEmail(rule, { ...data, form: { skip: "on file" } }, {}, opts);
  assert.ok(!skip.html.includes(FORM_DEFAULTS.text));
  const plain = renderEmail(rule, data, {}, opts);
  assert.ok(plain.html.includes(FORM_DEFAULTS.text) && !plain.html.includes("forward it"));
  assert.ok(!plain.html.includes('href="https://forms.example/general"')); // a typed address is tracked like any button
});

test("a form block is cleaned: http(s) fallback only, words capped", () => {
  const r = normaliseRule({ ...welcome, content: { ...welcome.content, blocks: [{ t: "form", text: "", url: "javascript:alert(1)", skipDone: false, lead: "x".repeat(900) }] } }, BUILTINS[0]);
  const b = r.content.blocks[0];
  assert.equal(b.text, FORM_DEFAULTS.text); assert.equal(b.url, ""); assert.equal(b.skipDone, false); assert.equal(b.lead.length, 400);
});

test("asking Flow Forms: a 'msg' pass Messenger itself never accepts, and every answer handled", async () => {
  let sent;
  const fake = (body, status = 200) => async (url, init) => { sent = { url, init }; return { ok: status < 300, status, json: async () => body }; };
  let r = await formLinkFor({ flowClinicId: FC, patientId: "77", appointmentId: "88", test: false }, { fetchImpl: fake({ url: "https://intake.example/f/h/general?t=x" }) });
  assert.deepEqual(r, { url: "https://intake.example/f/h/general?t=x", own: true });
  assert.equal(sent.url, "https://app.flowforms.nz/api/messenger/form-link");
  const pass = sent.init.headers.Authorization.slice(7);
  assert.equal(readFlowPass(pass, process.env.FLOW_LINK_SECRET), null); // not usable against Messenger
  assert.deepEqual(JSON.parse(sent.init.body), { patientId: "77", appointmentId: "88", test: false, skipDone: true });
  assert.deepEqual(await formLinkFor({ flowClinicId: FC }, { fetchImpl: fake({ url: "https://intake.example/f/h/general" }) }), { url: "https://intake.example/f/h/general", own: false });
  assert.deepEqual(await formLinkFor({ flowClinicId: FC }, { fetchImpl: fake({ skip: "on file" }) }), { skip: "on file" });
  assert.deepEqual(await formLinkFor({ flowClinicId: FC }, { fetchImpl: fake({ url: "javascript:x" }) }), { none: "no form" });
  assert.deepEqual(await formLinkFor({ flowClinicId: FC }, { fetchImpl: fake({}, 401) }), { none: "Flow Forms answered 401" });
  assert.deepEqual(await formLinkFor({ flowClinicId: FC }, { fetchImpl: async () => { throw new Error("x"); } }), { none: "couldn't reach Flow Forms" });
  assert.deepEqual(await formLinkFor({ flowClinicId: null }), { none: "not linked to Flow Forms" });
  assert.equal(formNote({ skip: "on file" }), "form button left out: they've already filled it in");
  assert.equal(formNote({ url: "https://x", own: true }), "with their own form link");
  assert.ok(makeFlowPass(FC, "msg", process.env.FLOW_LINK_SECRET, 60).startsWith("fl1."));
});
