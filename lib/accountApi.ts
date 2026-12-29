"use client";

import { useSyncExternalStore } from "react";
import { fetchAnyNode } from "./anyNode";
import { getSignalingHttpBase } from "./roomsApi";
import { getCaptchaToken, type CaptchaAction } from "./turnstile";
import { translate } from "@/lib/i18n";
import type { AvatarShape } from "@/lib/avatarShape";

export type Account = {
  id: string;
  username: string;
  displayName: string;
  flags: string[];
  // Shown in the Watch room header (see WatchRoom's top bar). Earned by
  // claiming a partner ad's reward (see lib/partner.ts), and otherwise
  // changed by hand directly in the database. Absent on a response from an
  // older API that predates this field; every reader treats that the same
  // as 0. Read through AuthContext's `points` rather than here, so a guest —
  // who earns the same rewards without an account to hold them, see
  // lib/guestPoints.ts — is shown the same way.
  points?: number;
  // The cosmetics store (see lib/cosmetics.ts) — product ids this account
  // owns, and the hex color from whichever "name_color" one is equipped
  // (null for none). Absent on a response from an older API, read the same
  // as an empty inventory / nothing equipped.
  ownedCosmetics?: string[];
  equippedNameColor?: string | null;
  equippedProfileColor?: string | null;
  /**
   * The avatar decoration worn — its picture's path — or null. It also rides
   * inside avatarUrl (see lib/avatarShape), which is what draws it; this copy
   * is for the screens that list or toggle it.
   */
  equippedAvatarDecoration?: string | null;
  /**
   * The verified mark this account chose to wear instead of the highest one
   * its plan affords ("blue"/"gold" for a Pro Ultra subscriber, "blue" for a
   * Pro Max one), or null/absent for "the highest I have". Only for the
   * settings screen that lets somebody pick it — everybody else's view of
   * this account draws the mark from `flags`' BADGE_TONE_* entries instead
   * (see lib/entitlements.ts's verifiedBadge), never from this field.
   */
  verifiedTone?: "blue" | "gold" | "ruby" | null;
  /** Badge ids this account chose to hide from appearing next to its name. */
  hiddenNameBadges?: string[];
  /**
   * Which partner ads this account is shown — a Pro setting, see
   * lib/partnerAdsMode.ts. The API sends "always" whenever the plan does not
   * carry no_ads; absent on an older API, read the same.
   */
  partnerAdsMode?: "always" | "rewards" | "never";
  /** Refuses effects put on this person's camera by others (components/CameraEffectForOthers). */
  blockCameraEffects?: boolean;
  // Public profile page content (see app/user/[id]/page.tsx and lib/
  // userProfile.ts) — DB-edited only, unlike points above.
  bio?: string | null;
  avatarUrl?: string | null;
  /**
   * The outline the picture is drawn in. Already folded into avatarUrl (see
   * lib/avatarShape) — this copy is for the profile editor, which shows the
   * choice selected. "circle" whenever the plan does not allow another.
   */
  avatarShape?: AvatarShape;
  bannerUrl?: string | null;
  /**
   * The profile's gradient (see lib/profileTheme). Null for the default look,
   * and also what the API sends once a Pro Max subscription lapses — hidden
   * rather than deleted, same as the avatar and the banner.
   */
  profileTheme?: { from: string; to: string; angle: number } | null;
  /** The YouTube song on this profile, stored as its id. Same gate. */
  profileSong?: { videoId: string; title: string; volume?: number } | null;
  /** The group shown as a card on this profile (Pro Ultra), by id. */
  profileGroupId?: string | null;
  /**
   * The social links under the name (Pro Ultra) — see lib/profileLinks.ts.
   *
   * No OAuth behind them: the person picked a network and pasted their own
   * link, so this is a claim and is never shown as verified. The API does
   * guarantee the link is on that network's own domain, which is the part
   * that matters — an Instagram icon cannot lead somewhere else.
   *
   * Absent on a response from an older API, read as an empty list.
   */
  profileLinks?: { network: string; url: string; name?: string; autoName?: string }[];
  /**
   * The room theme this account wears, by id (see lib/roomThemes.ts), or null
   * for the site's own look.
   *
   * Deliberately *not* gated on the plan, unlike the three fields above it:
   * making a theme is what Pro buys, wearing one somebody published is free to
   * any account, and a lapsed plan should not strip the look off a reader of
   * the workshop.
   */
  roomThemeId?: string | null;
  // Cumulative seconds, tracked automatically by the signaling server —
  // never hand-edited. Absent on an older API response, same "reads as 0"
  // fallback as points.
  callSeconds?: number;
  micSeconds?: number;
  shareSeconds?: number;
  // The paid subscription, or null. Present so the account page can show when
  // it renews and offer to cancel — nothing gates on this, see `features`.
  premium?: PremiumState | null;
  // Every entitlement this account holds right now, resolved by the API from
  // the subscription's real state (see its server/entitlements.ts). This is
  // the only thing the UI ever checks: it is a list rather than a `premium`
  // boolean so a new perk is understood by a client that predates it, and it
  // is computed server-side so nothing here decides who is paying.
  //
  // Absent on a response from an older API, which reads as "no extras" — the
  // same safe-default rule as points above, and the right direction: an
  // option that stays locked is a support question, one that unlocks by
  // accident is a refund.
  features?: string[];
  // A bot account (see the API's accountModels.ts's AccountDoc.bot) — the
  // BOT tag goes after its name. Absent on an older API, read as false.
  bot?: boolean;
  createdAt: number;
  updatedAt: number;
};


