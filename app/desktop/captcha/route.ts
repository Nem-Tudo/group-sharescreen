// The Turnstile challenge on its own, for a native app's captcha window.
//
// The Rust desktop rewrite (golive-voltnix) draws its screens itself, so it
// has no page to run lib/turnstile.ts in, and a Turnstile token can only be
// minted on a domain the site key is registered for. The app opens this URL
// in a small WebView2 window, kept hidden unless Cloudflare wants somebody to
// click, and reads the token from the message posted below.
//
// A route handler and not a page on purpose: every page renders the root
// layout, which opens the signaling socket, the popups, the analytics and the
// call host. None of that belongs in a captcha window, and a second socket
// per join would be a connection the server counts for nothing.
//
// Same widget settings as lib/turnstile.ts (explicit render, the action signed
// into the token, appearance "interaction-only"), so the API verifies these
// tokens exactly like the site's.
//
// The host reads `window.chrome.webview` messages, all JSON with
// `source: "golive-captcha"`:
//   { kind: "token", token }          the answer
//   { kind: "interactive" }           Cloudflare wants a click: show the window
//   { kind: "interactive-done" }      done clicking
//   { kind: "error", code }           no token (blocked script, bad key...)
//   { kind: "expired" | "timeout" }   the challenge lapsed
//   { kind: "unconfigured" }          no site key on this build: send none

// Must match lib/turnstile.ts's CaptchaAction (and the API's).
const ACTIONS = new Set(["join_room", "register_account", "login", "oauth_signup", "password_reset"]);

// Turnstile's own language codes for the site's three languages.
const LANGUAGES: Record<string, string> = { pt: "pt-br", en: "en", es: "es" };

function nonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const action = url.searchParams.get("action") ?? "";
  if (!ACTIONS.has(action)) return new Response("unknown action", { status: 400 });
  const language = LANGUAGES[url.searchParams.get("lang") ?? ""] ?? "auto";
  const dark = url.searchParams.get("theme") === "dark";
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
  const n = nonce();

  // Everything interpolated below is either from a fixed list or encoded with
  // JSON.stringify; "<" is escaped so no value can close the script tag.
  const config = JSON.stringify({ siteKey, action, language, theme: dark ? "dark" : "light" }).replace(/</g, "\\u003c");
  const html = `<!doctype html>
<html lang="${language === "auto" ? "pt-BR" : language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Go Live</title>
<style>
  html, body { margin: 0; height: 100%; background: ${dark ? "#0a0a0a" : "#ffffff"}; }
  body { display: flex; align-items: center; justify-content: center; }
</style>
</head>
<body>
<div id="w"></div>
<script nonce="${n}">
  (function () {
    var config = ${config};
    function post(message) {
      message.source = "golive-captcha";
      try {
        window.chrome.webview.postMessage(JSON.stringify(message));
      } catch (e) {}
    }
    if (!config.siteKey) {
      post({ kind: "unconfigured" });
      return;
    }
    window.goliveTurnstileLoaded = function () {
      window.turnstile.render("#w", {
        sitekey: config.siteKey,
        action: config.action,
        appearance: "interaction-only",
        language: config.language,
        theme: config.theme,
        callback: function (token) { post({ kind: "token", token: token }); },
        "error-callback": function (code) { post({ kind: "error", code: String(code || "") }); return true; },
        "expired-callback": function () { post({ kind: "expired" }); },
        "timeout-callback": function () { post({ kind: "timeout" }); },
        "before-interactive-callback": function () { post({ kind: "interactive" }); },
        "after-interactive-callback": function () { post({ kind: "interactive-done" }); }
      });
    };
    var script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=goliveTurnstileLoaded";
    script.async = true;
    script.nonce = "${n}";
    script.onerror = function () { post({ kind: "error", code: "script" }); };
    document.head.appendChild(script);
  })();
</script>
</body>
</html>`;

  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
      // Only this page's own script and Cloudflare's; never inside a frame.
      "Content-Security-Policy": [
        "default-src 'none'",
        `script-src 'nonce-${n}' https://challenges.cloudflare.com`,
        "frame-src https://challenges.cloudflare.com",
        "connect-src https://challenges.cloudflare.com",
        "style-src 'unsafe-inline'",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join("; "),
    },
  });
}
