import test from "node:test";
import assert from "node:assert/strict";
import { verifiedOwner, trialActive } from "../src/owner-auth.js";

test("owner access needs a confirmed email and a provider-validated AAL2 token", async (t) => {
  process.env.MESSENGER_SIGNUP = "1";
  process.env.MESSENGER_AUTH_URL = "https://auth.example.com";
  process.env.MESSENGER_AUTH_KEY = "test-publishable-key";
  const token = (claims) => "header." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".signature";
  let user = { id: "owner", email: "Clinic@example.com", email_confirmed_at: "2026-12-07" };
  let accepted = true;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.pathname, "/auth/v1/user");
    assert.match(options.headers.Authorization, /^Bearer header\./);
    return Response.json(user, { status: accepted ? 200 : 401 });
  });
  const sufficient = token({ aal: "aal2", sub: "owner" });
  assert.deepEqual(await verifiedOwner(sufficient), { id: "owner", email: "clinic@example.com" });
  assert.equal(await verifiedOwner(token({ aal: "aal1", sub: "owner" })), null);
  assert.equal(await verifiedOwner(token({ aal: "aal2", sub: "someone-else" })), null);
  user = { ...user, email_confirmed_at: null };
  assert.equal(await verifiedOwner(sufficient), null);
  accepted = false;
  assert.equal(await verifiedOwner(sufficient), null);
});

test("owner trials stop at expiry and existing admin-managed clinics still send", () => {
  const expiry = "2026-12-21T10:00:00Z";
  assert.equal(trialActive({}), true);
  assert.equal(trialActive({ owner_id: "owner" }), false);
  const clinic = { owner_id: "owner", trial_ends_at: expiry };
  assert.equal(trialActive(clinic, new Date("2026-12-21T09:59:59Z")), true);
  assert.equal(trialActive(clinic, new Date(expiry)), false);
});