// Which social providers this account can also log in with, plus whether it
// still has a password. Kept as plain strings (not the OAuthProviderId union
// in oauthApi.ts) so this module stays at the bottom of the import graph —
// oauthApi imports *from* here.
/** The subscription as the API reports it — see its accountModels.ts. */
export type PremiumState = {
  plan: string;
  /**
   * How the access was bought. "subscription" renews itself and can be
   * cancelled; "pix" bought a fixed stretch of days and simply ends. Absent
   * on rows written before Pix existed, which are all subscriptions.
   */
  method?: "subscription" | "pix";
  /** Mercado Pago's own status: "authorized" | "pending" | "paused" | "cancelled". */
  status: string;
  /** When the paid-for period runs out, in epoch ms. */
  currentPeriodEnd: number;
  provider: string;
  providerRef: string;
  lastPaymentId: string | null;
  cancelledAt: number | null;
  /**
   * When the current unbroken run of paid time began, which is what the Pro
   * badge evolves on (see lib/proBadge). Stays on the row after a lapse, so it
   * only means something while the plan is live. Absent on an older API.
   */
  streakStartedAt?: number | null;
  /**
   * The last charge Mercado Pago refused, with their own reason code.
   *
   * Present so the page can say it. A declined card moves no money and
   * changes nothing, so without this the person comes back to a page that
   * still says "assine" and reads it as the site being broken.
   */
  lastRefusal?: { reason: string; at: number } | null;
  /**
   * A card mandate scheduled to take over billing at this account's next
   * renewal, at a higher plan's full price — see the API's
   * /premium/upgrade/subscribe. Null once it has taken over, or if none was
   * ever scheduled.
   */
  scheduledUpgradeRef?: string | null;
  scheduledUpgradePlan?: string | null;
  /**
   * A higher plan still running on top of `plan` until `carriedUntil` — what
   * subscribing to a lower plan while a higher one was live leaves behind (see
   * the API's /premium/subscribe). `plan` is what is billed; this is what the
   * person has until that date.
   */
  carriedPlan?: string | null;
  carriedUntil?: number | null;
  /** Monthly or yearly, for a subscription. */
  cycle?: "monthly" | "yearly" | null;
  updatedAt: number;
};

export type AccountConnections = {
  providers: string[];
  hasPassword: boolean;
  /** When this account was last in each installed app. Absent from an API before 2026-12-29. */
  apps?: { desktop: number | null; phone: number | null };
};

