"use client";

import { Capacitor } from "@capacitor/core";

// The web app's half of the Electron bridge.
//
// Everything here is defensive by design: this file is part of the *website*,
// which is overwhelmingly loaded in an ordinary browser where none of this
// exists. `isDesktopApp()` is the only gate, and every consumer must keep
// working untouched when it returns false — the desktop build is an
// additional shell around the same site, never a fork of it.
//
// The bridge itself is injected by electron/preload.ts through
// contextBridge, so the renderer never sees `require`, `process`, or any
// Node primitive. What crosses the boundary is this interface and nothing
// else.

// Path prefix used as a *marker* in the OAuth `returnTo`, so the callback
// page can tell "this login was started from the desktop app" apart from an
// ordinary browser login. It has to live in the path specifically: the API
// validates `returnTo` against its origin allowlist and keeps only the
// pathname, dropping query and hash (see the API's resolveOrigin) — so the
// path is the one part of that URL that survives the round trip.
//
// The nonce appended to it is what binds a result back to the request that
// asked for it. Any application on the machine can register a custom
// protocol, so an unsolicited `golive://oauth#token=...` could otherwise be
// injected by another program; the desktop side only accepts a fragment
// whose nonce matches a login it is currently waiting on.
export const DESKTOP_OAUTH_RETURN_PREFIX = "/desktop/oauth/";

export function desktopOAuthReturnPath(nonce: string): string {
  return `${DESKTOP_OAUTH_RETURN_PREFIX}${nonce}`;
}

/** Extracts the nonce from a `next` value, or null when it isn't a desktop login. */
export function desktopOAuthNonce(next: string): string | null {
  if (!next.startsWith(DESKTOP_OAUTH_RETURN_PREFIX)) return null;
  const nonce = next.slice(DESKTOP_OAUTH_RETURN_PREFIX.length).replace(/\/+$/, "");
  return /^[a-zA-Z0-9_-]{8,128}$/.test(nonce) ? nonce : null;
}

// The same marker for Go Live - Lite (the native Rust client, goliveRust). It
// gets a path and a protocol of its own (`golive-lite://`) rather than sharing
// `golive://`: with both apps installed only one of them owns that protocol,
// and the result would land in the wrong app, which ignores the nonce. Does not
// start with DESKTOP_OAUTH_RETURN_PREFIX, so the two never match each other.
export const LITE_OAUTH_RETURN_PREFIX = "/desktop/oauth-lite/";

/** Extracts the nonce from a `next` value, or null when it isn't a Go Live - Lite login. */
export function liteOAuthNonce(next: string): string | null {
  if (!next.startsWith(LITE_OAUTH_RETURN_PREFIX)) return null;
  const nonce = next.slice(LITE_OAUTH_RETURN_PREFIX.length).replace(/\/+$/, "");
  return /^[a-zA-Z0-9_-]{8,128}$/.test(nonce) ? nonce : null;
}

// The same marker for the preview of the Rust desktop rewrite (golive-voltnix,
// its "preview" edition), which installs next to the Electron app and so has
// its own protocol (`golive-voltnix://`) for the same reason as Lite. Its main
// edition takes over `golive://` and DESKTOP_OAUTH_RETURN_PREFIX, so this goes
// away when the rewrite replaces the Electron app.
export const VOLTNIX_OAUTH_RETURN_PREFIX = "/desktop/oauth-voltnix/";

/** Extracts the nonce from a `next` value, or null when it isn't a login from the rewrite's preview. */
export function voltnixOAuthNonce(next: string): string | null {
  if (!next.startsWith(VOLTNIX_OAUTH_RETURN_PREFIX)) return null;
  const nonce = next.slice(VOLTNIX_OAUTH_RETURN_PREFIX.length).replace(/\/+$/, "");
  return /^[a-zA-Z0-9_-]{8,128}$/.test(nonce) ? nonce : null;
}

/** Mirrors electron/channels.ts's CallRingingInfo. */
export interface DesktopRingingCall {
  id: string;
  name: string;
  avatarUrl: string | null;
}

