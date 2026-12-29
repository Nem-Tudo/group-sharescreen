"use client";

import { isIOSApp } from "./desktop";

// "Continuar com a Apple" (Sign in with Apple).
//
// App Review requires it of an iOS app that offers Google/Discord login
// (guideline 4.8); the site and the other apps have it too.
//
// The API only lists the provider once its APPLE_SIGNIN_* env vars are set
// (see sharescreen-api/server/oauth.ts), so without them nothing shows anywhere.

/** The feature's key in the admin panel. Target: user, guests included (the button is on the login form). */
export const APPLE_LOGIN_FEATURE = "apple-login";

/** Every event the button reports — each must be a site event of the feature. */
export const APPLE_LOGIN_EVENTS = {
  /** The button was pressed. */
  click: "apple_login_click",
  /** Apple answered with a session or a signup ticket. */
  done: "apple_login_done",
} as const;

/**
 * Whether this device is Apple's (the iOS app, an iPhone/iPad, a Mac). Only
 * there does the button get Apple's own black/white look and the top spot;
 * elsewhere it is one more option, styled like the others and listed last.
 * Client-only: call it after mount (OAuthButtons renders nothing before the
 * provider list arrives, so it never runs during SSR).
 */
export function isApplePlatform(): boolean {
  if (isIOSApp()) return true;
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod|Macintosh|Mac OS X/i.test(navigator.userAgent);
}

