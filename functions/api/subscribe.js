// Cloudflare Pages Function: POST /api/subscribe
// Adds an email to Sender (sender.net). Secrets live in Cloudflare, never in this file:
//   SENDER_API_TOKEN    (required, set as an encrypted Secret)
//   SENDER_GROUP_ID     (optional: Sender group for the Home mailing list)
//   SENDER_GROUP_BOOKS  (optional: Sender group for the Shop "Notify me" book waitlist; falls back to SENDER_GROUP_ID)

const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: HEADERS });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SOURCES = ["home", "books"];

export async function onRequestPost({ request, env }) {
  if (!env.SENDER_API_TOKEN) return reply(500, { ok: false, error: "not_configured" });

  // Only accept posts from this site's own pages.
  const origin = request.headers.get("origin");
  if (origin) {
    try { if (new URL(origin).host !== new URL(request.url).host) return reply(403, { ok: false, error: "forbidden" }); }
    catch { return reply(403, { ok: false, error: "forbidden" }); }
  }

  let data;
  try { data = await request.json(); } catch { return reply(400, { ok: false, error: "bad_request" }); }
  if (!data || typeof data !== "object") return reply(400, { ok: false, error: "bad_request" });

  // Honeypot: real people never see or fill the "company" field; bots usually do.
  if (data.company) return reply(200, { ok: true });

  const email = String(data.email || "").trim().toLowerCase().slice(0, 254);
  if (!EMAIL.test(email)) return reply(422, { ok: false, error: "invalid_email" });

  const source = SOURCES.includes(data.source) ? data.source : "home";
  const group = source === "books" ? (env.SENDER_GROUP_BOOKS || env.SENDER_GROUP_ID) : env.SENDER_GROUP_ID;
  // Optional first name: plain text only, trimmed and capped.
  const firstname = String(data.firstname || "").replace(/[<>"\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
  const body = { email, trigger_automation: true };
  if (firstname) body.firstname = firstname;
  if (group) body.groups = [group];

  let res;
  try {
    res = await fetch("https://api.sender.net/v2/subscribers", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.SENDER_API_TOKEN}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch {
    return reply(502, { ok: false, error: "provider_unreachable" });
  }

  if (res.ok) return reply(200, { ok: true });

  let detail = "";
  try { detail = JSON.stringify(await res.json()).toLowerCase(); } catch {}
  // Someone already on the list: treat as a success, so they just see "You're on the list."
  if (res.status === 422 && /already|exist|taken|duplicate/.test(detail)) return reply(200, { ok: true, existing: true });
  if (res.status === 429) return reply(429, { ok: false, error: "busy" });
  console.log("Sender error", res.status, detail.slice(0, 300)); // visible in Cloudflare's function logs, never to visitors
  return reply(502, { ok: false, error: "provider" });
}

export const onRequest = () => reply(405, { ok: false, error: "method_not_allowed" });
