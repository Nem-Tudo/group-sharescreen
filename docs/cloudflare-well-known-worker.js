// Cloudflare Worker for golive.nemtudo.me/.well-known/* — paste into the
// Cloudflare dashboard (Workers & Pages → Create → Worker), then add the route
// `golive.nemtudo.me/.well-known/*` to it (zone nemtudo.me).
//
// Why it exists: Google checks Android App Links (lib/appLinks.ts) by fetching
// https://golive.nemtudo.me./.well-known/assetlinks.json — the host written
// with the DNS root dot at the end. Square Cloud routes by Host and does not
// know "golive.nemtudo.me." (answers 404 APP_NOT_FOUND), so the check fails
// and Android keeps links in the browser. Cloudflare can only rewrite the Host
// header on Enterprise; this does the same for the one path that needs it.
//
// Only /.well-known/*: a Worker on the whole site would count every request
// against the free plan's daily limit. Anything else passes straight through.

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (!url.hostname.endsWith(".")) return fetch(request);
    url.hostname = url.hostname.replace(/\.+$/, "");
    // A subrequest to the same zone goes to the origin, not back to this Worker.
    return fetch(new Request(url.toString(), request));
  },
};
