// The two sending addresses (src/send.js): newsletters from their own, everything else from the main one.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mainAddress, newsletterAddress, senderInfo, senderRefused, sendEmail, sendBatch } from "../src/send.js";

const env = (vals) => { for (const [k, v] of Object.entries(vals)) { if (v == null) delete process.env[k]; else process.env[k] = v; } };

test("newsletters use their own address when one is set, else the main one", () => {
  env({ FROM_EMAIL: "messages@example.test", NEWSLETTER_FROM_EMAIL: null });
  assert.equal(newsletterAddress(), "messages@example.test");
  assert.deepEqual(senderInfo(), { fromEmail: "messages@example.test", newsletterFromEmail: "messages@example.test", newsletterOwn: false, newsletterFromBad: false });
  env({ NEWSLETTER_FROM_EMAIL: "  news@news.example.test " });
  assert.equal(newsletterAddress(), "news@news.example.test");
  assert.equal(mainAddress(), "messages@example.test");
  assert.equal(senderInfo().newsletterOwn, true);
  env({ NEWSLETTER_FROM_EMAIL: "News <news@news.example.test>" });
  assert.equal(newsletterAddress(), "messages@example.test", "a display name is not an address");
  assert.equal(senderInfo().newsletterFromBad, true);
  env({ NEWSLETTER_FROM_EMAIL: "MESSAGES@example.test" });
  assert.equal(senderInfo().newsletterOwn, false, "the same address in capitals is not a separate one");
});

test("a refusal of the from address is told apart from a refusal of a recipient or a busy Resend", () => {
  const e = (status, message) => Object.assign(new Error(message), { status });
  assert.equal(senderRefused(e(403, "Resend 403: The news.example.test domain is not verified. Please, add and verify your domain on https://resend.com/domains")), true);
  assert.equal(senderRefused(e(422, "Resend 422: Invalid `from` field. The email address needs to follow the `email@example.com` format.")), true);
  assert.equal(senderRefused(e(403, "Resend 403: You can only send testing emails to your own email address. To send emails to other recipients, please verify a domain")), true);
  assert.equal(senderRefused(e(422, "Resend 422: Invalid `to` field. The email address needs to follow the `email@example.com` format.")), false);
  assert.equal(senderRefused(e(429, "Resend 429: Too many requests, domain not verified")), false);
  assert.equal(senderRefused(e(500, "Resend 500: not verified")), false);
  assert.equal(senderRefused(new Error("fetch failed")), false);
});

test("each email goes from the address it names, or the main one", async () => {
  const got = [];
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      const body = JSON.parse(b); got.push({ url: req.url, body });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(req.url.endsWith("/batch") ? { data: body.map((_, i) => ({ id: `b${i}` })) } : { id: "one" }));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  env({ RESEND_API_KEY: "re_test", RESEND_BASE_URL: `http://127.0.0.1:${srv.address().port}/emails`, MESSENGER_DRY_RUN: null,
    FROM_EMAIL: "messages@example.test", NEWSLETTER_FROM_EMAIL: "news@news.example.test" });
  try {
    await sendEmail({ to: "olive@example.test", subject: "Reminder", text: "x", fromName: "Kowhai Health" });
    const ids = await sendBatch([
      { to: "a@example.test", subject: "News", text: "x", fromName: "Kowhai Health", fromEmail: newsletterAddress() },
      { to: "b@example.test", subject: "News", text: "x", fromName: 'Bad "name" <x>', fromEmail: newsletterAddress() },
    ]);
    assert.equal(got[0].body.from, '"Kowhai Health" <messages@example.test>');
    assert.equal(got[1].url, "/emails/batch");
    assert.deepEqual(got[1].body.map((m) => m.from), ['"Kowhai Health" <news@news.example.test>', '"Bad name x" <news@news.example.test>']);
    assert.deepEqual(ids, ["b0", "b1"]);
  } finally { srv.close(); env({ RESEND_BASE_URL: null, RESEND_API_KEY: null, NEWSLETTER_FROM_EMAIL: null }); }
});
