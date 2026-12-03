"use client";

// Real screen sharing in the iPhone app.
//
// iOS gives web pages no screen capture at all (no getDisplayMedia in Safari
// or in a WKWebView), so the share does not happen in this page. It happens in
// ios/App/Broadcast: a ReplayKit "Broadcast Upload Extension", a separate
// process iOS starts when the person confirms the system's "Iniciar
// transmissão" sheet, which then receives every frame of the whole screen —
// including while the person is in other apps, which is the point.
//
// That process cannot hand frames to this page (and this page is suspended
// while the person is in another app anyway), so it does the whole job on its
// own: it opens its own socket, registers with this person's login, joins
// this room as another device of theirs ("Nome (2)"), and sends the screen to
// everyone in the room with native WebRTC, speaking the same signalling as
// lib/useRoomMedia.ts's broadcaster. The server lets it in without a captcha
// or the "another device?" question on the strength of a token this session
// asks for first (signalingClient.requestScreenCompanion).
//
// What crosses over to the extension is a small JSON written into the App
// Group both processes share (ios/App/App/ScreenBroadcastPlugin.swift); its
// state comes back the same way, as "stateChange" events.
//
// Behind the experiment below: new, costly for the phone, and only testable on
// a real device.

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isIOSApp } from "./desktop";
import { signalingClient } from "./signalingClient";
import { getSignalingHttpBase, getSignalingWsUrl } from "./roomsApi";
import { groupAuthToken } from "./groupsApi";
import { iceConfigFor } from "./iceConfig";
import { BUILD_VERSION } from "./buildVersion";
import { trackFeatureEvent } from "./features";
import { translate } from "./i18n";

/** The feature's key in the admin panel. Target: user. */
export const IOS_SCREEN_FEATURE = "ios-screen-share";

/** Every event this reports — each must be a site event of the feature. */
export const IOS_SCREEN_EVENTS = {
  /** "Compartilhar tela" pressed and the system sheet asked for. */
  start: "ios_screen_start",
  /** The extension is in the room and sending. */
  live: "ios_screen_live",
  /** It ended with an error (the extension's or ours). */
  fail: "ios_screen_fail",
  /** Stopped from the room's button. */
  stop: "ios_screen_stop",
} as const;

/**
 * The screen's sound: the extension sends what the phone's apps are playing
 * (ReplayKit's app audio, ios/App/Broadcast/ReplayAudioDevice.swift) with the
 * picture. Target: user. Off until the person turns its switch on in the
 * room's "⋯" menu: it costs the phone more, and nobody has heard it yet.
 */
export const IOS_SCREEN_AUDIO_FEATURE = "ios-screen-audio";

export const IOS_SCREEN_AUDIO_EVENTS = {
  /** The switch turned on / off. */
  on: "ios_screen_audio_on",
  off: "ios_screen_audio_off",
  /** A broadcast asked to start with sound. */
  start: "ios_screen_audio_start",
  /** A broadcast with sound reached the room. */
  live: "ios_screen_audio_live",
} as const;

/**
 * "paused": the server stopped the broadcast for an ad (lib/broadcastAdGate.ts),
 * exactly as it does a computer's share. The popup comes up in this page —
 * see the apply() below — and the broadcast resumes when it is answered.
 */
export type IOSScreenState =
  | "idle"
  // This page's own two, between a press and the extension's answer: the
  // system sheet is up (or the extension is still starting), and the
  // broadcast is being taken down — iOS needs a few seconds after the
  // extension ends before it can start another, so the button waits too.
  | "pending"
  | "stopping"
  | "connecting"
  | "live"
  | "paused"
  | "error";

interface StateEvent {
  state: IOSScreenState;
  /** Human-readable, already in the phone's language (the extension writes it). */
  message?: string;
  /** While "paused": the server's gate message, as JSON. */
  adGate?: string;
}

interface ScreenBroadcastPlugin {
  /** Stores the config for the extension and opens the system's broadcast sheet. */
  start(options: { config: string }): Promise<void>;
  /** Asks a running broadcast to end. */
  stop(): Promise<void>;
  getState(): Promise<StateEvent>;
  /** Hands the ad gate popup's answer to the extension, which sends it as its own. */
  adGate(options: { message: string }): Promise<void>;
  /**
   * The room shows this iPhone's own screen (on) or stops showing it. While
   * on, "selfPreview" brings a fresh picture of it a few times a second.
   * Missing on app builds older than the preview; the promise rejects there.
   */
  setSelfPreview(options: { on: boolean }): Promise<void>;
  addListener(event: "stateChange", listener: (event: StateEvent) => void): Promise<PluginListenerHandle>;
  addListener(event: "selfPreview", listener: (event: { image?: string }) => void): Promise<PluginListenerHandle>;
}

