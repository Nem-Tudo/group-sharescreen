// Receives SiteBeacon reports from every copy of the site (the original and
// any fork — they all post to golive.nemtudo.me, hardcoded) and forwards them
// to the API, which stores them for the admin panel.
//
// Sent with navigator.sendBeacon as text/plain, so a fork's cross-origin post
// needs no CORS preflight; the headers below cover a plain fetch too.
const API_BASE = (process.env.NEXT_PUBLIC_SIGNALING_URL || "ws://localhost:4000/ws")
  .replace(/^ws/, "http")
  .replace(/\/ws\/?$/, "");

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

// The API takes 30 reports a minute from this server, and the original site alone
// sends far more than that: its own are thinned out, so that a fork's, which is
// what this exists for, is never the one refused.
const ORIGINAL_DOMAIN = "golive.nemtudo.me";
const ORIGINAL_EVERY_MS = 10_000;
let originalSentAt = 0;

function isSpareReport(body: string): boolean {
  try {
    if ((JSON.parse(body) as { domain?: unknown }).domain !== ORIGINAL_DOMAIN) return false;
  } catch {
    return false;
  }
  const now = Date.now();
  if (now - originalSentAt < ORIGINAL_EVERY_MS) return true;
  originalSentAt = now;
  return false;
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(request: Request) {
  const body = (await request.text()).slice(0, 4000);
  if (isSpareReport(body)) return new Response(null, { status: 204, headers: CORS });
  try {
    await fetch(`${API_BASE}/site-beacon`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": request.headers.get("user-agent") ?? "",
        "x-forwarded-for": request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for") ?? "",
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // A lost report is fine; never fail the caller over it.
  }
  return new Response(null, { status: 204, headers: CORS });
}