/** Mirrors electron/channels.ts's ToastInfo — what the shell's corner notification draws. */
export interface DesktopToast {
  /** Handed back by onToastClick, so the page knows which one was clicked. */
  id: string;
  title: string;
  body?: string;
  /** An absolute URL (https, or this site's own origin), or null for the GoLive mark. */
  icon?: string | null;
}

/** Mirrors electron/channels.ts's BackgroundSettings. */
export interface DesktopBackgroundSettings {
  runInBackground: boolean;
  openAtLogin: boolean;
  supported: boolean;
}

/** See DesktopBridge.takeWindowShareReport. Mirrors electron/elevatedWindow.ts. */
export interface WindowShareReport {
  /** The window's program runs above Go Live (as administrator). */
  elevated: boolean;
  /** The window covers its whole monitor (full screen or borderless). */
  fills: boolean;
  /** The shell asked whether to share the monitor instead. */
  offered: boolean;
  /** And the person said yes: the share is of the monitor. */
  accepted: boolean;
  /** The program's name, for the message ("Valorant"); may be empty. */
  name: string;
}

export interface DesktopBridge {
  /** The packaged app's version, for the "about"/diagnostics line. */
  readonly appVersion: string;
  // "android" is the Capacitor shell (lib/capacitorBridge.ts) — same
  // contract, same DESKTOP_OAUTH_RETURN_PREFIX handoff, just a phone instead
  // of a desktop OS. Naming this file/function "desktop" predates that and is
  // now a bit narrow, but every consumer already treats "a golive shell
  // exists" as the one thing that matters, never which platform string it
  // carries — see the grep-worthy absence of any `.platform === "win32"`
  // check anywhere in the site's own code.
  // "ios" is the same Capacitor shell on an iPhone/iPad (ios/README.md).
  readonly platform: "darwin" | "win32" | "linux" | "android" | "ios";
  /**
   * Reuse the last shared screen/window for the very next getDisplayMedia,
   * instead of opening the picker. Resolves whether there was one to reuse.
   *
   * Optional because the shell is loaded live and an older build will not
   * have it — every caller has to treat its absence as "no", which is also
   * exactly the old behaviour.
   */
  readonly useSavedShareSource?: () => Promise<boolean>;
  /**
   * What the window being shared is about ("gameplay", "musica"...), worked
   * out from its title in the shell (lib/shareInterest.ts) — never the title
   * itself. Null for a whole screen or an unknown app. Absent on older builds.
   */
  readonly sharedSourceInterest?: () => Promise<string | null>;
  /**
   * Experiment "elevated-window-share" (lib/elevatedWindowShare.ts): whether
   * the shell may offer the whole monitor when the window picked belongs to a
   * program running as administrator and fills that monitor. Absent on older
   * builds, which never offer it.
   */
  readonly setElevatedWindowShare?: (on: boolean) => void;
  /**
   * What the shell learned about the window of the share that just settled
   * (succeeded, failed or was called off), taken once: null for a screen, a
   * browser, or a build without it.
   */
  readonly takeWindowShareReport?: () => Promise<WindowShareReport | null>;
  /**
   * Opens `startUrl` in the user's *real* browser and resolves with the URL
   * fragment the OAuth flow eventually hands back through the app's custom
   * protocol — or null if it was cancelled or timed out.
   *
   * The system browser rather than a window of our own is not a preference:
   * providers actively refuse to authenticate inside embedded browsers
   * (Google returns `disallowed_useragent` outright), and the user's real
   * browser is also where they are already signed in to the provider.
   */
  startOAuth(startUrl: string, nonce: string): Promise<string | null>;
  /** Cancels a pending startOAuth, so its promise settles instead of hanging. */
  cancelOAuth(nonce: string): void;
  /** Opens a URL in the default browser. */
  openExternal(url: string): Promise<void>;

  // The three below are optional for a reason that applies to this whole
  // interface but bites hardest here: the bridge is injected by the *shell
  // the user installed*, while this file ships with the site. A build from
  // before these existed is still out there running today's site, so every
  // one of them must be treated as possibly absent — checked, not assumed.