const ScreenBroadcast = registerPlugin<ScreenBroadcastPlugin>("ScreenBroadcast");

/**
 * Whether this app build can do it at all: the iOS app, and a build new enough
 * to carry the plugin (an older install from the store simply does not).
 */
export function isIOSScreenBroadcastAvailable(): boolean {
  return isIOSApp() && Capacitor.isPluginAvailable("ScreenBroadcast");
}

function noopSubscribe() {
  return () => {};
}

/**
 * Whether this build's extension can send sound: a build that has it lists
 * the plugin's "screenAudio" method. An older build would ignore the request
 * and share silently, so the switch is not offered there.
 */
export function isIOSScreenAudioSupported(): boolean {
  if (!isIOSScreenBroadcastAvailable()) return false;
  const headers = (Capacitor as unknown as {
    PluginHeaders?: { name?: string; methods?: { name?: string }[] }[];
  }).PluginHeaders;
  return Boolean(headers?.some((h) => h?.name === "ScreenBroadcast" && h.methods?.some((m) => m?.name === "screenAudio")));
}

export function useIOSScreenAudioSupported(): boolean {
  return useSyncExternalStore(noopSubscribe, isIOSScreenAudioSupported, () => false);
}

// The switch, kept in this browser. Off unless turned on.
const SCREEN_AUDIO_KEY = "golive.iosScreenAudio";
let screenAudioPref: boolean | null = null;
const screenAudioListeners = new Set<() => void>();

function readScreenAudio(): boolean {
  if (screenAudioPref === null) {
    try {
      screenAudioPref = window.localStorage.getItem(SCREEN_AUDIO_KEY) === "1";
    } catch {
      screenAudioPref = false;
    }
  }
  return screenAudioPref;
}

function subscribeScreenAudio(listener: () => void) {
  screenAudioListeners.add(listener);
  return () => screenAudioListeners.delete(listener);
}

/** Takes effect on the next share: a running broadcast keeps what it started with. */
export function setIOSScreenAudio(on: boolean) {
  screenAudioPref = on;
  try {
    window.localStorage.setItem(SCREEN_AUDIO_KEY, on ? "1" : "0");
  } catch {
    // Still on for this visit.
  }
  trackFeatureEvent(on ? IOS_SCREEN_AUDIO_EVENTS.on : IOS_SCREEN_AUDIO_EVENTS.off, { feature: IOS_SCREEN_AUDIO_FEATURE });
  screenAudioListeners.forEach((listener) => listener());
}

export function useIOSScreenAudio(): boolean {
  return useSyncExternalStore(subscribeScreenAudio, readScreenAudio, () => false);
}

/** Whether the broadcast running now was started with sound (for the "live" event). */
let startedWithAudio = false;

/**
 * isIOSScreenBroadcastAvailable as a hook: false on the server and in the
 * first client render, so the markup a page hydrates with never depends on it.
 */
export function useIOSScreenBroadcastAvailable(): boolean {
  return useSyncExternalStore(noopSubscribe, isIOSScreenBroadcastAvailable, () => false);
}

// --- state, shared by every component that shows it ----------------------

type Snapshot = { state: IOSScreenState; message: string | null };
let snapshot: Snapshot = { state: "idle", message: null };
const listeners = new Set<() => void>();
let wired = false;

function setSnapshot(next: Snapshot) {
  if (next.state === snapshot.state && next.message === snapshot.message) return;
  const wasLive = snapshot.state === "live";
  snapshot = next;
  if (next.state === "live" && !wasLive) {
    trackFeatureEvent(IOS_SCREEN_EVENTS.live, { feature: IOS_SCREEN_FEATURE });
    if (startedWithAudio) trackFeatureEvent(IOS_SCREEN_AUDIO_EVENTS.live, { feature: IOS_SCREEN_AUDIO_FEATURE });
  }
  if (next.state === "error") trackFeatureEvent(IOS_SCREEN_EVENTS.fail, { feature: IOS_SCREEN_FEATURE });
  listeners.forEach((listener) => listener());
}

// How long "pending" may last with no word from the extension — the sheet
// was closed without starting, most likely.
const PENDING_TIMEOUT_MS = 15_000;
// How long "stopping" lasts at the least, and at the most. The extension says
// "idle" at once; iOS takes a little longer to let go of the capture, and a
// sheet opened in between still shows the old broadcast running.
const STOPPING_MIN_MS = 2_500;
const STOPPING_MAX_MS = 8_000;
let localTimer: ReturnType<typeof setTimeout> | null = null;
let stoppingSince = 0;

