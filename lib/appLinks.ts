// Which golive.nemtudo.me links the phone apps open instead of the browser —
// Android App Links and iOS Universal Links.
//
// Three places have to agree on this list, and two of them are not code the
// site can change after a release:
//
//   - android/app/src/main/AndroidManifest.xml — the autoVerify intent-filter
//     (one <data android:path…> per entry below);
//   - ios/App/App/App.entitlements — applinks:golive.nemtudo.me, which makes
//     iOS read the "components" this file builds;
//   - the two documents the OS fetches from the site to believe the app owns
//     the domain: /.well-known/assetlinks.json (app/api/app-links/android)
//     and /.well-known/apple-app-site-association (app/api/app-links/apple),
//     mapped there by next.config.ts's rewrites.
//
// An include list, not "everything but": a link that leaves the browser has to
// be a link the app does something useful with. Left out on purpose — the
// logins (/login, /oauth/*, /oauth2/* — the third-party "Entrar com Go Live"
// flow runs in someone else's browser tab and must come back to it, and the
// app's own login hands back on golive://), /desktop/*, /api/*, the apps
// that only share the origin (/developers, /events, /blog), /admin, /download,
// /obs, /cam, /ad, /terms, /suporte, /store.
//
// Adding a path here also needs the same path in AndroidManifest.xml, and it
// only reaches Android phones with the next app release. iOS re-reads this
// file on its own (through Apple's CDN, within a day or so).

export const APP_LINK_HOST = "golive.nemtudo.me";

/** Exact paths. */
export const APP_LINK_EXACT_PATHS = ["/", "/rooms", "/groups", "/friends", "/me", "/pro", "/redeem", "/badges", "/worldmap"];

/** Prefixes: everything under them. */
export const APP_LINK_PATH_PREFIXES = [
  "/watch/",
  "/invite/",
  "/gift/",
  "/chamado/",
  "/groups/",
  "/user/",
  "/theme/",
  "/workshop",
  "/me/",
];

/** Android package and iOS bundle id (capacitor.config.ts's appId). */
export const APP_ID = "me.nemtudo.golive";

/**
 * SHA-256 fingerprints of the certificates the Android app is signed with.
 * An app installed from Google Play is signed with Play's own key, listed in
 * Play Console → Testar e lançar → Configuração → Assinatura de apps. The key
 * was upgraded there, and the previous one still signs most installs: every
 * key in use belongs here, or links keep opening in the browser for whoever
 * has an install signed by the missing one. ANDROID_APP_CERT_SHA256
 * (comma-separated) adds more without a deploy of this file.
 */
const ANDROID_CERT_SHA256 = [
  // Play's app signing key, the one "Em uso" since the upgrade (classic, not
  // the post-quantum one).
  "97:E9:12:A7:D3:3A:18:75:DE:01:C2:59:2E:71:0D:AD:ED:DE:BA:BF:D1:18:9D:B8:16:05:1F:52:D8:66:08:5A",
  // Play's previous signing key (first used 31 ago 2026), still on most
  // installs. It is also the only one in the Digital Asset Links snippet Play
  // shows — that snippet alone would leave the upgraded installs out.
  "50:5A:52:F1:58:24:1B:07:98:CE:D9:58:D4:70:AC:58:D6:20:1B:81:08:E8:E6:A5:8C:D8:13:01:E8:43:C8:FA",
  // Upload key (read from android/app/release's AAB): a build installed
  // outside Play, e.g. straight from Android Studio with keystore.properties.
  "60:64:4F:D0:D5:6C:78:AA:0B:27:FF:2D:0F:6D:C4:A8:50:7C:E4:D9:2B:DC:E2:7A:CF:72:25:9D:24:66:8F:B3",
];

export function androidCertFingerprints(): string[] {
  const extra = (process.env.ANDROID_APP_CERT_SHA256 || "")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter((value) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(value));
  return [...new Set([...ANDROID_CERT_SHA256, ...extra])];
}

/**
 * The Apple team the iOS app is signed by (the same 10 characters as the API's
 * APNS_TEAM_ID and CI's APPLE_TEAM_ID secret). Not secret: this file is where
 * Apple expects it published. APPLE_TEAM_ID overrides it.
 */
const APPLE_TEAM_ID = "AXW52CZS3K";

export function appleTeamId(): string | null {
  const value = (process.env.APPLE_TEAM_ID || APPLE_TEAM_ID).trim();
  return /^[A-Z0-9]{10}$/.test(value) ? value : null;
}
