// AES-256-GCM sealing for each clinic's Cliniko key, bound to the clinic id.
import crypto from "node:crypto";

function key() {
  const k = process.env.MESSENGER_SEAL_KEY;
  if (!k || k.length < 32) throw new Error("MESSENGER_SEAL_KEY must be set (32+ characters)");
  return crypto.createHash("sha256").update(k).digest();
}

export function seal(plain, bind) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(String(bind)));
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(".");
}

export function open(sealed, bind) {
  const [v, iv, tag, enc] = String(sealed).split(".");
  if (v !== "v1") throw new Error("unknown seal version");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAAD(Buffer.from(String(bind)));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}
