// Minimal Cliniko client for one clinic's key. The shard is part of the key
// ("…-au1"), and only known shards are accepted because the key is sent there.
const SHARDS = /^(au[1-9]|uk[1-9]|ca[1-9]|eu[1-9])$/;
const UA = `${process.env.APP_NAME || "Flow Messenger"} (${process.env.SUPPORT_EMAIL || "support@recoup.nz"})`;

export function shardOf(key) {
  const s = String(key || "").trim().split("-").pop();
  if (!SHARDS.test(s)) throw new Error("That doesn't look like a Cliniko API key (it should end in -au1, -uk1 or similar).");
  return s;
}

// Raw JSON with 19-digit ids kept as strings (Cliniko ids overflow JS numbers).
function parse(text) {
  return JSON.parse(text.replace(/"id"\s*:\s*(\d{15,})/g, '"id":"$1"'));
}

export function client(apiKey) {
  const shard = shardOf(apiKey);
  const auth = "Basic " + Buffer.from(`${apiKey.trim()}:`).toString("base64");
  const base = `https://api.${shard}.cliniko.com/v1`;
  async function get(pathOrUrl) {
    const url = pathOrUrl.startsWith("http") ? pathOrUrl : base + pathOrUrl;
    if (!url.startsWith(base + "/")) throw new Error("refusing a URL outside this clinic's Cliniko");
    for (let i = 0; i < 5; i++) {
      const r = await fetch(url, { headers: { Authorization: auth, Accept: "application/json", "User-Agent": UA }, redirect: "error", signal: AbortSignal.timeout(10000) });
      if (r.status === 429) { await new Promise((ok) => setTimeout(ok, (Number(r.headers.get("retry-after")) || 2 ** i) * 1000)); continue; }
      if (!r.ok) throw new Error(`Cliniko ${r.status} on ${url.replace(base, "")}`);
      return parse(await r.text());
    }
    throw new Error("Cliniko is rate-limiting us; will try again next run");
  }
  async function all(path, field, cap = 20) {
    const out = [];
    let next = path;
    for (let p = 0; next && p < cap; p++) {
      const j = await get(next);
      out.push(...(j[field] || []));
      next = j.links?.next || null;
    }
    return out;
  }
  return { shard, get, all };
}

export const linkId = (rec, name) => {
  const href = rec?.[name]?.links?.self || "";
  const m = /\/(\d+)$/.exec(href);
  return m ? m[1] : null;
};
