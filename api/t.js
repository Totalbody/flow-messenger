// Open pixel (?o=<token>) and tracked links (?c=<token>&u=<url>&h=<sig>).
// Public by necessity: patients' mail apps call it. The signature means it
// only ever redirects to a link we put in one of our own emails.
import { ensureSchema } from "../src/db.js";
import { idFrom, verifyClick } from "../src/track.js";
import { recordOpen, recordClick } from "../src/events.js";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

export async function GET(request) {
  const p = new URL(request.url).searchParams;
  if (p.has("o")) {
    const id = idFrom(p.get("o"));
    if (id) { try { await ensureSchema(); await recordOpen(id); } catch (e) { console.error("open:", e.message); } }
    return new Response(GIF, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, max-age=0", "Content-Length": String(GIF.length) } });
  }
  const v = verifyClick(p.get("c"), p.get("u"), p.get("h"));
  if (!v) return new Response("This link isn't valid any more.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  try { await ensureSchema(); await recordClick(v.id, v.url); } catch (e) { console.error("click:", e.message); }
  return new Response(null, { status: 302, headers: { Location: v.url, "Cache-Control": "no-store" } });
}