  /**
   * Hands the shell this installation's id, so the Windows uninstaller can
   * report the removal on its way out. Fire-and-forget, and a no-op on the
   * platforms whose uninstallers cannot run anything.
   */
  reportInstallId?(installId: string): void;

  /**
   * Updates Discord Rich Presence state from the renderer.
   */
  readonly discordRpcUpdate?: (activity: unknown) => void;
  /** Clears Discord Rich Presence. */
  readonly discordRpcClear?: () => void;
  /** Reconfigures Discord RPC (client ID or enabled status). */
  readonly discordRpcConfigure?: (config: { clientId?: string; enabled?: boolean }) => void;
  /** Discord accepted the shell's connection. Missing on shells older than this. */
  readonly onDiscordRpcReady?: (callback: () => void) => () => void;

  /**
   * The two settings that decide whether this machine is reachable with the
   * window closed: whether closing it leaves the app in the tray, and whether
   * the app starts with the system.
   *
   * They are the desktop's entire substitute for a push service — see
   * electron/background.ts, which explains why there is no other option — so
   * a site that finds them absent is talking to a shell from before calls
   * existed, and should say so rather than silently offering a switch that
   * does nothing.
   */
  getBackgroundSettings?(): Promise<DesktopBackgroundSettings | null>;
  setBackgroundSettings?(
    patch: Partial<Pick<DesktopBackgroundSettings, "runInBackground" | "openAtLogin">>
  ): Promise<DesktopBackgroundSettings | null>;

  /**
   * "Somebody is calling" / "they stopped" — null for the second.
   *
   * With the window open this only flashes the taskbar entry; the page is
   * already drawing the ring. With the window closed to the tray it is the
   * ring: the shell opens a small window of its own in the middle of the
   * screen, because throwing the whole app back up to ask one question is not
   * what somebody who closed it wants. Deliberately never steals focus.
   */
  setCallRinging?(call: DesktopRingingCall | null): void;

  /** The call's buttons in the taskbar preview. Windows shells only. See lib/taskbarCallControls. */
  setCallControls?(
    controls: {
      micOn: boolean;
      deafened: boolean;
      micLabel: string;
      deafenLabel: string;
      leaveLabel: string;
    } | null
  ): void;
  /** One of those buttons: "mic", "deafen" or "leave". Returns an unsubscribe function. */
  onCallControl?(callback: (action: string) => void): () => void;

  /**
   * A button pressed in that small window. Returns an unsubscribe function.
   *
   * The shell's window has no session and cannot answer anything itself — it
   * reports the press, and the page acts on it with the connection it has been
   * holding all along.
   */
  onCallAction?(
    callback: (action: { callId: string; action: string; reason?: string }) => void
  ): () => void;

  /**
   * A notification drawn by the shell itself, in the bottom-right corner of
   * the primary monitor, instead of a system toast (see electron/toast.html).
   * Optional like everything the shell grew after the fact: an older build
   * does not have it, and lib/notifications.ts falls back to the system's.
   */
  showToast?(toast: DesktopToast): void;
  /** A click on one of those, by the id it was shown with. Returns an unsubscribe. */
  onToastClick?(callback: (id: string) => void): () => void;

  /**
   * When the bell's newest unread notification arrived (ms since epoch), or 0
   * for none. The shell flashes the taskbar entry for anything newer than what
   * was there the last time the window was in front — opening the window
   * counts as seeing it, even without opening the bell.
   * Optional like the rest: an older build does not have it.
   */
  setNewestUnreadNotification?(at: number): void;

  /**
   * Whether the shell's window is minimised or closed to the tray: the
   * current state first, then every change. Returns an unsubscribe.
   *
   * The desktop's replacement for document.visibilityState, which the shell
   * keeps pinned to "visible" (it runs with background throttling off, and
   * Electron switches the Page Visibility API off with it). Optional like the
   * rest: an older build does not have it, and the presence dot of somebody
   * on one stays green while its window is hidden.
   */
  onWindowBackground?(callback: (background: boolean) => void): () => void;