function clearLocalTimer() {
  if (localTimer) clearTimeout(localTimer);
  localTimer = null;
}

function wire() {
  if (wired || !isIOSScreenBroadcastAvailable()) return;
  wired = true;
  const apply = (event: StateEvent) => {
    const state = event.state ?? "idle";
    relayAdGate(event);
    // While waiting on the sheet, "idle" is only the extension not having
    // started yet; the timeout settles it if it never does.
    if (snapshot.state === "pending" && state === "idle") return;
    // Being taken down: the end is kept on screen until iOS is done too.
    if (snapshot.state === "stopping" && (state === "idle" || state === "error")) {
      clearLocalTimer();
      const wait = Math.max(0, stoppingSince + STOPPING_MIN_MS - Date.now());
      localTimer = setTimeout(() => setSnapshot({ state: "idle", message: null }), wait);
      return;
    }
    if (snapshot.state === "stopping") return;
    clearLocalTimer();
    setSnapshot({ state, message: event.message ? String(event.message) : null });
  };
  void ScreenBroadcast.addListener("stateChange", apply).catch(() => {});
  // A broadcast can already be running when this page loads (the app was
  // reopened mid-share); the button has to say so from the first frame.
  void ScreenBroadcast.getState().then(apply).catch(() => {});
}

// The broadcast's ad gate, shown in this page with the same popup a
// computer's share gets (signalingClient.showRelayedBroadcastAdGate). Its
// answer goes back to the extension, whose connection is the paused one.
function relayAdGate(event: StateEvent) {
  if (event.state === "paused" && event.adGate) {
    try {
      const gate = JSON.parse(event.adGate) as { totalSeconds?: unknown; firstHours?: unknown; intervalHours?: unknown };
      signalingClient.showRelayedBroadcastAdGate(
        {
          totalSeconds: typeof gate.totalSeconds === "number" ? gate.totalSeconds : 0,
          firstHours: typeof gate.firstHours === "number" ? gate.firstHours : 6,
          intervalHours: typeof gate.intervalHours === "number" ? gate.intervalHours : 2,
        },
        (msg) => void ScreenBroadcast.adGate({ message: JSON.stringify(msg) }).catch(() => {})
      );
      return;
    } catch {
      // Unreadable: fall through and treat the gate as gone.
    }
  }
  signalingClient.clearRelayedBroadcastAdGate();
}

function subscribe(listener: () => void) {
  wire();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const IDLE: Snapshot = { state: "idle", message: null };

/** The extension's state, live. Always idle outside the iOS app. */
export function useIOSScreenBroadcast(): Snapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => IDLE);
}

/** True while a broadcast is starting or running — what the share button shows as "on". */
export function isIOSScreenActive(state: IOSScreenState): boolean {
  return state === "pending" || state === "connecting" || state === "live" || state === "paused";
}

/** Between a press and the answer — the button takes no second press. */
export function isIOSScreenBusy(state: IOSScreenState): boolean {
  return state === "pending" || state === "stopping";
}

// --- actions -----------------------------------------------------------------

function refusalMessage(reason: string): string {
  if (reason === "permission") return translate("iosScreen.notAllowedInRoom");
  if (reason === "banned") return translate("iosScreen.banned");
  return translate("iosScreen.couldNotStart");
}

/**
 * Starts the broadcast for `room`: gets the server's token, hands the
 * extension everything it needs, and opens the system sheet. Resolves once the
 * sheet is up; what happens next (the person confirming or not, the extension
 * joining) arrives through useIOSScreenBroadcast.
 */
