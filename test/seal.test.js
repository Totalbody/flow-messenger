import { test } from "node:test";
import assert from "node:assert/strict";
process.env.MESSENGER_SEAL_KEY = "x".repeat(40);
const { seal, open } = await import("../src/seal.js");
const { shardOf } = await import("../src/cliniko.js");

test("a sealed key opens only for its own clinic", () => {
  const s = seal("abc-au1", "clinic:1");
  assert.equal(open(s, "clinic:1"), "abc-au1");
  assert.throws(() => open(s, "clinic:2"));
});

test("only real Cliniko shards", () => {
  assert.equal(shardOf("MS0xMjM-au2"), "au2");
  assert.equal(shardOf("abc-uk1"), "uk1");
  assert.throws(() => shardOf("abc-evil.com"));
});