  /**
   * The machine woke from sleep. Optional like the rest: an older build never
   * fires it and the page falls back to its own wake signals.
   */
  onPowerResume?(callback: () => void): () => void;

  /**
   * Whether the window is hidden behind another application's (a game in full
   * screen): the current state first, then every change, while watched. Returns
   * the way to stop watching. Experiment "desktop-cover-hide" (see
   * lib/desktopCover); absent on shells from before it.
   */
  watchWindowCovered?(callback: (covered: boolean) => void): () => void;

  /** The version already downloaded and waiting to be applied, or null. */
  pendingUpdate?(): Promise<string | null>;
  /**
   * Subscribes to "an update just finished downloading". Returns an
   * unsubscribe function.
   */
  onUpdateReady?(callback: (version: string) => void): () => void;
  /** Quits and applies the downloaded update immediately. */
  installUpdate?(): void;
  /**
   * Asks the shell to check for a release right now rather than on its own
   * six-hourly schedule. Fire-and-forget: the answer, if there is one,
   * arrives later through onUpdateReady.
   */
  checkForUpdate?(): void;
  /**
   * Applies the downloaded update with nobody at the machine (see
   * components/IdleAutoUpdate). Resolves false, doing nothing, when it cannot
   * be done quietly. Absent on shells from before it.
   */
  installUpdateWhenIdle?(): Promise<boolean>;
  /** Seconds since the last keyboard/mouse input anywhere on the system. Absent on older shells. */
  systemIdleSeconds?(): Promise<number>;

  /**
   * Registers global shortcuts in the desktop shell so hotkeys work even
   * when another application has focus.
   */
  setGlobalShortcuts?(shortcuts: Record<string, string>): void;
  /**
   * Subscribes to global shortcut activations from the desktop shell.
   * Returns an unsubscribe function.
   */
  onGlobalShortcut?(callback: (action: string) => void): () => void;
  /**
   * Sets (or clears, with "") the push-to-talk key in the shell, so it is
   * followed even while another application has focus. Undefined on a shell
   * older than the feature — see lib/pushToTalk.ts, the only caller.
   */
  setPushToTalk?(accelerator: string): void;
  /**
   * Subscribes to that key going down and coming up. Returns an unsubscribe
   * function.
   */
  onPushToTalk?(callback: (held: boolean) => void): () => void;

  /**
   * "Desenhar na tela": a pen over the real desktop, in the shell's own
   * windows (see electron/screenPen.ts and lib/screenPen.ts, the only
   * caller). Undefined on a shell older than the feature.
   */
  screenPen?: {
    /** On or off for this person, and the words its toolbar uses. */
    configure(config: { enabled: boolean; labels: Record<string, string> }): void;
    /** One of the three shortcuts was pressed. */
    action(action: "screenPenDraw" | "screenPenShow" | "screenPenViewers"): void;
    /** What happened, for the usage stats. Returns an unsubscribe function. */
    onEvent(callback: (name: string, value?: number) => void): () => void;
  };

  /**
   * "Controle remoto": somebody in the room drives this computer (see
   * lib/remoteControl.ts, the only caller, and electron/remoteControl.ts).
   * Present only on Windows with the input helper shipped — its absence is the
   * feature check. `request` only asks: the yes is a click in a window of the
   * shell's own, which the page can neither draw nor press.
   */
  remoteControl?: {
    request(info: {
      kind: "request" | "offer";
      name: string;
      handle?: string;
      avatar?: string;
      lang: "pt" | "en" | "es";
      /** Their name follows the pointer on this screen (ignored by an app from before it). */
      cursorLabel?: boolean;
      /** "Ouvir o som do computador" is offered in the prompt (ignored by an app from before it). */
      sound?: boolean;
    }): Promise<RemoteControlConsent>;
    /**
     * Starts or stops capturing this computer's sound for the person
     * controlling it; resolves whether it runs. The PCM comes on
     * systemAudio.onData. Absent on an app from before it.
     */
    sound?(on: boolean): Promise<boolean>;
    input(events: RemoteControlInputEvent[]): void;
    /** Holds the input (and lets go of every key) while the other side is reconnecting. */
    pause(paused: boolean): void;
    stop(): void;
    /**
     * The controlling side: while true (the surface has the keyboard, GoLive
     * in front) the Windows key, Alt+Tab and the like are kept from this
     * computer and come back as "key" events. Absent on an app from before it.
     */
    grabKeys?(on: boolean): void;
    /** Text the person controlling copied, onto this computer's clipboard (if the session allows it). */
    setClipboard?(text: string): void;
    /** This computer's clipboard, for a paste while controlling someone (null outside that moment). */
    readClipboard?(): Promise<string | null>;
    onEvent(callback: (event: RemoteControlShellEvent) => void): () => void;
  };