const TOKEN_STORAGE_KEY = "sharescreen:accountToken";

// localStorage (not sessionStorage) — unlike the admin token in
// adminApi.ts, a regular account is meant to keep someone logged in across
// browser sessions, not just the current tab.
let cachedToken: string | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function readStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getAccountToken(): string | null {
  if (!initialized) {
    cachedToken = readStoredToken();
    initialized = true;
    startRenewal();
  }
  return cachedToken;
}

// Exported because the social login gets its token from a redirect rather
// than from a fetch in this module (see oauthApi.ts / the OAuth callback
// page) — it still has to land in the same place, through the same
// listeners, so every consumer of useAccountToken reacts identically no
// matter how the token was obtained.
export function setAccountToken(token: string | null) {
  cachedToken = token;
  initialized = true;
  if (typeof window !== "undefined") {
    try {
      if (token) window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
      else window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // ignored - localStorage may be unavailable (private mode, quota, etc.)
    }
  }
  listeners.forEach((l) => l());
}

export function subscribeAccountToken(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getAccountTokenServer(): string | null {
  return null;
}

export function useAccountToken(): string | null {
  return useSyncExternalStore(subscribeAccountToken, getAccountToken, getAccountTokenServer);
}
// ---------------------------------------------------------------------------
// Short sessions (the API's sessionStore.ts)
//
// A session token is short-lived and this module swaps it for a fresh one
// (POST /auth/session/refresh) long before it runs out: once it is a day old,
// checked on load, every half hour, when the tab comes back and when the
// network does. A token that ran out while the app was closed is renewed
// before anything decides the session is over, so nobody is signed out by
// time passing. The only answer that ends a session here is the API saying
// so (`sessionEnded`): a reset password, "sign out everywhere", half a year
// without opening Go Live, a ban or a deleted account. A network error, a
// timeout or a 5xx keeps the token and tries again later.
//
// A token from before sessions (no `sid`) is traded for one on the first
// check. An API that does not have the route yet answers 404, and then
// everything behaves exactly as before.

type TokenClaims = { sid?: string; iat?: number; exp?: number; guest?: boolean };

/** The token's payload, read without checking it (the API checks). */
function tokenClaims(token: string): TokenClaims | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const claims = JSON.parse(json) as unknown;
    return claims && typeof claims === "object" ? (claims as TokenClaims) : null;
  } catch {
    return null;
  }
}

/** Whether `token` is a person's session token (not a guest's). */
export function isAccountSessionToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const claims = tokenClaims(token);
  return Boolean(claims && !claims.guest);
}

const RENEW_AFTER_MS = 24 * 60 * 60 * 1000;
const RENEW_WHEN_LEFT_MS = 2 * 24 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
const REFRESH_TIMEOUT_MS = 15_000;
const CHECK_EVERY_MS = 30 * 60 * 1000;

function tokenExpired(token: string, now = Date.now()): boolean {
  const exp = tokenClaims(token)?.exp;
  return typeof exp === "number" && exp * 1000 <= now + 60_000;
}

function tokenNeedsRenewal(token: string, now = Date.now()): boolean {
  const claims = tokenClaims(token);
  if (!claims || claims.guest) return false;
  if (!claims.sid) return true; // from before sessions: trade it for one
  if (typeof claims.exp === "number" && claims.exp * 1000 - now < RENEW_WHEN_LEFT_MS) return true;
  return typeof claims.iat === "number" && now - claims.iat * 1000 >= RENEW_AFTER_MS;
}

export type SessionRefreshResult = "renewed" | "ended" | "unavailable" | "missing";

let refreshing: Promise<SessionRefreshResult> | null = null;
let lastRefreshFailureAt = 0;

/**
 * Trades the current token for a fresh one. One request at a time; after a
 * failure, waits RETRY_AFTER_FAILURE_MS unless `force`. Only "ended" (the API
 * said the session is over) clears the stored token.
 */
