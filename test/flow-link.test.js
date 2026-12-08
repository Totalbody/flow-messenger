import test from "node:test";
import assert from "node:assert/strict";
import { makeFlowPass, readFlowPass, looksLikeFlowPass, keyPrint, flowOrigin } from "../src/flow-link.js";

const SECRET = "a-shared-secret-of-at-least-32-characters", CLINIC = "11111111-2222-4333-8444-555555555555";

test("a pass from Flow Forms names one clinic and runs out", () => {
  const now = Date.parse("2026-12-08T00:00:00Z");
  const pass = makeFlowPass(CLINIC, "ui", SECRET, 3600, now);
  assert.equal(looksLikeFlowPass(pass), true);
  assert.deepEqual(readFlowPass(pass, SECRET, now + 3599_000), { clinicId: CLINIC, kind: "ui" });
  assert.equal(readFlowPass(pass, SECRET, now + 3600_000), null, "an hour later it is no good");
  assert.deepEqual(readFlowPass(makeFlowPass(CLINIC, "srv", SECRET, 60, now), SECRET, now), { clinicId: CLINIC, kind: "srv" });
});

test("a pass that was changed, or signed with something else, is refused", () => {
  const now = Date.now(), pass = makeFlowPass(CLINIC, "ui", SECRET, 3600, now), [, body, mac] = pass.split(".");
  const other = Buffer.from(JSON.stringify({ c: "99999999-2222-4333-8444-555555555555", k: "ui", exp: 9e9 })).toString("base64url");
  assert.equal(readFlowPass(`fl1.${other}.${mac}`, SECRET, now), null, "another clinic under the old signature");
  assert.equal(readFlowPass(`fl1.${body}.${mac.slice(0, -2)}`, SECRET, now), null);
  assert.equal(readFlowPass(`${pass}.extra`, SECRET, now), null);
  assert.equal(readFlowPass(pass, "another-secret-of-at-least-32-characters!", now), null);
  assert.equal(readFlowPass(pass, "", now), null, "no secret set: nothing gets in");
  assert.equal(readFlowPass(pass, "short", now), null, "a short secret is not a secret");
  assert.equal(readFlowPass(makeFlowPass("not-a-clinic", "ui", SECRET, 60, now), SECRET, now), null);
  assert.equal(readFlowPass(makeFlowPass(CLINIC, "admin", SECRET, 60, now), SECRET, now), null);
  assert.equal(readFlowPass("the-admin-password", SECRET, now), null);
  assert.equal(looksLikeFlowPass("the-admin-password"), false);
});

test("two Cliniko keys can be compared without sending either", () => {
  assert.equal(keyPrint(" abc-au1 ", SECRET), keyPrint("abc-au1", SECRET));
  assert.notEqual(keyPrint("abc-au1", SECRET), keyPrint("abd-au1", SECRET));
  assert.match(keyPrint("abc-au1", SECRET), /^[0-9a-f]{64}$/);
  assert.equal(flowOrigin(), "https://app.flowforms.nz");
});
