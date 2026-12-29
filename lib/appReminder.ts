"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthContext";
import { trackDownloadClick, type DownloadSource } from "./analytics";
import { isIosDevice, isObsClient, isStandaloneDisplay } from "./browserEnv";
import { useCallSession } from "./callSession";
import { isAppShell } from "./desktop";
import { APP_STORE_URL, GOOGLE_PLAY_URL, detectDownloadPlatform } from "./downloadTargets";
import { trackFeatureEvent, useFeature } from "./features";
import {
  getStoredOpenRoomsInApp,
  setStoredOpenInAppDismissed,
  setStoredOpenRoomsInApp,
} from "./mediaPreferences";
import { isNewcomer } from "./newcomer";
import {
  afterClick,
  afterHave,
  afterLater,
  afterShow,
  parseReminder,
  pickTopic,
  reminderDue,
  reminderKind,
  type AppOs,
  type ReminderState,
  type ReminderTopic,
} from "./appReminderPlan";

// Reminding people in a browser that the app exists (experiment
// "app-reminder"), for good: when it comes back and what it says is decided in
// lib/appReminderPlan.ts, and this is everything that needs a browser.
//
// Two places show it, never both at once since they share one clock: a card in
// the corner of the pages (components/AppReminder) and a strip above a room
// (components/OpenInAppBanner). Inside the experiment they replace the prompts
// that were asked once and never again (InstallAppButton, and that banner's
// own text); outside it those stay exactly as they were.

export const APP_REMINDER_FEATURE = "app-reminder";

/** Attributes: os, topic (the advantage, or "open"), place (card, room). */
export const APP_REMINDER_EVENTS = {
  /** It appeared; value = how many times it has, in this browser. */
  show: "app_rem_show",
  /** To the store or to /app; value = the same count: how many it took. */
  click: "app_rem_click",
  /** ✕ or "agora não". */
  later: "app_rem_later",
  /** "Já tenho o app". */
  have: "app_rem_have",
  /** Took the offer to open rooms in the app they already have. */
  open: "app_rem_open",
  /** Any download link of the site, in every group. Attributes: os, source. */
  download: "app_dl_click",
  /** The result: an account's first time in a freshly installed app. Attribute: os. */
  firstOpen: "app_first_open",
} as const;

/** Every link to a download or a store goes through here, so both sides are counted. */
export function trackAppDownload(source: DownloadSource, os: AppOs) {
  trackDownloadClick(source, os);
  trackFeatureEvent(APP_REMINDER_EVENTS.download, { tags: { os, source } });
}

// ---------------------------------------------------------------------------
// This machine

/** The app this browser's machine would install, or null (inside an app, OBS, an unknown system). */
export function detectAppOs(): AppOs | null {
  if (typeof window === "undefined" || isAppShell() || isStandaloneDisplay() || isObsClient()) return null;
  // First, because an iPad says it is a Mac.
  if (isIosDevice()) return "ios";
  if (/Android/i.test(navigator.userAgent)) return "android";
  return detectDownloadPlatform(navigator.userAgent);
}

export function isPhoneOs(os: AppOs): os is "android" | "ios" {
  return os === "android" || os === "ios";
}

/** The phone apps' store pages; Play's says where the person came from (Play Console, "Aquisição"). */
export function storeUrl(os: "android" | "ios"): string {
  if (os === "ios") return APP_STORE_URL;
  return `${GOOGLE_PLAY_URL}&referrer=${encodeURIComponent("utm_source=site&utm_campaign=app_reminder")}`;
}

const noopSubscribe = () => () => {};

/** detectAppOs() for a component: null on the server and while hydrating. */
export function useAppOs(): AppOs | null {
  return useSyncExternalStore(noopSubscribe, detectAppOs, () => null);
}

/** The phone whose store the "App para PC" rows should point at instead, for whoever is in the experiment. */
export function usePhoneAppOffer(): "android" | "ios" | null {
  const os = useAppOs();
  const { enabled } = useFeature(APP_REMINDER_FEATURE, { track: false });
  return enabled && os && isPhoneOs(os) ? os : null;
}

// ---------------------------------------------------------------------------
// What is remembered

const STORAGE_KEY = "sharescreen:appReminder";
const listeners = new Set<() => void>();

/** Null when storage is refused: nothing could be remembered, so nothing is shown. */
function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return null;
  }
}