export async function startIOSScreenBroadcast(
  room: string,
  options: {
    /**
     * A group voice room with the stream-preview experiment on: the extension
     * sends the rooms list's hover picture itself, as the page does for a
     * computer's share (lib/streamPreview.ts).
     */
    preview?: { groupId: string; channelId: string } | null;
    /** Send the screen's sound too — the caller checks the experiment and the switch. */
    audio?: boolean;
  } = {}
): Promise<void> {
  trackFeatureEvent(IOS_SCREEN_EVENTS.start, { feature: IOS_SCREEN_FEATURE });
  const audio = Boolean(options.audio) && isIOSScreenAudioSupported();
  startedWithAudio = audio;
  if (audio) trackFeatureEvent(IOS_SCREEN_AUDIO_EVENTS.start, { feature: IOS_SCREEN_AUDIO_FEATURE });
  let companion: Awaited<ReturnType<typeof signalingClient.requestScreenCompanion>>;
  try {
    companion = await signalingClient.requestScreenCompanion(room);
  } catch (err) {
    // The server's reason code (see the API's "screen-companion-token").
    setSnapshot({ state: "error", message: refusalMessage(err instanceof Error ? err.message : "") });
    return;
  }
  const config = {
    v: 1,
    wsUrl: getSignalingWsUrl(),
    room,
    companionToken: companion.companionToken,
    loginToken: companion.loginToken,
    name: companion.name,
    // The exact servers this page would use right now — TURN included only
    // when this account may use it (see lib/iceConfig.ts). The extension has
    // no way to work that out on its own.
    iceServers: iceConfigFor(false).iceServers ?? [],
    preview: options.preview
      ? {
          url: `${getSignalingHttpBase()}/groups/${encodeURIComponent(options.preview.groupId)}/channels/${encodeURIComponent(options.preview.channelId)}/stream-preview`,
          token: groupAuthToken(),
        }
      : null,
    version: BUILD_VERSION,
    audio,
    createdAt: Date.now(),
  };
  try {
    await ScreenBroadcast.start({ config: JSON.stringify(config) });
    // The sheet is up. "pending" rather than "connecting": nothing runs until
    // the person confirms it, and they may close it instead — which nothing
    // reports, so the timeout puts the button back.
    clearLocalTimer();
    setSnapshot({ state: "pending", message: null });
    localTimer = setTimeout(() => {
      if (snapshot.state === "pending") setSnapshot({ state: "idle", message: null });
    }, PENDING_TIMEOUT_MS);
  } catch {
    setSnapshot({ state: "error", message: translate("iosScreen.couldNotStart") });
  }
}

/** Ends a running broadcast. iOS shows its own "transmissão encerrada" note. */
export async function stopIOSScreenBroadcast(): Promise<void> {
  if (snapshot.state === "stopping") return;
  // Still at the sheet: nothing is running to take down. Back to idle at
  // once — and the stop still sent, in case the extension started just now.
  if (snapshot.state === "pending") {
    clearLocalTimer();
    setSnapshot({ state: "idle", message: null });
    void ScreenBroadcast.stop().catch(() => {});
    return;
  }
  trackFeatureEvent(IOS_SCREEN_EVENTS.stop, { feature: IOS_SCREEN_FEATURE });
  clearLocalTimer();
  stoppingSince = Date.now();
  setSnapshot({ state: "stopping", message: null });
  // If the extension never answers (already gone), the end still comes.
  localTimer = setTimeout(() => setSnapshot({ state: "idle", message: null }), STOPPING_MAX_MS);
  try {
    await ScreenBroadcast.stop();
  } catch {
    // Nothing running, or the extension already gone: the timeout ends it.
  }
}

/**
 * Leaving the room ends the broadcast started from it — on this phone, at
 * once, whatever the server decides (it keeps the screen up while another
 * device of the same person is still in the room). Not counted as a press of
 * "Parar". Safe to call when nothing runs.
 */
export function stopIOSScreenBroadcastOnLeave() {
  if (!isIOSScreenBroadcastAvailable() || !isIOSScreenActive(snapshot.state)) return;
  clearLocalTimer();
  if (snapshot.state === "pending") {
    setSnapshot({ state: "idle", message: null });
  } else {
    stoppingSince = Date.now();
    setSnapshot({ state: "stopping", message: null });
    localTimer = setTimeout(() => setSnapshot({ state: "idle", message: null }), STOPPING_MAX_MS);
  }
  void ScreenBroadcast.stop().catch(() => {});
}

/**
 * A picture of this iPhone's screen while it is being shared, for the room's
 * own tile — a few frames a second, made by the extension. null until the
 * first one arrives, while `active` is false, and on an app build without it
 * (the tile then says what is going on instead of showing it).
 */
export function useIOSScreenSelfPreview(active: boolean): string | null {
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !isIOSScreenBroadcastAvailable()) return;
    let disposed = false;
    let handle: PluginListenerHandle | null = null;
    void ScreenBroadcast.addListener("selfPreview", (event) => {
      if (!disposed && typeof event.image === "string" && event.image.startsWith("data:image/jpeg;base64,")) {
        setImage(event.image);
      }
    })
      .then((h) => {
        if (disposed) void h.remove();
        else handle = h;
      })
      .catch(() => {});
    void ScreenBroadcast.setSelfPreview({ on: true }).catch(() => {});
    return () => {
      disposed = true;
      void handle?.remove();
      void ScreenBroadcast.setSelfPreview({ on: false }).catch(() => {});
      setImage(null);
    };
  }, [active]);
  return active ? image : null;
}

/** Forgets an error once it has been read (the ✕ on the notice). */
export function dismissIOSScreenError() {
  if (snapshot.state === "error") setSnapshot({ state: "idle", message: null });
}
