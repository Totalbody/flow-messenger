import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import handler from "../api/clinics.js";
import { clinicAccessCode, clinicAccessHash } from "../src/auth.js";

test("a pilot credential is limited to one clinic through the API", async (t) => {
  process.env.DATABASE_URL = "postgresql://localhost/flow_messenger_test";
  process.env.ADMIN_SECRET = "admin-test-secret";
  const code = clinicAccessCode(), hash = clinicAccessHash(code);
  const clinic = { id: "8", name: "Harbour Clinic", settings: {}, active: true };
  let active = true;
  t.mock.method(pg.Pool.prototype, "query", async (sql, params) => {
    if (sql.includes("CREATE TABLE IF NOT EXISTS clinics")) return { rows: [] };
    if (sql.includes("FROM clinic_access")) {
      assert.match(sql, /expires_at > now\(\)/);
      return { rows: active && params[0] === hash ? [{ clinic_id: "8" }] : [] };
    }
    if (sql === "SELECT * FROM clinics WHERE id=$1") {
      assert.deepEqual(params, ["8"]);
      return { rows: [clinic] };
    }
    if (sql.startsWith("SELECT email, scope")) {
      assert.deepEqual(params, ["8"]);
      return { rows: [] };
    }
    assert.fail(`Unexpected query: ${sql}`);
  });
  async function request(method, action, id, credential = code) {
    const req = { method, query: { action, id }, body: { id }, headers: { authorization: "Bearer " + credential, host: "localhost" } };
    const res = {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      status(n) { this.statusCode = n; return this; },
      json(data) { this.data = data; return this; },
    };
    await handler(req, res);
    return res;
  }
  const own = await request("GET", "");
  assert.equal(own.statusCode, 200);
  assert.equal(own.data.admin, false);
  assert.deepEqual(own.data.clinics.map((c) => c.id), ["8"]);
  assert.equal(own.headers["Cache-Control"], "private, no-store");
  assert.doesNotMatch(JSON.stringify(own.data), new RegExp(hash));
  assert.equal((await request("GET", "suppression", "8")).statusCode, 200);
  for (const action of ["dashboard", "activity", "lists", "assets", "suppression", "starter"]) {
    assert.equal((await request("GET", action, "9")).statusCode, 404, action);
  }
  for (const action of ["settings", "preview", "pdf", "test-send", "upload", "unsuppress"]) {
    assert.equal((await request("POST", action, "9")).statusCode, 404, action);
  }
  for (const action of ["create", "run", "rotate-access", "revoke-access"]) {
    assert.equal((await request("POST", action, "8")).statusCode, 403, action);
  }
  assert.equal((await request("GET", "", undefined, clinicAccessCode())).statusCode, 401);
  active = false;
  assert.equal((await request("GET", "")).statusCode, 401);
});