  /**
   * Keeping the window out of screenshots and screen recorders, for protected
   * rooms and view-once files — see lib/captureProtection.ts, the only thing
   * that should touch this. "full" on Windows; "partial" on macOS, where
   * ScreenCaptureKit no longer honours it. Absent on Linux, on the Android
   * shell and on a desktop shell older than the feature.
   */
  captureProtection?: {
    level: "full" | "partial";
    set(on: boolean): Promise<boolean>;
  };

  /**
   * System audio capture with GoLive's own output excluded — the thing that
   * stops a screen share from carrying the room's voices back to the room.
   * See lib/desktopSystemAudio.ts, which is the only thing that should touch
   * this, and electron/systemAudio.ts for what is on the other end.
   *
   * Absent on any machine that cannot do it: every browser, macOS (which
   * leaves Go Live out by another route, see loopbackDevice in
   * electron/main.ts), a Linux without pactl and parec, a Windows build without
   * the helper, and every desktop build from before this existed. Its absence
   * *is* the feature check.
   */
  systemAudio?: {
    /** The PCM format `onData` delivers. Interleaved little-endian. */
    readonly format: { sampleRate: number; channels: number; bitsPerSample: number };
    /**
     * Starts the capture. Resolves false when the helper could not be
     * started, which the caller must treat as "ask getDisplayMedia for audio
     * the ordinary way" rather than as an error.
     *
     * Has to be called before getDisplayMedia: the shell reads "a capture is
     * running" as "do not also attach my own loopback track to this share".
     */
    start(): Promise<boolean>;
    /** Stops the capture. Safe when nothing is running. */
    stop(): void;
    /**
     * Subscribes to the PCM. `onEnded` fires if the capture stops on its own
     * (a device invalidated, or the helper crashed). Returns an unsubscribe.
     */
    onData(onChunk: (chunk: Uint8Array) => void, onEnded: () => void): () => void;
  };
  /**
   * Screen capture encoded on the GPU by a native helper — an experiment (see
   * lib/nativeVideoCapture.ts, the only thing that should touch this, and
   * electron/nativeVideo.ts). Absent unless the helper shipped with the build.
   */
  nativeVideo?: {
    /** Whether this machine has Graphics Capture and a hardware H.264 encoder. */
    probe(): Promise<{ supported: boolean; encoder: string | null }>;
    /**
     * Starts capturing the surface the last getDisplayMedia was answered
     * with. Must follow that call.
     */
    start(options: {
      maxWidth: number;
      maxHeight: number;
      fps: number;
      bitrateKbps: number;
      cursor?: boolean;
      captureMethod?: "duplication" | "wgc";
      /** Deliver the frames over a MessagePort instead of onFrame — see framePort. */
      framePort?: boolean;
    }): Promise<
      | {
          ok: true;
          width: number;
          height: number;
          encoder: string;
          /** The windows this capture is covering — see setIntent. */
          hidden?: { count: number; panelOpened: boolean };
        }
      | {
          ok: false;
          reason: "unsupported" | "no-source" | "timeout" | "no-frames" | "failed";
          detail?: string;
        }
    >;
    /**
     * Whether a share from this page would be captured by the helper at all.
     * The screen picker reads it to decide whether to offer "não mostrar
     * estas janelas", which is something only this capture can do — see
     * HiddenWindows in electron/native/src/videocap.cpp.
     */
    setIntent(wanted: boolean): void;
    control(command: { bitrateKbps?: number; keyFrame?: boolean }): void;
    stop(): void;
    /**
     * This shell can hand the frames over a MessagePort, which the page gives
     * to a worker so they never pass through its main thread. The port arrives
     * as a "message" event on the window. Absent on an older shell.
     */
    framePort?: boolean;
    /**
     * Subscribes to the encoded frames. `onEnded` fires when the capture stops
     * on its own. Returns an unsubscribe.
     */
    onFrame(
      onFrame: (
        meta: { key: boolean; sequence: number; width: number; height: number; timeMs: number },
        data: Uint8Array
      ) => void,
      onEnded: (reason: "target-gone" | "failed") => void
    ): () => void;
  };
}