function update(change: (state: ReminderState, now: number) => ReminderState) {
  try {
    // Read again rather than kept: another tab may have answered meanwhile.
    const next = change(parseReminder(readRaw()), Date.now());
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage refused.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/**
 * Notes that this browser was in a room and that it shared a screen, which is
 * what picks the advantage told next. Kept in this browser only.
 */
export function useNoteAppUse(inRoom: boolean, sharing: boolean) {
  useEffect(() => {
    if (inRoom && !isAppShell()) update((state, now) => ({ ...state, callAt: now }));
  }, [inRoom]);
  useEffect(() => {
    if (!sharing || isAppShell()) return;
    return () => update((state, now) => ({ ...state, shareAt: now }));
  }, [sharing]);
}

// ---------------------------------------------------------------------------
// Showing it

export type AppReminder = { os: AppOs; kind: "download" | "open"; topic: ReminderTopic };

/** How often it looks again while something else holds the screen. */
const RETRY_MS = 5000;

/** Something the reminder must not cover, or be covered by. */
function screenTaken(): boolean {
  const fullscreen =
    document.fullscreenElement ??
    (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;
  return Boolean(fullscreen || document.querySelector('[role="dialog"][aria-modal="true"], [data-event-promo]'));
}

/**
 * The reminder to draw in `place` right now, and its answers. `active`: this
 * place is on screen and may show one.
 */
export function useAppReminder(place: "card" | "room", active: boolean, delayMs: number) {
  const pathname = usePathname();
  const os = useAppOs();
  const { connections, loading } = useAuth();
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const [due, setDue] = useState<AppReminder["kind"] | null>(null);
  const [shown, setShown] = useState<AppReminder | null>(null);

  const apps = connections?.apps;
  const seenInAppAt = (os && (isPhoneOs(os) ? apps?.phone : apps?.desktop)) ?? null;

  const kindNow = useCallback((): AppReminder["kind"] | null => {
    const stored = readRaw();
    if (!os || stored === null) return null;
    const state = parseReminder(stored);
    const now = Date.now();
    if (!reminderDue(state, now)) return null;
    return reminderKind({ os, state, seenInAppAt, asksAtTheDoor: getStoredOpenRoomsInApp(), now });
  }, [os, seenInAppAt]);

  // The clock and the storage are read here, after hydration; again on each
  // page, so a tab left open for days still gets there.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDue(active && !loading ? kindNow() : null);
  }, [active, loading, kindNow, raw, pathname]);

  // Exposure at the same moment on both sides: when it would appear.
  const { enabled } = useFeature(APP_REMINDER_FEATURE, { track: due !== null });

  useEffect(() => {
    if (!due || !enabled || !os || shown) return;
    let timer: ReturnType<typeof setTimeout>;
    const attempt = () => {
      // The strip is part of the room's own layout and covers nothing.
      if (document.visibilityState !== "visible" || (place === "card" && screenTaken())) {
        timer = setTimeout(attempt, RETRY_MS);
        return;
      }
      // Another tab may have shown it during the wait.
      const kind = kindNow();
      if (!kind) return;
      const state = parseReminder(readRaw());
      const topic = pickTopic(os, state, Date.now());
      update((current, now) => afterShow(current, kind === "download" ? topic : null, now));
      setShown({ os, kind, topic });
      trackFeatureEvent(APP_REMINDER_EVENTS.show, {
        feature: APP_REMINDER_FEATURE,
        value: state.shows + 1,
        tags: { os, topic: kind === "open" ? "open" : topic, place },
      });
    };
    timer = setTimeout(attempt, delayMs);
    return () => clearTimeout(timer);
  }, [due, enabled, os, shown, place, delayMs, kindNow]);

  function answer(event: string, change: (state: ReminderState, now: number) => ReminderState) {
    if (!shown) return;
    trackFeatureEvent(event, {
      feature: APP_REMINDER_FEATURE,
      value: parseReminder(readRaw()).shows,
      tags: { os: shown.os, topic: shown.kind === "open" ? "open" : shown.topic, place },
    });
    update(change);
    setShown(null);
  }

  /** From now on RoomAppGate asks before a room is opened here. */
  function askAtTheDoor() {
    setStoredOpenRoomsInApp(true);
    setStoredOpenInAppDismissed(false);
  }

  return {
    reminder: enabled ? shown : null,
    download() {
      if (shown) trackAppDownload(place === "card" ? "reminder" : "room-reminder", shown.os);
      answer(APP_REMINDER_EVENTS.click, afterClick);
    },
    later: () => answer(APP_REMINDER_EVENTS.later, afterLater),
    have() {
      if (shown && !isPhoneOs(shown.os)) askAtTheDoor();
      answer(APP_REMINDER_EVENTS.have, afterHave);
    },
    openInApp() {
      // In a room the handoff itself finds out whether the app is there (see
      // RoomAppGate), and only then turns the asking on.
      if (place === "card") askAtTheDoor();
      // Trying it without being known to have it proves nothing yet.
      answer(APP_REMINDER_EVENTS.open, shown?.kind === "open" ? afterHave : afterClick);
    },
  };
}

/** Whether a call is going on in this tab — no reminder floats over one. */
export function useInCall(): boolean {
  return useCallSession() !== null;
}

// ---------------------------------------------------------------------------
// The result

const FIRST_OPEN_KEY = "sharescreen:appFirstOpen";

/**
 * Inside the app: counts the account's first time in an app just installed.
 * An app that was already here when this was written is not a newcomer to its
 * own storage (lib/newcomer), so it is never counted.
 */
export function useReportFirstOpen() {
  const { account } = useAuth();
  const accountId = account?.id ?? null;
  const reported = useRef(false);
  useEffect(() => {
    if (!accountId || reported.current || !isAppShell() || !isNewcomer()) return;
    reported.current = true;
    try {
      if (window.localStorage.getItem(FIRST_OPEN_KEY)) return;
      window.localStorage.setItem(FIRST_OPEN_KEY, "1");
    } catch {
      return;
    }
    const os = isIosDevice() ? "ios" : /Android/i.test(navigator.userAgent) ? "android" : detectDownloadPlatform(navigator.userAgent);
    trackFeatureEvent(APP_REMINDER_EVENTS.firstOpen, { tags: { os } });
  }, [accountId]);
}
