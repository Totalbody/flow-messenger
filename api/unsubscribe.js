// The unsubscribe link in every email. GET shows a small page; POST records it.
// Mail apps' one-click unsubscribe (RFC 8058) POSTs "List-Unsubscribe=One-Click".
import { ensureSchema } from "../src/db.js";
import { idFrom } from "../src/track.js";
import { rowById, recordUnsubscribe } from "../src/events.js";
import { settingsOf } from "../src/settings.js";
import { esc } from "../src/templates.js";

function page(title, body, colour = "#1f6f55") {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{margin:0;background:#f3f5f4;font:16px/1.55 -apple-system,system-ui,Arial,sans-serif;color:#26352f}main{max-width:460px;margin:12vh auto;padding:0 18px}.c{background:#fff;border:1px solid #e1e6df;border-radius:14px;padding:28px}
h1{font-size:22px;margin:0 0 10px}p{margin:0 0 14px}button{display:block;width:100%;margin:10px 0 0;padding:13px;border-radius:10px;border:1px solid ${colour};background:${colour};color:#fff;font:600 15px inherit;cursor:pointer}
button.alt{background:#fff;color:${colour}}small{color:#66706b}</style></head><body><main><div class="c">${body}</div></main></body></html>`,
  { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" } });
}

async function load(token) {
  const id = idFrom(token);
  if (!id) return null;
  await ensureSchema();
  const row = await rowById(id);
  if (!row) return null;
  const s = settingsOf({ settings: row.settings });
  const rule = s.messages.find((m) => m.id === row.kind);
  // A newsletter is marketing even if its draft has since been deleted.
  return { row, s, marketing: !!rule?.options.marketing || row.trigger === "campaign" || !!row.newsletter_id, clinic: s.brand.displayName || row.clinic_name, colour: s.brand.colour };
}

export async function GET(request) {
  const t = new URL(request.url).searchParams.get("t") || "";
  const x = await load(t).catch(() => null);
  if (!x) return page("Link not valid", "<h1>That link isn't valid</h1><p>Please reply to the email instead and the clinic will sort it out.</p>");
  const act = `?t=${encodeURIComponent(t)}`;
  const opts = x.marketing
    ? `<form method="post" action="${act}"><input type="hidden" name="scope" value="marketing"><button>Stop emails like this one</button></form>
       <form method="post" action="${act}"><input type="hidden" name="scope" value="all"><button class="alt">Stop all emails, including appointment reminders</button></form>`
    : `<form method="post" action="${act}"><input type="hidden" name="scope" value="all"><button>Stop emails from ${esc(x.clinic)}</button></form>
       <p style="margin-top:14px"><small>This includes appointment confirmations and reminders.</small></p>`;
  return page("Unsubscribe", `<h1>Unsubscribe</h1><p>Don't want emails from <b>${esc(x.clinic)}</b>?</p>${opts}`, x.colour);
}

export async function POST(request) {
  const t = new URL(request.url).searchParams.get("t") || "";
  const x = await load(t).catch(() => null);
  if (!x) return page("Link not valid", "<h1>That link isn't valid</h1><p>Please reply to the email instead.</p>");
  let form = new URLSearchParams();
  try { form = new URLSearchParams(await request.text()); } catch {}
  const oneClick = form.get("List-Unsubscribe") === "One-Click";
  const scope = oneClick ? (x.marketing ? "marketing" : "all") : form.get("scope") === "marketing" ? "marketing" : "all";
  await recordUnsubscribe(x.row, scope);
  if (oneClick) return new Response("ok", { status: 200 });
  const note = x.row.test ? `<p><small>This was a test email, so nothing has been changed.</small></p>` : "";
  return page("Unsubscribed", `<h1>Done</h1><p>${scope === "marketing" ? `You won't get emails like that from ${esc(x.clinic)} again. You'll still get messages about appointments you book.` : `You won't get any more emails from ${esc(x.clinic)}.`}</p><p>Changed your mind? Just let the clinic know.</p>${note}`, x.colour);
}