/** The shell's answer to a remote control request — see electron/channels.ts. */
/** What the person being controlled let through (see electron/channels.ts). */
export type RemoteControlShellPermissions = { mouse: boolean; keyboard: boolean; clipboard: boolean; sound?: boolean };

export type RemoteControlConsent =
  | { ok: true; perms?: RemoteControlShellPermissions }
  | {
      ok: false;
      reason: "declined" | "timeout" | "busy" | "no-source" | "unsupported" | "failed";
      /** "Bloquear" in the prompt: this person may not ask again for an hour, or ever. */
      block?: "hour" | "forever";
    };

/** One input event for golive-input — see electron/channels.ts's RemoteControlInput. */
export type RemoteControlInputEvent =
  | { t: "m"; x: number; y: number }
  | { t: "b"; b: number; d: boolean; x: number; y: number }
  | { t: "w"; dx: number; dy: number }
  | { t: "k"; c: string; d: boolean }
  /** "Modo jogo": the mouse moved by this much, wherever the pointer is. */
  | { t: "d"; dx: number; dy: number }
  /** "Modo jogo": a button pressed or let go where the pointer already is. */
  | { t: "c"; b: number; d: boolean };

/** See electron/channels.ts's RemoteControlEvent. */
export type RemoteControlShellEvent =
  | {
      type: "ended";
      reason: "page" | "banner" | "tray" | "hotkey" | "gone" | "helper" | "idle" | "navigated" | "source-changed";
    }
  | { type: "local" }
  | { type: "blocked"; why: "golive" | "covered" | "elevated" }
  | { type: "zone"; zone: "ok" | "golive" | "covered" | "elevated" }
  | { type: "cursor"; shape: string }
  | { type: "key"; code: string; down: boolean }
  | { type: "perms"; perms: RemoteControlShellPermissions }
  | { type: "clipboard"; text: string }
  | { type: "label"; shown: boolean };

declare global {
  interface Window {
    golive?: DesktopBridge;
  }
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  return window.golive ?? null;
}

/**
 * Hands the shell this installation's id so its uninstaller can report the
 * removal (see electron/main.ts's writeInstallIdFile).
 *
 * Optional on both ends: absent in a browser, and absent in a desktop build
 * from before this existed — hence the optional call rather than a version
 * check, the same pattern every other bridge method here uses. The Android
 * shell has no such method and never will, because Android does not let an
 * app run code while it is being uninstalled.
 */
export function reportInstallIdToShell(installId: string): void {
  getDesktopBridge()?.reportInstallId?.(installId);
}

export function isDesktopApp(): boolean {
  return getDesktopBridge() !== null;
}

