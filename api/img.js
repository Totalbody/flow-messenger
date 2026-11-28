// Pictures a clinic uploaded (logos, photos), served to mail apps. Only
// PNG/JPEG/GIF/WebP are ever stored, and each address carries its own hash.
import { db, ensureSchema } from "../src/db.js";

export async function GET(request) {
  const m = /^(\d{1,12})\.([0-9a-f]{16})$/.exec(new URL(request.url).searchParams.get("i") || "");
  if (!m) return new Response("Not found", { status: 404 });
  await ensureSchema();
  const { rows: [a] } = await db().query("SELECT mime, bytes FROM assets WHERE id=$1 AND hash=$2", [m[1], m[2]]);
  if (!a || !/^image\/(png|jpeg|gif|webp)$/.test(a.mime)) return new Response("Not found", { status: 404 });
  return new Response(a.bytes, { headers: {
    "Content-Type": a.mime, "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff",
  } });
}