export function refreshAccountToken(options: { force?: boolean } = {}): Promise<SessionRefreshResult> {
  if (refreshing) return refreshing;
  const token = getAccountToken();
  if (!token || !isAccountSessionToken(token)) return Promise.resolve("ended");
  if (!options.force && Date.now() - lastRefreshFailureAt < RETRY_AFTER_FAILURE_MS) {
    return Promise.resolve("unavailable");
  }
  const failed = (result: SessionRefreshResult): SessionRefreshResult => {
    lastRefreshFailureAt = Date.now();
    return result;
  };
  refreshing = (async (): Promise<SessionRefreshResult> => {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), REFRESH_TIMEOUT_MS);
    try {
      const res = await fetchAnyNode("/auth/session/refresh", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        signal: abort.signal,
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { token?: unknown } | null;
        if (!data || typeof data.token !== "string") return failed("unavailable");
        // Only if nobody logged out or in meanwhile.
        if (getAccountToken() === token) setAccountToken(data.token);
        lastRefreshFailureAt = 0;
        return "renewed";
      }
      if (res.status === 404) return failed("missing");
      if (res.status === 401) {
        const body = (await res.json().catch(() => null)) as { sessionEnded?: unknown } | null;
        if (body?.sessionEnded === true) {
          if (getAccountToken() === token) setAccountToken(null);
          return "ended";
        }
      }
      return failed("unavailable");
    } catch {
      return failed("unavailable");
    } finally {
      clearTimeout(timeout);
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Renews the token if it is due; never throws, never waits on a failure. */
export function renewAccountTokenIfDue(): void {
  const token = getAccountToken();
  if (token && tokenNeedsRenewal(token)) void refreshAccountToken();
}

let renewalStarted = false;

function startRenewal(): void {
  if (renewalStarted || typeof window === "undefined") return;
  renewalStarted = true;
  // Global timers, and unref'd where that exists, so a test that loads this
  // module with a partial `window` neither breaks nor stays alive on them.
  const first = setTimeout(renewAccountTokenIfDue, 3_000) as unknown as { unref?: () => void };
  const every = setInterval(renewAccountTokenIfDue, CHECK_EVERY_MS) as unknown as { unref?: () => void };
  first.unref?.();
  every.unref?.();
  window.addEventListener?.("online", renewAccountTokenIfDue);
  if (typeof document !== "undefined") {
    document.addEventListener?.("visibilitychange", () => {
      if (document.visibilityState === "visible") renewAccountTokenIfDue();
    });
  }
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  return (data && typeof data === "object" && "error" in data && String(data.error)) || fallback;
}

export type UsernameCheck = {
  username: string;
  // Whether it passes the shape rules at all (3-20 letters, digits or _).
  valid: boolean;
  available: boolean;
  error?: string;
};

// Asked as somebody types on the signup form. Cheap on the server (one lookup
// in the same index every login goes through), and it exists so that finding a
// free username is something you do *while typing* rather than by submitting
// the form and reading the error — which is how people were burning the
// signup rate limit and getting auto-banned for trying to sign up.
export async function checkUsernameAvailable(
  username: string,
  signal?: AbortSignal
): Promise<UsernameCheck> {
  const res = await fetch(
    `${getSignalingHttpBase()}/auth/username-available?username=${encodeURIComponent(username)}`,
    { signal }
  );
  if (!res.ok) throw new Error(translate("accountApi.couldNotCheckTheUsername"));
  return (await res.json()) as UsernameCheck;
}

// The captcha field every gated call carries.
//
// `turnstileToken` and not the older `captchaToken`: that name used to hold a
// reCAPTCHA token, and the API has to be able to tell the two apart to keep a
// tab that was open across the migration working — see the server's
// presentedToken. Fetched immediately before the request and never cached,
// because a token is spent by the first verification and expires after five
// minutes.
//
// This may take as long as a person takes: getCaptchaToken is usually
// invisible and instant, but when Cloudflare wants interaction it puts a
// challenge on screen and resolves only once that is done. Nothing here needs
// to know which of the two happened — the caller is already in its submitting
// state, which is the right thing to be showing either way.
async function captchaFieldFor(
  action: CaptchaAction
): Promise<{ turnstileToken: string | null }> {
  // Null when Turnstile is not configured or its script never loaded, and the
  // server decides whether that is acceptable — see lib/turnstile.ts.
  return { turnstileToken: await getCaptchaToken(action) };
}

export async function registerAccount(
  username: string,
  displayName: string,
  password: string,
  email: string
): Promise<{ token: string; account: Account }> {
  const res = await fetch(`${getSignalingHttpBase()}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username,
      displayName,
      password,
      email,
      ...(await captchaFieldFor("register_account")),
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, translate("common.couldNotCreateTheAccount")));
  const data = (await res.json()) as { token: string; account: Account };
  setAccountToken(data.token);
  return data;
}

export async function loginAccount(
  username: string,
  password: string
): Promise<{ token: string; account: Account }> {
  const res = await fetch(`${getSignalingHttpBase()}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username,
      password,
      ...(await captchaFieldFor("login")),
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, translate("common.invalidUsernameOrPassword")));
  const data = (await res.json()) as { token: string; account: Account };
  setAccountToken(data.token);
  return data;
}

// Finishes a social *signup*: the ticket proves the provider identity was
// already verified server-side, and these are the names the user just chose
// for it. Same { token, account } contract as loginAccount above, so the
// caller can't tell the two apart afterwards.
export async function completeOAuthSignup(
  ticket: string,
  username: string,
  displayName: string
): Promise<{ token: string; account: Account }> {
  const res = await fetch(`${getSignalingHttpBase()}/auth/oauth/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ticket,
      username,
      displayName,
      ...(await captchaFieldFor("oauth_signup")),
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, translate("common.couldNotCreateTheAccount")));
  const data = (await res.json()) as { token: string; account: Account };
  setAccountToken(data.token);
  return data;
}

/**
 * The other ending for a signup ticket: the person already has an account
 * here and proves it with their password, and the provider is linked to it.
 *
 * Same { token, account } contract as loginAccount, because that is what this
 * is — a login. The captcha action is "login" too, matching the route.
 */
export async function linkOAuthToExistingAccount(
  ticket: string,
  username: string,
  password: string
): Promise<{ token: string; account: Account }> {
  const res = await fetch(`${getSignalingHttpBase()}/auth/oauth/link-existing`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ticket,
      username,
      password,
      ...(await captchaFieldFor("login")),
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, translate("common.invalidUsernameOrPassword")));
  const data = (await res.json()) as { token: string; account: Account };
  setAccountToken(data.token);
  return data;
}

export function logoutAccount() {
  // Ends the session on the server too (short sessions), so a copy of this
  // token stops working everywhere at once. Best effort and not waited on:
  // signing out must work offline.
  const token = getAccountToken();
  const sid = token ? tokenClaims(token)?.sid : undefined;
  if (token && sid) {
    void fetch(`${getSignalingHttpBase()}/auth/sessions/revoke`, {
      method: "POST",
      keepalive: true,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sid }),
    }).catch(() => {});
  }
  setAccountToken(null);
}

// Resolves the currently stored token to its account, clearing it if the
// server no longer accepts it (expired, or the account is gone) — called on
// startup to decide whether to auto-connect as this account.
//
// Also brings back the account's linked providers, since it's the one
// request that already knows the answer: re-asking on every render of the
// connections panel would be a second round trip for data this one carries
// for free.
// Ceiling on the one request the whole app start-up waits for — see fetchMe.
const ME_TIMEOUT_MS = 10_000;

type MeResult = { account: Account; connections: AccountConnections };

export async function fetchMe(): Promise<MeResult | null> {
  let token = getAccountToken();
  if (!token) return null;
  // Ran out while the app was closed: renew first rather than show a 401.
  if (tokenExpired(token)) {
    const renewed = await refreshAccountToken({ force: true });
    if (renewed === "ended") return null;
    token = getAccountToken();
    if (!token) return null;
  }
  const first = await fetchMeWith(token);
  if (first !== "unauthorized") return first;
  // A 401 is only believed once a refresh agrees: the token may simply be
  // stale (another tab renewed it, the clock was off).
  const renewed = await refreshAccountToken({ force: true });
  if (renewed === "renewed") {
    const again = getAccountToken();
    const second = again ? await fetchMeWith(again) : "unauthorized";
    if (second !== "unauthorized") return second;
  } else if (renewed === "unavailable") {
    // Could not ask: keep the token and let AuthContext try again shortly.
    throw new Error(translate("accountApi.authMeUnavailableStatus", { status: 401 }));
  }
  // "ended", or an API without sessions ("missing"), where 401 is the
  // verdict it always was.
  if (getAccountToken() === token || renewed === "renewed") setAccountToken(null);
  return null;
}

async function fetchMeWith(token: string): Promise<MeResult | "unauthorized"> {
  // Bounded, because the whole app waits on this one request: until it settles
  // AuthContext reports `loading`, and every page that gates on that shows a
  // restoring state with nothing to press. A fetch with no timeout can hang for
  // as long as the OS lets it — a captive portal, a half-open connection after
  // a laptop wakes up, a server accepting sockets but not answering — and that
  // is indistinguishable, from the outside, from the app being broken. Failing
  // is fine here: the caller treats a rejection as "resolved, no account", and
  // the user gets a page they can act on.
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), ME_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchAnyNode("/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
      signal: abort.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    // Only the two answers that are actually *about the token* discard it.
    //
    // This used to be every non-OK status, and the reasoning above was right
    // as far as it went — a timeout says nothing about the token, so it must
    // not log anyone out — but "we got an answer" is not the same test as
    // "the answer said the token is bad". A 503 from a server still starting
    // up, a 502 from a proxy, a 429 from the rate limiter: none of those know
    // anything about this token either, and treating them as a verdict is
    // what logged everybody out while the API was booting and brought them
    // back as guests carrying their last name.
    //
    // So those throw instead, joining the timeout on the path that keeps the
    // token and retries a few seconds later (see AuthContext's resolve
    // effect) — which is where they belonged all along.
    if (res.status === 401 || res.status === 403) return "unauthorized";
    throw new Error(translate("accountApi.authMeUnavailableStatus", { status: res.status }));
  }
  const data = (await res.json()) as { account: Account; connections?: AccountConnections };
  return {
    account: data.account,
    // An older API that predates social login answers without this field;
    // "nothing linked, has a password" is the right reading of that.
    connections: data.connections ?? { providers: [], hasPassword: true },
  };
}

// Detaches a provider from the logged-in account. The API refuses when it's
// the only way in left (no password and no other provider), which surfaces
// here as the thrown message.
export async function unlinkOAuthProvider(provider: string): Promise<void> {
  const token = getAccountToken();
  if (!token) throw new Error(translate("accountApi.youAreNotSignedIn"));
  const res = await fetch(`${getSignalingHttpBase()}/auth/oauth/${provider}/link`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, translate("common.couldNotDisconnect")));
}

/** How many username changes are left (2 per 7 days, see the API's changeAccountUsername). */
export type UsernameChangeAllowance = {
  remaining: number;
  /** When the next change frees up; null when one is available now. */
  nextAt: number | null;
};

export async function fetchUsernameChangeAllowance(): Promise<UsernameChangeAllowance> {
  const token = getAccountToken();
  if (!token) throw new Error(translate("accountApi.youAreNotSignedIn"));
  const res = await fetch(`${getSignalingHttpBase()}/account/username`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, translate("accountApi.couldNotUpdateTheProfile")));
  return ((await res.json()) as { usernameChange: UsernameChangeAllowance }).usernameChange;
}

/**
 * Changes this account's username. The API answers with a fresh session
 * token carrying the new name, which replaces the stored one.
 */
export async function changeUsername(
  username: string
): Promise<{ account: Account; usernameChange: UsernameChangeAllowance }> {
  const token = getAccountToken();
  if (!token) throw new Error(translate("accountApi.youAreNotSignedIn"));
  const res = await fetch(`${getSignalingHttpBase()}/account/username`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ username }),
  });
  const data = (await res.json().catch(() => null)) as
    | { error?: string; account: Account; token: string; usernameChange: UsernameChangeAllowance }
    | null;
  if (!res.ok || !data) {
    if (res.status === 409) throw new Error(translate("accountApi.usernameTaken"));
    if (res.status === 400) throw new Error(translate("accountApi.usernameInvalid"));
    if (res.status === 429) throw new Error(translate("accountApi.usernameChangeLimit"));
    throw new Error(data?.error || translate("accountApi.couldNotUpdateTheProfile"));
  }
  setAccountToken(data.token);
  return { account: data.account, usernameChange: data.usernameChange };
}

export type UpdateProfileInput = {
  displayName?: string;
  bio?: string | null;
  avatar?: string | null;
  /** Same three shapes as `avatar`: a data URL to upload, null to clear, absent to leave alone. */
  banner?: string | null;
  /** A group id to show on the profile; null clears it, absent leaves it alone. */
  profileGroup?: string | null;
  /** The picture's outline (Pro Ultra for "square"); absent leaves it alone. */
  avatarShape?: AvatarShape;
  /**
   * The whole list of social links, replacing whatever was there. An empty
   * array clears them; absent leaves them alone.
   */
  profileLinks?: { network: string; url: string; name?: string; autoName?: string }[];
  /** Null clears the gradient; absent leaves it alone. */
  profileTheme?: { from: string; to: string; angle: number } | null;
  /** A YouTube link. Null or "" clears it; absent leaves it alone. */
  song?: string | null;
  /** 0-100. Travels beside the link so it can be changed on its own. */
  songVolume?: number;
  equippedProfileColor?: string | null;
  /** Null clears the choice (back to the highest mark the plan affords); absent leaves it alone. */
  verifiedTone?: "blue" | "gold" | "ruby" | null;
  /** Badge ids this account chose to hide from appearing next to its name. */
  hiddenNameBadges?: string[];
  /** Which partner ads to show (Pro); absent leaves it alone. See lib/partnerAdsMode.ts. */
  partnerAdsMode?: "always" | "rewards" | "never";
  blockCameraEffects?: boolean;
};

export async function updateProfile(input: UpdateProfileInput): Promise<Account> {
  const token = getAccountToken();
  if (!token) throw new Error(translate("accountApi.youAreNotSignedIn"));

  const res = await fetch(`${getSignalingHttpBase()}/account/profile`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });

  if (!res.ok) throw new Error(await parseErrorMessage(res, translate("accountApi.couldNotUpdateTheProfile")));
  const data = (await res.json()) as { account: Account };
  return data.account;
}

/**
 * The avatars this account may choose, and which of the two paid ways in it
 * has.
 *
 * Served rather than built from a local list so the picker and the validation
 * cannot drift: the same catalogue that refuses a save is the one offered.
 * The two booleans are for deciding what to *show* — every one of them is
 * checked again when saving.
 */
export type AvatarOptions = {
  defaults: string[];
  gallery: string[];
  canUseGallery: boolean;
  canUpload: boolean;
  /**
   * Unlocked by the avatar-free experiment rather than by a plan (decided by
   * the API — see lib/avatarFree.ts). Absent from an older API.
   */
  freeGallery?: boolean;
  freeUpload?: boolean;
};

export async function fetchAvatarOptions(): Promise<AvatarOptions> {
  const token = getAccountToken();
  const res = await fetch(`${getSignalingHttpBase()}/account/avatars`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, translate("accountApi.couldNotLoadTheAvatars")));
  return (await res.json()) as AvatarOptions;
}