/**
 * Specifically the Android shell (see lib/capacitorBridge.ts), as opposed to
 * the Electron one.
 *
 * Note what this is *not*: a narrowing of isDesktopApp() above, which stays
 * true for both and means "a GoLive shell exists at all". Every consumer of
 * that — the download button, the install prompt, the open-in-app banner —
 * wants exactly that question, and answering it differently on Android would
 * start offering the app to people already inside it.
 *
 * This one exists because the participant list does need to tell them apart:
 * a phone icon and a monitor icon say different things about who is in the
 * room — and because currentAnnouncementDevice() turns it into the
 * "mobile-app" the /metrics platform gauge and announcement targeting are
 * both keyed on.
 *
 * Asks Capacitor rather than `window.golive`, which is the whole point. The
 * two shells fill that bridge in at very different moments: Electron's
 * preload runs before any page script, so reading it is safe from the first
 * line of the bundle, while the Android one is assembled in an effect that
 * awaits two dynamic imports and two native calls (see initCapacitorBridge).
 * Meanwhile signalingClient's constructor registers a stored guest name at
 * module-eval time, and the device it reports is read once, at ws.onopen,
 * with nothing re-registering afterwards. Keyed on the bridge, that returning
 * guest was counted as "mobile-browser" for the life of the connection and
 * missed every announcement aimed at the app. Capacitor's own global is
 * injected by the native layer ahead of the page's scripts — the same thing
 * initCapacitorBridge already trusts synchronously on its first line — so
 * this answer is correct from the first render instead of a few hundred ms
 * in.
 *
 * Still false in an ordinary browser and in the Electron shell, where
 * getPlatform() is "web": on the site this is the same constant it always
 * was.
 */
export function isMobileApp(): boolean {
  if (typeof window === "undefined") return false;
  if (!Capacitor.isNativePlatform()) return false;
  const platform = Capacitor.getPlatform();
  return platform === "android" || platform === "ios";
}

/**
 * Specifically the iOS shell (ios/README.md). The one place the two phone apps
 * have to behave differently on purpose is selling: inside an App Store app a
 * digital plan may only be sold through Apple's in-app purchase, so the iOS
 * app sells nothing at all (see lib/storePolicy.ts). Everything else asks
 * isMobileApp(), which is true for both.
 */
export function isIOSApp(): boolean {
  if (typeof window === "undefined") return false;
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
}

// Nonces come from the platform CSPRNG rather than Math.random: this value
// is the only thing standing between a real login result and one injected by
// another process on the same machine (see the prefix comment above).
export function createOAuthNonce(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/**
 * Asks the desktop shell to start the next screen share from the last one's
 * source, with no picker.
 *
 * Resolves false anywhere that cannot do it — a browser, the Android shell, a
 * desktop build from before this existed, or a first share with nothing saved
 * — and false simply means the picker opens, which is what always happened.
 */
// "arm", not "use": a `use` prefix is reserved for React hooks, and this is a
// plain async call made from an event handler — named otherwise, every lint
// rule about hook ordering would apply to it and none of them would be right.
export async function armSavedShareSource(): Promise<boolean> {
  const bridge = getDesktopBridge();
  if (!bridge?.useSavedShareSource) return false;
  try {
    return await bridge.useSavedShareSource();
  } catch {
    return false;
  }
}

/**
 * Either installed shell, desktop or Android.
 *
 * The app is account-only (the API refuses a guest register from it — see
 * signaling.ts), so several screens have to offer signing in instead of a
 * name box. One question, asked in one place, so a third shell is one line
 * here rather than a hunt through the screens.
 */
/**
 * Which phone app this is — "ios" or "android" — or null outside them. What
 * reports "ios-app" or "android-app" for feature and announcement targeting
 * (see lib/announcement.ts's currentAnnouncementDevice).
 */
export function mobileAppOS(): "ios" | "android" | null {
  if (!isMobileApp()) return null;
  return Capacitor.getPlatform() === "ios" ? "ios" : "android";
}

/**
 * The system this computer runs, for the desktop app's own badge in the
 * participant list (the server reads everybody else's the same way, off the
 * User-Agent the shell leaves untouched). Null on anything else.
 */
export function selfDesktopOS(): "windows" | "macos" | "linux" | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/.test(ua)) return "macos";
  if (/Linux|X11|CrOS/.test(ua)) return "linux";
  return null;
}

export function isAppShell(): boolean {
  return isDesktopApp() || isMobileApp();
}
