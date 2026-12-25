// GoLive desktop shell.
//
// This is a *shell around the deployed site*, not a second copy of it. The
// window loads https://golive.nemtudo.me (or whatever GOLIVE_APP_URL says)
// and the entire UI, all the WebRTC, the whole mesh implementation
// come from there unchanged. That is a deliberate choice and worth stating,
// because the obvious alternative — bundling the Next build inside the app —
// would buy nothing here: this is a real-time communication app, so it is
// useless without a network connection anyway, and the site has server-side
// API routes (/api/giphy, /api/umami) that a static export cannot serve. One
// deploy, one thing to keep working.
//
// What the shell genuinely adds, and what all the code below is for:
//
//   1. A screen picker. Electron does not implement getDisplayMedia's own
//      chooser, so without setDisplayMediaRequestHandler the app's single
//      most important feature simply fails.
//   2. A working OAuth flow. Providers refuse to authenticate inside an
//      embedded browser, so login has to leave the app and come back.
//   3. The security posture a remote-content window requires: no Node in the
//      renderer, no navigating away from our own origin, no in-app windows
//      for third-party links.

// Has to stay first: it may restart the process (see the file).
import "./linuxEgl";
import {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  autoUpdater as nativeAutoUpdater,
  powerMonitor,
  screen,
  session,
  shell,
  Tray,
  type DesktopCapturerSource,
} from "electron";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import {
  CAPTURE_PROTECTION_ARG,
  IPC,
  NATIVE_VIDEO_ARG,
  REMOTE_CONTROL_ARG,
  SYSTEM_AUDIO_ARG,
  VERSION_ARG,
  type NativeVideoStartOptions,
  type CallOverlayChoice,
  type CallOverlayData,
  type CallRingingInfo,
  type PickerAudioApp,
  type PickerChoice,
  type PickerData,
  type PickerHiddenApp,
  type PickerSource,
  type ToastAction,
  type ToastInfo,
  type ToastWindowData,
} from "./channels";
// The website's own definition of the marker path, imported rather than
// re-implemented: both sides have to agree on the exact nonce format or a
// perfectly good login is silently dropped, and a regex copied into two
// files is precisely the kind of thing that drifts. The module is pure —
// no React, no imports, nothing that touches `window` at load time — so it
// bundles into the main process without dragging the app in with it.
import { desktopOAuthNonce } from "../lib/desktop";
import { classifyShareTitle, type ShareInterest } from "../lib/shareInterest";
import { initAutoUpdater } from "./updater";
import {
  createInputHook,
  inputHookEnabled,
  onInputHookEnabledChange,
  setInputHookEnabled,
} from "./inputHook";
import { createScreenPen } from "./screenPen";
import { createRemoteControl, isRemoteControlAvailable } from "./remoteControl";
import { createCoverWatch } from "./windowCover";
import { createElevatedWindowShare } from "./elevatedWindow";
import { getDiscordRpc, type DiscordActivity } from "./discordRpc";
import { createStoreDesktopShortcutOnce } from "./storeShortcut";
import {
  applyFirstRunDefaults,
  getBackgroundSettings,
  HIDDEN_ARG,
  launchedHiddenAsync,
  loginItemSupported,
  setOpenAtLogin,
  setRunInBackground,
} from "./background";
import { isWaylandSession, refreshLinuxEntries } from "./linuxDesktop";
import { ensureMediaAccess, explainScreenBlocked, screenAccessGranted } from "./macPermissions";
import { getSavedShareSource, saveShareSource } from "./shareSource.js";
import {
  getSystemAudioSettings,
  normalizeAppKeys,
  ownAppKey,
  saveSystemAudioSettings,
} from "./audioSettings";
import { getHiddenWindowSettings, saveHiddenWindowSettings } from "./videoSettings";
import {
  applySystemAudioSettings,
  isSystemAudioCapturing,
  isSystemAudioExclusionSupported,
  listAudioApps,
  listOpenApps,
  startSystemAudioCapture,
  stopSystemAudioCapture,
} from "./systemAudio";
import {
  controlNativeVideo,
  isNativeVideoAvailable,
  probeNativeVideo,
  rememberHiddenPanelOpened,
  rememberSharedSource,
  setNativeVideoIntent,
  startNativeVideo,
  stopNativeVideo,
  willUseNativeVideo,
} from "./nativeVideo";

// Where the UI comes from. Overridable so `npm run electron:dev` can point at
// a local `next dev` without a rebuild.
const APP_URL = process.env.GOLIVE_APP_URL || "https://golive.nemtudo.me";
const APP_ORIGIN = new URL(APP_URL).origin;

/**
 * Whether an address is our own site. The origin compared whole, not by how the
 * address starts: "https://golive.nemtudo.me.example.com" starts the same way.
 */
function isAppPage(url: string): boolean {
  try {
    return new URL(url).origin === APP_ORIGIN;
  } catch {
    return false;
  }
}

// Registered with the OS so the OAuth result can find its way back — see
// startOAuth below and the web app's lib/desktop.ts.
const PROTOCOL = "golive";

// Must match electron-builder.yml's `appId`. On Windows, a renderer's
// `new Notification()` (see lib/notifications.ts) silently shows nothing unless
// the process declares this same AppUserModelID — the OS keys toasts to the
// installed app's identity, and without it every notification is dropped with
// no error. Harmless on macOS/Linux.
const APP_USER_MODEL_ID = "me.nemtudo.golive";

// A login the user never finishes would otherwise leave a promise pending in
// the renderer forever. Generous, because the flow legitimately involves
// typing a password and possibly a 2FA code in another application.
const OAUTH_TIMEOUT_MS = 5 * 60_000;

// System audio on macOS. Chromium can capture it through ScreenCaptureKit on
// macOS 13 (Darwin 22) and later, but only behind feature flags — Electron's
// own docs still call "loopback" Windows-only. The flags must be set before
// the app is ready. What this captures is everything the Mac plays except
// Go Live itself (see loopbackDevice); there is no per-app choice here.
//
// Reached only through our own picker: see useSystemPicker at the end of
// installDisplayMediaHandler for why the OS's picker is not used.
const MAC_LOOPBACK_SUPPORTED =
  process.platform === "darwin" && Number(os.release().split(".")[0]) >= 22;
if (MAC_LOOPBACK_SUPPORTED) {
  app.commandLine.appendSwitch("enable-features", "MacSckSystemAudioLoopbackOverride");
}

// Windows 11. Chromium's own way of leaving itself out of the sound is the same
// process loopback our helper uses, which older Windows may not have.
const WINDOWS_11 = process.platform === "win32" && Number(os.release().split(".")[2]) >= 22000;

/**
 * Which of Chromium's "sound of the computer" devices a share gets when our own
 * capture (systemAudio.ts) is not the one feeding it.
 *
 * "loopback" is everything, the room's own voices included, and everybody in
 * the call hears themselves back. "loopbackWithoutChrome" is the same without
 * what this app plays. Electron only documents the first and hands any other
 * name to Chromium untouched, and Chromium 140 honours it on macOS 13+
 * (ScreenCaptureKit's excludesCurrentProcessAudio) and on Windows.
 *
 * On Windows this is only reached when the helper is not there, which in
 * practice is an antivirus that removed it. Linux has no such device.
 */
function loopbackDevice(): "loopback" {
  const withoutUs = MAC_LOOPBACK_SUPPORTED || WINDOWS_11;
  // The cast is Electron's type being narrower than what it accepts.
  return (withoutUs ? "loopbackWithoutChrome" : "loopback") as "loopback";
}

/** Whether a share on this machine can carry system audio at all. */
function systemAudioSupported(): boolean {
  return process.platform === "win32" || process.platform === "linux" || MAC_LOOPBACK_SUPPORTED;
}

// ---------------------------------------------------------------------------
// Capture protection
//
// Protected rooms and view-once files ask for the window to be kept out of
// screenshots and screen recorders (see the site's lib/captureProtection.ts).
// setContentProtection is the OS's own switch for that, the one streaming and
// banking apps use:
//
//   Windows  SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE) — the window is
//            left out of Print Screen, the Snipping Tool, OBS (window *and*
//            display capture), Discord, Teams, the Game Bar. Windows before
//            10 2004 get WDA_MONITOR, which paints it black instead. "full".
//   macOS    NSWindowSharingNone. Honoured by the older capture APIs, but
//            ScreenCaptureKit (macOS 15's screenshots, and most recorders
//            since) no longer respects it. "partial": the site says so.
//   Linux    Nothing. No bridge at all, and the site keeps protected content
//            closed there.
//
// None of it stops a phone pointed at the screen, a capture card, or somebody
// patching the app — the site's watermark is the answer to the first.

function captureProtectionLevel(): "full" | "partial" | null {
  if (process.platform === "win32") return "full";
  if (process.platform === "darwin") return "partial";
  return null;
}

let captureProtected = false;

function setCaptureProtection(on: boolean): boolean {
  if (!captureProtectionLevel() || !mainWindow || mainWindow.isDestroyed()) return false;
  mainWindow.setContentProtection(on);
  captureProtected = on;
  // DevTools would be a way around all of it — the media element's source is
  // one click away in there — so they stay shut while anything is protected.
  if (on && mainWindow.webContents.isDevToolsOpened()) mainWindow.webContents.closeDevTools();
  return true;
}

let mainWindow: BrowserWindow | null = null;

// Whether the main window is hidden behind another application — watched only
// while the page asks (experiment "desktop-cover-hide", see windowCover.ts).
const coverWatch = createCoverWatch((covered) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.windowCovered, covered);
});
// The tray icon, and the flag that tells a real quit apart from the window
// being closed. Without the flag, "sair" from the tray menu would be caught by
// the same close handler that hides the window and the app could never be
// quit at all.
let tray: Tray | null = null;
let quitting = false;

// ---------------------------------------------------------------------------
// OAuth
// ---------------------------------------------------------------------------

// Logins currently waiting on the browser, keyed by the nonce the renderer
// generated. The nonce is the whole security story here: any application on
// the machine can register a custom protocol handler and fire a
// `golive://oauth#token=...` at us, so an unsolicited fragment must not be
// accepted. Only a nonce we are actively waiting on resolves anything.
const pendingLogins = new Map<
  string,
  { resolve: (fragment: string | null) => void; timer: NodeJS.Timeout }
>();

function settleLogin(nonce: string, fragment: string | null) {
  const pending = pendingLogins.get(nonce);
  if (!pending) return;
  pendingLogins.delete(nonce);
  clearTimeout(pending.timer);
  pending.resolve(fragment);
}

function startOAuth(startUrl: string, nonce: string): Promise<string | null> {
  // The URL is built by the renderer, but the renderer is remote content —
  // so it is checked here rather than trusted. Without this, an XSS on the
  // site could use the desktop app as a launcher for arbitrary URLs.
  let parsed: URL;
  try {
    parsed = new URL(startUrl);
  } catch {
    return Promise.resolve(null);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    settleLogin(nonce, null);
    const timer = setTimeout(() => settleLogin(nonce, null), OAUTH_TIMEOUT_MS);
    pendingLogins.set(nonce, { resolve, timer });
    void shell.openExternal(startUrl).catch(() => settleLogin(nonce, null));
  });
}

// Points the window at a room and brings the app forward.
function openRoom(handle: string) {
  const url = `${APP_URL}/watch/${encodeURIComponent(handle)}`;
  // Handed to createWindow as the *initial* URL rather than loaded after the
  // fact: a cold start from a protocol link (Windows/Linux deliver those in
  // argv, before any window exists) would otherwise load the home page and
  // then immediately navigate away from it.
  if (!mainWindow) {
    createWindow(url);
    return;
  }
  void mainWindow.loadURL(url);
  focusMainWindow();
}

function focusMainWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  // Hidden is now a state this window is routinely in — closing it puts it
  // there (see the "close" handler) — and focusing a hidden window brings
  // nothing to the screen. Every path that means "put the app in front of the
  // person" comes through here, so this is where that is fixed once.
  if (!mainWindow.isVisible()) mainWindow.show();
  // On macOS focusing a window does not bring its application forward, so a
  // click on a notification or on "Atender" raised the window behind whatever
  // was in front.
  if (process.platform === "darwin") app.focus({ steal: true });
  mainWindow.focus();
}

// Everything the OS hands us on the `golive://` scheme. Two routes today:
// `oauth`, whose fragment is exactly what the site's callback page received
// (forwarded verbatim, so the renderer parses it with the same parser the
// browser path uses), and `watch`, a room link handed over from a browser.
function handleDeepLink(rawUrl: string) {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return;
  }
  if (parsed.protocol !== `${PROTOCOL}:`) return;

  // `new URL("golive://oauth#x")` puts "oauth" in `host`, not `pathname` —
  // custom schemes are parsed as authority-based here. Accepting either
  // keeps this working regardless of how the OS hands the string over.
  const route = parsed.host || parsed.pathname.replace(/^\/+/, "");

  // A room link handed over from the browser: golive://watch/<handle>.
  // This is what makes "open in the app" possible at all — a website cannot
  // detect whether an app is installed (browsers deliberately prevent it),
  // so the site offers the handoff and the OS decides whether anything
  // answers it.
  if (route === "watch") {
    const handle = decodeURIComponent(parsed.pathname.replace(/^\/+/, "")).trim();
    // Validated rather than trusted. Anything can invoke a protocol URL, so
    // without this a crafted link could push the window to an arbitrary path
    // on our origin — mirrors the site's own HANDLE_RE.
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(handle)) return;
    openRoom(handle);
    return;
  }

  if (route !== "oauth") return;

  const fragment = parsed.hash;
  const next = new URLSearchParams(fragment.replace(/^#/, "")).get("next") ?? "";
  const nonce = desktopOAuthNonce(next);
  if (!nonce) return;
  settleLogin(nonce, fragment);

  // The user's attention is in the browser at this point; bring them back.
  focusMainWindow();
}

// ---------------------------------------------------------------------------
// Screen picker
// ---------------------------------------------------------------------------

/** A confirmed choice, with the audio settings already resolved to a value. */
interface ResolvedChoice {
  id: string | null;
  audio: { enabled: boolean; mutedApps: string[] } | null;
  /** The windows to keep out of the picture, or null when nothing said. */
  hidden: { hiddenApps: string[]; panelOpened: boolean } | null;
}

interface PickResult {
  /** The surface to capture, or null when the picker was dismissed. */
  source: DesktopCapturerSource | null;
  /** The audio settings as confirmed, or null on a dismissal. */
  audio: ResolvedChoice["audio"];
  /** The hidden-window settings as confirmed, or null on a dismissal. */
  hidden: ResolvedChoice["hidden"];
}

// Shown only when the OS has no picker of its own (see useSystemPicker
// below). Its own window rather than something rendered by the site, because
// the site must never be handed the source list — or the list of applications
// making sound, which the audio settings need: between them they name every
// open window and every program running on the machine, which is a meaningful
// amount of information about the user, and remote content has no business
// seeing it before a choice is made.
/**
 * One-shot: the next getDisplayMedia should reuse the last source instead of
 * opening the picker.
 *
 * A flag rather than an argument because the renderer cannot pass anything to
 * this handler — it calls the standard getDisplayMedia, and the shell only
 * hears about it through setDisplayMediaRequestHandler. Armed over IPC just
 * before that call, and cleared by the first request that reads it, so a
 * shortcut cannot silently arm every future share.
 */
let reuseSavedSourceOnce = false;

// A window of an elevated program cannot be captured; see elevatedWindow.ts.
const elevatedWindowShare = createElevatedWindowShare();

/**
 * What the window of the latest share is about — "gameplay" for a game,
 * "musica" for Spotify, null for a whole screen or a title that says nothing
 * (lib/shareInterest.ts). The page asks for it (IPC.shareInterest) to feed its
 * own interest profile for the personalised affiliate products, and gets the
 * category alone: the title stays in this process, like the saved source.
 */
let lastShareInterest: ShareInterest | null = null;

function noteSharedSource(source: DesktopCapturerSource) {
  rememberSharedSource(source);
  lastShareInterest = source.id.startsWith("window:") ? classifyShareTitle(source.name) : null;
}

/**
 * The saved source, matched against what is actually open now — or null.
 *
 * Two passes, in this order, and the order is the whole of it. An exact id is
 * the same surface with certainty. A name match is a guess that is right
 * almost always for a window whose id went stale across a restart, and can be
 * wrong — two windows of the same application often share a title. So it is
 * only ever reached when the certain answer is not available.
 *
 * A screen that has been unplugged and a window that has been closed both
 * return null here, which puts the picker back. That is the right failure:
 * silently sharing a *different* monitor because it happened to inherit the
 * id would be worse than asking.
 */
function matchSavedSourceIn(sources: DesktopCapturerSource[]): DesktopCapturerSource | null {
  const saved = getSavedShareSource();
  if (!saved) return null;
  const byId = sources.find((source) => source.id === saved.id);
  if (byId) return byId;
  if (!saved.name) return null;
  return (
    sources.find(
      (source) =>
        source.name === saved.name && source.id.startsWith(`${saved.kind}:`)
    ) ?? null
  );
}

async function resolveSavedShareSource(): Promise<DesktopCapturerSource | null> {
  if (!getSavedShareSource()) return null;
  // On Wayland there is no list to look in: asking for one opens the system's
  // own dialog, and this path asks twice (once to arm, once to share).
  if (isWaylandSession()) return null;
  // The picker is where a missing permission gets explained.
  if (!screenAccessGranted()) return null;
  const sources = await desktopCapturer.getSources({
    types: ["screen", "window"],
    // No thumbnails and no icons: nothing is being drawn, and asking for a
    // bitmap of every open window is the expensive part of this call — the
    // point of skipping the picker is that this path is instant.
    thumbnailSize: { width: 0, height: 0 },
  });
  return matchSavedSourceIn(sources);
}

let openPicker: BrowserWindow | null = null;

async function pickSource(parent: BrowserWindow | null): Promise<PickResult> {
  // One at a time. A second request used to open a second window over the first
  // and die registering the same handlers, leaving that window on the screen
  // with nothing behind it.
  if (openPicker && !openPicker.isDestroyed()) {
    openPicker.focus();
    return { source: null, audio: null, hidden: null };
  }
  const picker = new BrowserWindow({
    parent: parent ?? undefined,
    modal: Boolean(parent),
    width: 820,
    height: 600,
    show: false,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: "Escolha o que compartilhar",
    backgroundColor: "#101014",
    webPreferences: {
      preload: path.join(__dirname, "picker-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  openPicker = picker;
  picker.setMenuBarVisibility(false);
  // The window opens before the sources are read, so the click answers at once
  // and picker.html draws placeholders in the meantime. Kept out of capture
  // until then, or every screen thumbnail would be a picture of the picker.
  picker.setContentProtection(true);
  const pickerSourceId = picker.getMediaSourceId();
  // The other way round where that does not work. Linux cannot keep a window
  // out of a capture, and on Wayland reading the list is the system's own
  // dialog, which ours would sit on top of. And on a Mac that is keeping the
  // screen from us there may be nothing to show at all.
  const screenBlocked = !screenAccessGranted();
  const readFirst = process.platform === "linux" || screenBlocked;

  return new Promise((resolve) => {
    let sources: DesktopCapturerSource[] = [];
    const ready = new Promise<void>((resolveReady) => picker.once("ready-to-show", () => resolveReady()));
    const shown = ready.then(() => {
      if (!readFirst && !picker.isDestroyed()) picker.show();
    });
    const data = (readFirst ? Promise.resolve() : shown).then(async (): Promise<PickerData> => {
      const captured = await desktopCapturer.getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 320, height: 200 },
        fetchWindowIcons: true,
      });
      if (!picker.isDestroyed()) picker.setContentProtection(false);
      sources = captured.filter((source) => source.id !== pickerSourceId);
      // Without the permission a Mac either fails the read (see the catch
      // below) or answers with names and no pictures.
      if (screenBlocked && sources.every((source) => source.thumbnail.isEmpty())) sources = [];
      if (sources.length === 0) finish(null);
      // Whether covering a window is on the table at all. Both halves matter and
      // neither is guessable from the other: the machine has to be able to run
      // the helper, and the page has to actually be going to use it.
      const canHide = willUseNativeVideo() && (await probeNativeVideo()).supported;

      const payload: PickerSource[] = sources.map((source) => ({
        id: source.id,
        name: source.name,
        thumbnail: source.thumbnail.toDataURL(),
        kind: source.id.startsWith("screen:") ? "screen" : "window",
        appIcon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null,
      }));

      return {
        // Pre-selects the last shared surface when it is still on this list —
        // see PickerData.selectedId. Matched here, where both the saved value
        // and the live list are in hand.
        // The only entry there is counts as chosen: on Wayland it is what was
        // just picked in the system's dialog.
        selectedId: matchSavedSourceIn(sources)?.id ?? (sources.length === 1 ? sources[0].id : null),
        sources: payload,
        audio: {
          // Windows, Linux, and macOS 13+ (see MAC_LOOPBACK_SUPPORTED). Elsewhere
          // there is no system audio to offer at all, so the row is not drawn
          // rather than drawn and inert.
          supported: systemAudioSupported(),
          // Leaving individual applications out needs the native helper. Without
          // it the only honest choice is all of the sound or none of it.
          perApp: isSystemAudioExclusionSupported(),
          enabled: getSystemAudioSettings().enabled,
        },
        video: {
          supported: canHide,
          hiddenCount: canHide ? getHiddenWindowSettings().hiddenApps.length : 0,
        },
      };
    });
    // A failed read has nothing to offer, and the share is waiting on an answer.
    data.catch((err) => {
      console.error("[golive] Falha ao listar o que compartilhar:", err);
      finish(null);
    });

    if (readFirst) {
      void Promise.allSettled([ready, data]).then(() => {
        if (!settled && !picker.isDestroyed()) picker.show();
      });
    }

    let settled = false;
    const finish = (choice: ResolvedChoice | null) => {
      if (settled) return;
      settled = true;
      if (openPicker === picker) openPicker = null;
      // Nothing to pick from, on a Mac that says we may not look: that is the
      // permission missing, not somebody changing their mind.
      if (screenBlocked && sources.length === 0) {
        void explainScreenBlocked(parent, () => {
          app.relaunch();
          app.quit();
        });
      }
      ipcMain.removeHandler(IPC.pickerList);
      ipcMain.removeHandler(IPC.pickerAudioApps);
      ipcMain.removeHandler(IPC.pickerHiddenApps);
      ipcMain.removeAllListeners(IPC.pickerChoose);
      if (!picker.isDestroyed()) picker.close();
      const id = choice?.id ?? null;
      resolve({
        source: sources.find((s) => s.id === id) ?? null,
        audio: choice?.audio ?? null,
        hidden: choice?.hidden ?? null,
      });
    };

    ipcMain.handle(IPC.pickerList, () => data);
    ipcMain.handle(IPC.pickerAudioApps, () => audioAppRows());
    ipcMain.handle(IPC.pickerHiddenApps, () => hiddenAppRows());
    ipcMain.on(IPC.pickerChoose, (_event, choice: unknown) => {
      finish(readPickerChoice(choice));
    });
    // Closing the window with the OS chrome is a cancellation like any other.
    picker.on("closed", () => finish(null));

    void picker.loadFile(path.join(__dirname, "..", "picker.html"));
  });
}

// The rows of the picker's "do not share sound from these apps" panel: the
// applications that are open right now, and nothing else. A program that is
// closed is not something anyone is deciding about, and listing one — because
// it was muted at some point in the past — turns a list of things on screen
// into a list of settings, which is not what this control is.
//
// Two sources, because "open" has two honest readings and the union of them
// is what a person means: the windows on the desktop, and anything holding an
// audio stream. The second catches what the first misses — a music player
// minimised to the tray still has sound to mute.
async function audioAppRows(): Promise<PickerAudioApp[]> {
  const muted = new Set(getSystemAudioSettings().mutedApps);
  // GoLive is listed first and always. Its row is the explanation for the
  // whole panel — the share does not carry the room's own voices back into
  // it — so a list that silently omitted it would read as if it might.
  const rows = new Map<string, PickerAudioApp>();
  rows.set(ownAppKey(), {
    key: ownAppKey(),
    // Spelled out rather than app.getName(), which answers "sharescreen"
    // from a checkout — productName only reaches package.json in a packaged
    // build, and a row nobody recognises would defeat the point of listing
    // ourselves at all.
    name: "Go Live",
    // The mark itself and not the executable's icon, which Windows answers
    // with its generic program icon.
    icon: overlayLogo(),
    muted: true,
    locked: true,
  });

  const [open, audible] = await Promise.all([listOpenApps(), listAudioApps()]);
  for (const entry of [...open, ...audible]) {
    if (rows.has(entry.key) || entry.self) continue;
    rows.set(entry.key, {
      key: entry.key,
      name: entry.name,
      icon: await fileIcon(entry.path),
      muted: muted.has(entry.key),
      locked: false,
    });
  }

  // GoLive first because it explains the panel; the rest alphabetically,
  // which is the only order a person can predict — the enumeration's own is
  // window z-order, and a list that reshuffled itself between openings would
  // be one nobody could find anything in twice.
  return [...rows.values()].sort((a, b) => {
    if (a.locked !== b.locked) return a.locked ? -1 : 1;
    return a.name.localeCompare(b.name, "pt-BR");
  });
}

// The rows of the picker's "não mostrar estas janelas" panel: the
// applications that have a window open right now.
//
// Only --list-windows here, where the audio panel also takes in whatever is
// holding an audio stream. The question is different: this hides *windows*,
// so a music player minimised to the tray has nothing for it to act on, and
// listing one would offer a switch that does nothing.
//
// GoLive is an ordinary row. Unlike its audio one — where muting itself is
// structural and cannot be turned off — hiding the GoLive window from your
// own share is a perfectly reasonable thing to want, and it is the room's
// faces and chat, which is exactly the kind of thing this feature is for.
async function hiddenAppRows(): Promise<PickerHiddenApp[]> {
  const hidden = new Set(getHiddenWindowSettings().hiddenApps);
  const rows = new Map<string, PickerHiddenApp>();
  for (const entry of await listOpenApps()) {
    if (rows.has(entry.key)) continue;
    rows.set(entry.key, {
      key: entry.key,
      name: entry.self ? "Go Live" : entry.name,
      icon: entry.self ? overlayLogo() : await fileIcon(entry.path),
      hidden: hidden.has(entry.key),
    });
  }
  // Alphabetical, which is the only order somebody can predict: the
  // enumeration's own is window z-order, and a list that reshuffles itself
  // between openings is one nobody can find anything in twice.
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

async function fileIcon(exePath: string): Promise<string | null> {
  try {
    const icon = await app.getFileIcon(exePath, { size: "small" });
    return icon.isEmpty() ? null : icon.toDataURL();
  } catch {
    // A path that no longer exists, or one this process cannot read. The row
    // is still worth showing without its icon.
    return null;
  }
}

// The picker window is a local file of ours, so this is not a trust boundary
// in the way the website's bridge is — but the shape is checked all the same,
// because what comes back is written straight to disk and used to pick which
// processes get recorded.
function readPickerChoice(value: unknown): ResolvedChoice | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : null;
  const hidden = readHiddenChoice(record.hidden as PickerChoice["hidden"]);
  const audio = record.audio as PickerChoice["audio"] | undefined;
  if (!audio || typeof audio !== "object") return { id, audio: null, hidden };
  return {
    id,
    audio: { enabled: audio.enabled !== false, mutedApps: mergeMutedApps(audio) },
    hidden,
  };
}

// The same shape as mergeMutedApps, and for the same reason: the panel edits
// the applications it could show, which is only the ones open, and everything
// else the person had hidden is carried over untouched. An absent `apps`
// means the panel was never opened, which changes nothing.
function readHiddenChoice(hidden: PickerChoice["hidden"]): ResolvedChoice["hidden"] {
  if (!hidden || typeof hidden !== "object") return null;
  const saved = getHiddenWindowSettings().hiddenApps;
  if (!Array.isArray(hidden.apps)) return { hiddenApps: saved, panelOpened: hidden.opened === true };
  const listed = new Set(normalizeAppKeys(hidden.listed ?? []));
  const kept = saved.filter((key) => !listed.has(key));
  return {
    hiddenApps: [...new Set([...kept, ...normalizeAppKeys(hidden.apps)])],
    panelOpened: hidden.opened === true,
  };
}

// The panel edits the applications it could show, and only those. Everything
// else the user had muted is carried over untouched — see PickerChoice's
// `listed`. An absent `muted` means the panel was never opened at all, which
// changes nothing.
//
// Resolved here so that everything downstream deals in a value rather than in
// "the user did not say", which is a distinction only this one boundary has.
function mergeMutedApps(audio: NonNullable<PickerChoice["audio"]>): string[] {
  const saved = getSystemAudioSettings().mutedApps;
  if (!Array.isArray(audio.muted)) return saved;
  const listed = new Set(normalizeAppKeys(audio.listed ?? []));
  const kept = saved.filter((key) => !listed.has(key));
  return [...new Set([...kept, ...normalizeAppKeys(audio.muted)])];
}

// What the page may ask the GPU capture for, checked here because it arrives
// from remote content and ends up on a command line.
function parseNativeVideoOptions(raw: unknown): NativeVideoStartOptions | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const number = (key: string, min: number, max: number) => {
    const n = value[key];
    return typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
  };
  const maxWidth = number("maxWidth", 160, 4096);
  const maxHeight = number("maxHeight", 90, 2304);
  const fps = number("fps", 1, 240);
  const bitrateKbps = number("bitrateKbps", 100, 100000);
  if (maxWidth === null || maxHeight === null || fps === null || bitrateKbps === null) return null;
  return {
    maxWidth,
    maxHeight,
    fps,
    bitrateKbps,
    cursor: value.cursor !== false,
    captureMethod: value.captureMethod === "wgc" ? "wgc" : "duplication",
    framePort: value.framePort === true,
  };
}

function installShareSourceHandlers() {
  // invoke/handle rather than send: the renderer waits for the answer before
  // calling getDisplayMedia, both so the arming cannot land *after* the
  // request it was meant for, and so it can tell whether a picker is about to
  // appear.
  ipcMain.handle(IPC.shareUseSaved, async () => {
    const source = await resolveSavedShareSource();
    // Only armed when there is genuinely something to reuse. Arming
    // optimistically would leave the flag set for whatever share came next
    // if this one never happened.
    reuseSavedSourceOnce = source !== null;
    return reuseSavedSourceOnce;
  });
  ipcMain.handle(IPC.shareInterest, () => lastShareInterest);
  ipcMain.on(IPC.elevatedWindowShareSet, (_event, on: unknown) => {
    elevatedWindowShare.setOfferWanted(on === true);
  });
  ipcMain.handle(IPC.windowShareReport, () => elevatedWindowShare.takeReport());
}

function installDisplayMediaHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      // Every path out of this handler goes through `answer`, for two
      // reasons that both showed up as bugs.
      //
      // It must happen exactly once: getDisplayMedia is waiting on it, and
      // answering twice is as wrong as not answering at all.
      //
      // And it must not throw. Electron 38 raises "Video was requested, but
      // no video stream was provided" straight out of the callback when the
      // request asked for video and the answer carries none — which is
      // precisely how a *denial* is spelled here, so closing the picker threw
      // every time. Inside the async function below that became an
      // UnhandledPromiseRejectionWarning in the console: noise rather than
      // breakage (the denial itself lands, and the renderer gets its
      // NotAllowedError), but noise that hid anything genuinely wrong.
      let answered = false;
      const answer = (streams: Electron.Streams) => {
        if (answered) return;
        answered = true;
        try {
          callback(streams);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // The denial complaint above, and only that. Anything else is a
          // real fault and gets said out loud rather than swallowed with it.
          if (message.includes("no video stream was provided")) return;
          console.error("[golive] Falha ao responder ao pedido de captura:", message);
          // Electron validates the answer *before* handing it to Chromium, so
          // a throw here means getDisplayMedia was never answered at all — and
          // it waits forever, the share neither starting nor failing. That is
          // how an unusable audio value broke every share with system audio
          // switched off (see withAudio). The video on its own is always a
          // valid answer, so it is the one retry worth making.
          if (streams.video) {
            try {
              callback({ video: streams.video });
            } catch (retryErr) {
              console.error("[golive] Falha ao responder só com vídeo:", retryErr);
            }
          }
        }
      };

      // The answer for a chosen source: video, plus system audio only where
      // it actually exists and is wanted — see the conditions below.
      //
      // The `audio` key is left out entirely when there is no audio, never
      // set to undefined. Electron checks for the key's *presence* when audio
      // was requested, and a present-but-undefined value then fails its type
      // check ("Unknown audio type") and throws instead of answering. The
      // site always requests audio (the picker is where it gets switched
      // off), so with "Compartilhar som da tela" unticked every share in the
      // app hung without ever starting.
      const withAudio = (video: Electron.DesktopCapturerSource): Electron.Streams => {
        // Asking for sound a machine cannot capture fails the *whole* request
        // rather than just the audio (see systemAudioSupported). Returning
        // video alone instead degrades exactly the way Firefox does, which the
        // web app already handles.
        //
        // isSystemAudioCapturing() is the other half of that: the site starts
        // our own capture (systemAudio.ts) before calling getDisplayMedia, and
        // when it did, attaching Electron's loopback track here as well would
        // put the room's own audio back into the share — the exact echo the
        // helper exists to remove. So a running capture means video only, and
        // the audio arrives as PCM instead.
        //
        // The settings check is the picker's checkbox, and it matters in one
        // specific case: system audio was switched *off* when the share
        // started, so the renderer asked getDisplayMedia for audio the
        // ordinary way, and it is only off that nothing here would decline to
        // give it some.
        //
        // The mirror image — switched on during this picker, with no capture
        // running because it was off when the renderer asked — does get
        // Chromium's own track (see loopbackDevice). That is the same audio
        // every machine without the helper gets, it is unmistakably what the
        // user just asked for, and the next share picks up the helper
        // properly.
        const loopback =
          request.audioRequested &&
          systemAudioSupported() &&
          !isSystemAudioCapturing() &&
          getSystemAudioSettings().enabled;
        return loopback ? { video, audio: loopbackDevice() } : { video };
      };

      void (async () => {
        // Armed by the renderer immediately before this call, for the global
        // shortcut (see IPC.shareUseSaved). Read and cleared here whatever
        // the outcome: if the saved surface is gone, this falls through to
        // the picker rather than staying armed for a later share nobody
        // asked to be silent.
        const reuseSaved = reuseSavedSourceOnce;
        reuseSavedSourceOnce = false;
        if (reuseSaved) {
          const savedSource = await resolveSavedShareSource();
          if (savedSource) {
            // A saved window of an elevated program gets the same question as
            // a picked one; saying no calls this share off.
            const shared = await elevatedWindowShare.resolve(savedSource, mainWindow);
            if (!shared) {
              answer({});
              return;
            }
            // Nothing about reusing a source changes what the audio may be.
            noteSharedSource(shared);
            answer(withAudio(shared));
            return;
          }
        }
        const { source, audio, hidden } = await pickSource(mainWindow);
        // Saved only on a confirmed share. Dismissing the picker calls the
        // whole thing off, and a setting the user changed on their way to
        // cancelling was never applied to anything.
        //
        // applySystemAudioSettings is what makes a change take effect on
        // *this* share rather than the next one: the renderer starts the
        // capture before calling getDisplayMedia — that is how the shell
        // knows to withhold its own loopback track — so by the time these
        // controls are touched the helpers are already running. See
        // systemAudio.ts.
        if (source && audio) {
          applySystemAudioSettings(saveSystemAudioSettings(audio));
        }
        // No "apply to this share" counterpart: the cover is drawn by the
        // capture helper, which the page starts *after* this answer, so
        // saving here is already in time for the share being set up.
        if (source && hidden) {
          saveHiddenWindowSettings({ hiddenApps: hidden.hiddenApps });
          rememberHiddenPanelOpened(hidden.panelOpened);
        }
        // Remembered on a confirmed share only, for the same reason the audio
        // settings are: a source highlighted on the way to pressing cancel
        // was never shared, and offering it back as "the last one" would be
        // remembering a decision nobody made.
        if (source) {
          saveShareSource({
            id: source.id,
            name: source.name,
            kind: source.id.startsWith("window:") ? "window" : "screen",
          });
        }
        if (!source) {
          // An empty result surfaces in the renderer as the same
          // NotAllowedError a browser raises when the picker is dismissed,
          // which the web app already treats as a silent cancel rather than
          // an error worth showing.
          answer({});
          return;
        }
        // A window of a program running as administrator cannot be captured;
        // in full screen its monitor can, after asking (elevatedWindow.ts).
        // The window stays what is saved above: it is what was chosen, and the
        // question comes back next time rather than the monitor silently.
        const shared = await elevatedWindowShare.resolve(source, mainWindow);
        if (!shared) {
          answer({});
          return;
        }
        // The surface a GPU capture would be started on, if the page asks for
        // one next (see nativeVideo.ts).
        noteSharedSource(shared);
        answer(withAudio(shared));
      })().catch((err) => {
        // Anything that went wrong on the way to an answer — the source list
        // failing, the picker window dying, the saved-source lookup throwing.
        // Before this, such a throw left getDisplayMedia waiting forever and
        // the site stuck on a share that never starts or fails. Denying is
        // the honest outcome: the renderer treats it as a cancelled picker,
        // which is what the person will have seen.
        console.error("[golive] Pedido de captura falhou:", err);
        answer({});
      });
    },
    // Our own picker everywhere, the macOS one included. The OS's picker
    // (macOS 15+, the only place Electron offers one) looked like the better
    // fit, but when it is used "the media request handler will not be
    // invoked" (Electron's docs) — and this handler is the only place a share
    // is given its system audio (`audio: "loopback"` in withAudio above). So
    // on every Mac recent enough to have that picker, the loopback switched on
    // by MAC_LOOPBACK_SUPPORTED was never reached: no "Compartilhar som da
    // tela" row, and shares with video only (tickets 4.3, 1164, 1410 — the
    // first one's screenshot is the system picker over the app). Our picker
    // already draws the audio row on macOS 13+.
    //
    // What that gives up: the system's own picker UI. Listing sources here
    // goes through desktopCapturer, which needs the Screen Recording
    // permission the same way the capture itself always did.
    { useSystemPicker: false }
  );
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

// Windows and macOS take the window icon from the signed executable/bundle,
// which electron-builder fills in from electron/build/icon.png. Linux does
// not: there the icon has to be handed to the window explicitly or it shows
// the default Electron one in the taskbar. Resolved relative to dist/ so it
// works both from source and from inside app.asar.
const WINDOW_ICON = path.join(__dirname, "..", "build", "icon.png");

// Recovery for a bundle chunk that came back as something other than
// JavaScript — the failure that made the app unusable while the browser was
// fine:
//
//   GET /_next/static/chunks/<hash>.js  ->  408, Content-Type: text/html
//
// A chunk is `immutable, max-age=31536000`, so whatever answer this session
// gets for one is the answer it keeps. Cache a 408 error page under that URL
// once and the app is broken *permanently*: every launch replays it from disk,
// React never hydrates, and there is genuinely nothing the user can do from
// inside a window whose JavaScript never ran. A browser has Ctrl+F5; this has
// nothing, which is exactly why it needed handling here rather than in the
// site's own recovery script (see lib/chunkRecovery.ts, which covers the
// browser and cannot help once the renderer is dead).
//
// Watching responses in the main process is what makes this work at all: it
// does not depend on any code in the page, which is the code that is missing.
const CHUNK_PATH = "/_next/static/";
// Two, for the same reason the web side caps its own attempts: a chunk that is
// genuinely gone from the origin must not turn into an endless clear-and-reload
// loop. Past this the window is left as it is.
const MAX_CHUNK_RECOVERIES = 2;
let chunkRecoveries = 0;
let chunkRecoveryPending = false;

// Electron hands headers back as a map whose casing is not guaranteed, so the
// name has to be matched rather than indexed, and each value can be a list.
function headerValue(
  headers: Record<string, string[] | string> | undefined,
  name: string
): string | null {
  if (!headers) return null;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    const value = headers[key];
    return Array.isArray(value) ? value.join(",") : String(value);
  }
  return null;
}

function recoverFromBadChunk(url: string, why: string) {
  if (chunkRecoveryPending || chunkRecoveries >= MAX_CHUNK_RECOVERIES) return;
  chunkRecoveryPending = true;
  chunkRecoveries += 1;
  console.warn(`[golive] Chunk inutilizável (${why}): ${url}`);
  // Clearing the cache is the whole point — reloading alone would just replay
  // the poisoned entry, which is why the app could never recover on its own no
  // matter how many times it was restarted.
  void session.defaultSession
    .clearCache()
    .then(() => {
      // Jittered for the same reason the web side is: this failure arrives when
      // the origin is struggling, and every app instance reloading on the same
      // tick is a synchronised retry against it.
      setTimeout(() => {
        chunkRecoveryPending = false;
        // reloadIgnoringCache rather than reload: belt and braces against
        // anything the clear above did not reach.
        mainWindow?.webContents.reloadIgnoringCache();
      }, 500 + Math.random() * 2500);
    })
    .catch(() => {
      chunkRecoveryPending = false;
    });
}

// Whether this response is one whose failure actually breaks the app.
//
// `/_next/static/` is not only chunks: Next serves fonts from
// /_next/static/media, and this build puts the favicon and the map's marker
// PNGs there too. Those come back as font/woff2, image/x-icon and image/png —
// none of which is JavaScript, all of which are perfectly healthy, and every
// one of which the content-type test below used to read as "unusable". So a
// completely fine app cleared its cache and reloaded on launch, twice, until
// MAX_CHUNK_RECOVERIES stopped it: three page loads, three signaling
// connections, three disconnections, every single time. Only in the desktop
// app, because only the desktop app runs this.
//
// The extension, not the content-type, is what says whether we are entitled
// to an opinion — a .woff2 answering with font/woff2 is not evidence of
// anything, and the comment below about acting only on positive evidence was
// only ever true for the assets this now selects.
function isRecoverableAsset(url: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return false;
  }
  if (!pathname.includes(CHUNK_PATH)) return false;
  // A stylesheet is in scope alongside a script: it is equally cacheable,
  // equally immutable, and an app painted with no CSS is as unusable as one
  // that never hydrated. A font that fails to load is neither.
  return pathname.endsWith(".js") || pathname.endsWith(".css");
}

// Errors that say nothing about the file. ERR_ABORTED is the page itself giving
// up on a request it no longer needs, which every reload and navigation does to
// whatever was still on its way: read as a broken file, it cleared the whole
// cache and reloaded a healthy app. The others are the machine being offline or
// changing networks, when emptying the cache throws away the copy that would
// have worked and downloads nothing in its place.
const HARMLESS_NET_ERRORS = new Set([
  "net::ERR_ABORTED",
  "net::ERR_INTERNET_DISCONNECTED",
  "net::ERR_NETWORK_CHANGED",
  "net::ERR_NETWORK_IO_SUSPENDED",
  "net::ERR_NAME_NOT_RESOLVED",
]);

function installChunkRecovery() {
  const filter = { urls: [`${APP_ORIGIN}/_next/static/*`] };

  session.defaultSession.webRequest.onCompleted(filter, (details) => {
    if (!isRecoverableAsset(details.url)) return;

    // Act only on positive evidence that this response is unusable, never on
    // the absence of evidence. That distinction is the whole correctness of
    // this handler: a response served from Electron's own cache frequently
    // arrives here with no responseHeaders at all, and treating "I could not
    // read a content-type" as "this is broken" would clear the cache and
    // reload on every launch of a perfectly healthy app.
    if (details.statusCode < 200 || details.statusCode >= 300) {
      recoverFromBadChunk(details.url, `status ${details.statusCode}`);
      return;
    }
    const type = headerValue(details.responseHeaders, "content-type");
    // No content-type to judge, and the status was fine — nothing to act on.
    if (!type) return;
    // The observed failure was an HTML error page under a .js URL. A 200
    // serving one would be exactly as unexecutable and exactly as cacheable as
    // the 408 was, so the status check alone would have missed it.
    if (/javascript|ecmascript|text\/css/i.test(type)) return;
    recoverFromBadChunk(details.url, `content-type ${type}`);
  });

  // A request that never produced an HTTP response at all — DNS, TLS, a reset
  // connection — does not reach onCompleted. It is the same outcome for the
  // page (no chunk, no hydration) and it can equally leave a negative entry
  // behind, so it gets the same treatment.
  session.defaultSession.webRequest.onErrorOccurred(filter, (details) => {
    if (!isRecoverableAsset(details.url) || HARMLESS_NET_ERRORS.has(details.error)) return;
    recoverFromBadChunk(details.url, details.error || "erro de rede");
  });
}

// Whether Windows (or macOS) has the screen locked or the machine asleep.
// `mainWindow.isVisible()` stays true through both — the window is still
// there, just nobody can see it — so without this a locked machine would keep
// the desktop app electable as the account's alert target (see the API's
// electAlertTarget/canAlertLocally) and a call or message would ring into a
// lock screen instead of falling through to push on the phone.
//
// Two flags and not one: a laptop that wakes up says "resume" while it is still
// asking for the password, and that used to count as somebody being there.
let screenLocked = false;
let asleep = false;

/** Minimised, closed to the tray, or the system locked/asleep — see IPC.windowBackground. */
function isMainWindowBackground(): boolean {
  if (screenLocked || asleep) return true;
  if (!mainWindow || mainWindow.isDestroyed()) return true;
  return !mainWindow.isVisible() || mainWindow.isMinimized();
}

// See IPC.windowBackground. Only out-of-sight counts, not merely unfocused:
// the app on a second monitor while somebody plays on the first is in front
// of them, and would be wrongly yellow.
function reportWindowBackground() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(IPC.windowBackground, isMainWindowBackground());
}

// "Controle remoto" (see remoteControl.ts). At module level rather than with
// the other features in the ready handler because the window's navigation
// handlers and the tray menu, both defined out here, have to reach it.
const remoteControl = createRemoteControl({
  canHideFromViewers: captureProtectionLevel() === "full",
  send: (event) => mainWindow?.webContents.send(IPC.remoteControlEvent, event),
  onActiveChange: () => {
    refreshTrayMenu();
    tray?.setToolTip(remoteControl.isActive() ? "Go Live — controle remoto ativo" : "Go Live");
  },
  logo: () => overlayLogo(),
});

function createWindow(initialUrl: string = APP_URL) {
  mainWindow = new BrowserWindow({
    width: 1660,
    height: 1054,
    minWidth: 940,
    minHeight: 600,
    show: false,
    backgroundColor: "#101014",
    title: "Go Live",
    ...(process.platform === "linux" ? { icon: WINDOW_ICON } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      // The three settings that make loading remote content survivable. The
      // renderer runs the live website, so it must have no path to Node:
      // contextIsolation keeps the preload's own scope out of the page, and
      // sandbox puts the renderer in the OS sandbox on top of that.
      // Chromium throttles a renderer whose window is hidden, minimised or
      // covered: timers clamp to about once a second and rendering stops.
      // That is right for a browser tab nobody is looking at and wrong for
      // this app, whose whole point in the background is the global shortcuts
      // (see updateGlobalShortcuts). Those fire fine — they are registered
      // with the OS — and the IPC reaches the page, but the handler that acts
      // on it was being throttled along with everything else, so muting the
      // mic from another window felt broken or arrived seconds late.
      //
      // It costs what it says: a hidden window keeps running its timers. This
      // one is holding WebRTC connections open and metering audio the whole
      // time anyway, so there was no idle to protect.
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // The only channel a sandboxed preload has for a value from here.
      // The audio flag rides along for the same reason the version does: the
      // preload has to decide whether to expose the systemAudio bridge at
      // all, and "is this Windows 11 with the helper present" is a question
      // only the main process can answer.
      additionalArguments: [
        `${VERSION_ARG}${app.getVersion()}`,
        ...(isSystemAudioExclusionSupported() ? [SYSTEM_AUDIO_ARG] : []),
        ...(isNativeVideoAvailable() ? [NATIVE_VIDEO_ARG] : []),
        ...(isRemoteControlAvailable() ? [REMOTE_CONTROL_ARG] : []),
        ...(captureProtectionLevel() ? [`${CAPTURE_PROTECTION_ARG}${captureProtectionLevel()}`] : []),
      ],
      // No gesture needed for sound, like the Android app (Capacitor turns off
      // mediaPlaybackRequiresUserGesture). A room opened straight from a link
      // or a reload has had no click yet, and the screen/camera tiles someone
      // left unmuted (see WatchRoom's transmissionMuted) should be heard
      // without one. Shared video sources play on their own too, as a result.
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  // Not shown when the machine started us at login: the point of starting
  // with the system is to be *reachable*, not to put a window in front of
  // somebody who just turned their computer on.
  mainWindow.once("ready-to-show", () => {
    void launchedHiddenAsync().then((hidden) => {
      if (!hidden) mainWindow?.show();
    });
  });

  // Closing the window is not quitting, unless the person said so.
  //
  // This is the load-bearing half of "a call rings with the app closed" on the
  // desktop (see electron/background.ts for why there is no push alternative):
  // the window goes away, the renderer keeps running with its socket open, and
  // the ring arrives over the connection that never went anywhere. The renderer
  // is deliberately *not* throttled while hidden (see backgroundThrottling in
  // webPreferences), which is what keeps that connection and its handlers live
  // rather than clamped to a timer once a second.
  mainWindow.on("close", (event) => {
    if (quitting || !getBackgroundSettings().runInBackground) return;
    event.preventDefault();
    // A full-screen window on macOS is a space of its own. Hiding it without
    // leaving full screen leaves that space behind, empty and black.
    if (process.platform === "darwin" && mainWindow?.isFullScreen()) {
      mainWindow.once("leave-full-screen", () => mainWindow?.hide());
      mainWindow.setFullScreen(false);
      return;
    }
    mainWindow?.hide();
  });

  coverWatch.setWindow(mainWindow);
  mainWindow.on("closed", () => {
    coverWatch.setWindow(null);
    mainWindow = null;
    taskbarFlashing = false;
    // Both belong to the page that just went away, and a hidden one of them
    // would count as a window still open.
    closeToastWindow();
    closeCallWindow();
    // Only reached with "Manter em segundo plano ao fechar" off (or quitting
    // already). The tray icon used to keep the process alive here, so the app
    // stayed running with no window, no connection and nothing it could do. On
    // macOS an app with no window is ordinary, and the Dock brings it back.
    if (!quitting && process.platform !== "darwin") app.quit();
  });

  // See refreshTaskbarFlash: the window in front means what is unread so far
  // has been seen, and leaving it again flashes only for something newer.
  mainWindow.on("focus", () => {
    seenUnreadAt = newestUnreadAt;
    taskbarFlashing = false;
    mainWindow?.flashFrame(false);
  });
  mainWindow.on("blur", refreshTaskbarFlash);
  mainWindow.on("show", refreshTaskbarFlash);
  mainWindow.on("hide", refreshTaskbarFlash);
  mainWindow.on("minimize", refreshTaskbarFlash);

  mainWindow.on("show", reportWindowBackground);
  mainWindow.on("hide", reportWindowBackground);
  mainWindow.on("minimize", reportWindowBackground);
  mainWindow.on("restore", reportWindowBackground);
  // A window minimised while in full screen comes back with this event and no
  // "restore" (Electron 38, Windows): the page went on thinking nobody could see it.
  mainWindow.on("enter-full-screen", reportWindowBackground);

  // Zoom in on Ctrl+= as well as Ctrl++. The default menu's "Zoom In" is bound
  // to CmdOrCtrl+Plus, which on Windows only matches when Shift is held (and
  // not at all on some layouts, ABNT2 included), so Ctrl+- zoomed out but the
  // key next to it did nothing. preventDefault also skips the menu accelerator,
  // so Ctrl+Shift+= does not zoom twice. Same 0.5 step the menu uses.
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta) || input.alt) return;
    if (input.key !== "=" && input.key !== "+") return;
    event.preventDefault();
    const contents = mainWindow?.webContents;
    if (contents) contents.setZoomLevel(contents.getZoomLevel() + 0.5);
  });

  // Third-party links (Discord, the terms page, a shared YouTube URL) open
  // in the user's real browser. An in-app window for them would be a
  // browser without an address bar, which is exactly the shape a phishing
  // page wants to be shown in.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:$/.test(safeProtocol(url))) void shell.openExternal(url);
    return { action: "deny" };
  });

  // Same rule for in-place navigation. Anything that is not our own origin
  // leaves the app rather than replacing the UI inside it — without this, a
  // single stray link turns the shell into an uncontrolled browser.
  // A redirect from our own server to somewhere else — /github, /stats and
  // /blog are exactly that (see next.config.ts) — does not fire will-navigate,
  // and used to load the other site *inside* the app, with the whole desktop
  // bridge in reach of its scripts. Same rule as below: it leaves the app.
  mainWindow.webContents.on("will-redirect", (event, url, _isInPlace, isMainFrame) => {
    if (!isMainFrame) return;
    let origin = "";
    try {
      origin = new URL(url).origin;
    } catch {
      // Not a URL anything should load; refused below.
    }
    if (origin === APP_ORIGIN) return;
    event.preventDefault();
    if (/^https?:$/.test(safeProtocol(url))) void shell.openExternal(url);
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin === APP_ORIGIN) return;
    event.preventDefault();
    if (/^https?:$/.test(safeProtocol(url))) void shell.openExternal(url);
    // /bot exists only to redirect to Discord. With that redirect sent to
    // the browser, the window was left parked on /bot, and every later load
    // of it (reopening the app, a reload, resuming after an update) opened
    // the Discord invite again. Step back off it.
    leaveRedirectPage();
  });

  // The ring is the page's to end (callRinging with null), and a page that
  // reloads, navigates away for real or crashes mid-ring never sends that:
  // the always-on-top call window stayed up with its animation running and
  // the taskbar kept flashing, for a call no page knew about any more. A
  // same-document navigation is the site's own routing, where the page lives
  // on and still owns the ring. If the call is somehow still ringing, the
  // page that loads next says so again.
  mainWindow.webContents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    // The page that loads next asks again if it is in the experiment.
    coverWatch.setWanted(false);
    if (ringingCall) setCallRinging(null);
    // The same for the call's taskbar buttons: nothing is left to answer them.
    if (callControls) {
      callControls = null;
      applyCallControls();
    }
    // A page that reloads or leaves never says it is done being protected;
    // the one that loads next asks again for whatever it shows.
    if (captureProtected) setCaptureProtection(false);
    // Nor is anybody on the other end of a remote control session any more:
    // the data channel lived in that page.
    remoteControl.pageGone();
  });
  mainWindow.webContents.on("devtools-opened", () => {
    if (captureProtected) mainWindow?.webContents.closeDevTools();
  });
  // Windows forgets a window's taskbar buttons when it is hidden to the tray.
  mainWindow.on("show", applyCallControls);
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    remoteControl.pageGone();
    if (ringingCall) setCallRinging(null);
    if (callControls) {
      callControls = null;
      applyCallControls();
    }
    recoverFromRendererCrash(details);
  });

  // A site that does not load (offline, DNS, server down) used to leave a bare
  // grey window with nothing to click. Swap in a local page that says so and
  // offers a retry. -3 is ERR_ABORTED: a navigation that was replaced by
  // another one, not a failure.
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, _desc, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (validatedURL.startsWith("data:")) return;
    const retryUrl = safeRetryUrl(validatedURL);
    void mainWindow?.loadURL(loadErrorPage(retryUrl, errorCode));
  });

  void mainWindow.loadURL(initialUrl);
}

// A renderer that dies (out of memory, a crash in Chromium's media stack, the
// OS killing it) takes the whole page with it: every call and socket drops,
// the window paints nothing but its backgroundColor, and there is no page for
// DevTools to inspect. Closing and reopening only hides and shows that same
// dead window (see the "close" handler), so the one way back was Ctrl+R.
// Reload on our own, and write down why it died — nothing else records it.
//
// Bounded, because a page that kills its renderer on load would otherwise
// reload forever, at full CPU, possibly hidden in the tray. Past the limit the
// window stays blank and Ctrl+R is still there.
const CRASH_RELOAD_WINDOW_MS = 5 * 60_000;
const CRASH_RELOAD_MAX = 3;
const CRASH_LOG_FILE = "renderer-crash.log";
const CRASH_LOG_MAX_BYTES = 256 * 1024;
// How long after a GPU process death its replacement is read (see the
// child-process-gone handler).
const GPU_STATUS_AFTER_CRASH_MS = 10_000;
let crashReloads: number[] = [];

function logProcessCrash(message: string) {
  const file = path.join(app.getPath("userData"), CRASH_LOG_FILE);
  try {
    if (fs.statSync(file).size > CRASH_LOG_MAX_BYTES) fs.writeFileSync(file, "");
  } catch {}
  try {
    fs.appendFileSync(file, `${new Date().toISOString()} v${app.getVersion()} ${message}\n`);
  } catch {}
  console.error(`[golive] ${message}`);
}

function recoverFromRendererCrash(details: Electron.RenderProcessGoneDetails) {
  const url = mainWindow?.webContents.getURL() ?? "";
  const mem = Math.round(process.getSystemMemoryInfo().free / 1024);
  logProcessCrash(
    `renderer gone: reason=${details.reason} exitCode=${details.exitCode} freeMemMB=${mem} url=${url}`
  );
  if (quitting || details.reason === "clean-exit") return;

  const now = Date.now();
  crashReloads = crashReloads.filter((at) => now - at < CRASH_RELOAD_WINDOW_MS);
  if (crashReloads.length >= CRASH_RELOAD_MAX) {
    logProcessCrash("renderer keeps dying; not reloading again");
    return;
  }
  crashReloads.push(now);
  // Next tick: reloading from inside the event that reports the death is not
  // something Electron promises to handle.
  setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.webContents.isCrashed()) mainWindow.webContents.reload();
  }, 0);
}

const REDIRECT_ONLY_PATHS = new Set(["/bot"]);

function leaveRedirectPage() {
  const contents = mainWindow?.webContents;
  if (!contents) return;
  let current: URL;
  try {
    current = new URL(contents.getURL());
  } catch {
    return;
  }
  if (current.origin !== APP_ORIGIN || !REDIRECT_ONLY_PATHS.has(current.pathname.replace(/\/+$/, ""))) return;
  if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
  else void contents.loadURL(APP_URL);
}

// Only our own site is retried; anything else falls back to the home page.
function safeRetryUrl(url: string): string {
  try {
    if (new URL(url).origin === APP_ORIGIN) return url;
  } catch {}
  return APP_URL;
}

function loadErrorPage(retryUrl: string, errorCode: number): string {
  const lang = app.getLocale().toLowerCase();
  const t = lang.startsWith("pt")
    ? { title: "Não foi possível conectar", body: "Não conseguimos carregar o Go Live. Verifique sua conexão com a internet e tente de novo.", retry: "Recarregar", code: "Código do erro" }
    : lang.startsWith("es")
      ? { title: "No se pudo conectar", body: "No pudimos cargar Go Live. Revisa tu conexión a internet e inténtalo de nuevo.", retry: "Recargar", code: "Código de error" }
      : { title: "Couldn't connect", body: "We couldn't load Go Live. Check your internet connection and try again.", retry: "Reload", code: "Error code" };
  const logo = overlayLogo();
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Go Live</title>
<style>
html,body{height:100%;margin:0}
body{background:#101014;color:#e8e8ee;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;display:flex;align-items:center;justify-content:center;user-select:none}
.box{text-align:center;max-width:380px;padding:24px}
.art{position:relative;width:120px;height:120px;margin:0 auto 24px}
.art svg{width:120px;height:120px}
.art img{position:absolute;right:-4px;bottom:-4px;width:40px;height:40px;border-radius:10px;box-shadow:0 0 0 4px #101014}
h1{font-size:20px;margin:0 0 8px}
p{color:#9a9aa8;font-size:14px;line-height:1.5;margin:0 0 24px}
button{background:#5865f2;color:#fff;border:0;border-radius:8px;padding:10px 28px;font-size:14px;font-weight:600;cursor:pointer}
button:hover{background:#4752c4}
button:disabled{opacity:.6;cursor:default}
small{display:block;margin-top:20px;color:#5c5c68;font-size:11px}
</style></head><body><div class="box">
<div class="art"><svg viewBox="0 0 24 24" fill="none" stroke="#6b6b7b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8.8a15 15 0 0 1 4.2-2.6"/><path d="M10 5.1A15 15 0 0 1 22 8.8"/><path d="M5 12.5a10 10 0 0 1 5.2-2.9"/><path d="M15.5 10.2A10 10 0 0 1 19 12.5"/><path d="M8.5 16.1a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="0.6" fill="#6b6b7b"/><path d="M3 3l18 18" stroke="#ed4245"/></svg>${logo ? `<img src="${logo}" alt="">` : ""}</div>
<h1>${t.title}</h1><p>${t.body}</p>
<button id="r">${t.retry}</button>
<small>${t.code}: ${errorCode}</small>
</div><script>
const url=${JSON.stringify(retryUrl)};
const b=document.getElementById("r");
function go(){b.disabled=true;location.href=url;}
b.onclick=go;
addEventListener("online",go);
</script></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------
//
// The visible half of running in the background. An application that keeps
// itself alive after its window is gone, and starts itself with the machine,
// has to be *findable* — otherwise it is something the user cannot see, cannot
// reach and cannot switch off, which is a description of malware rather than
// of a chat app. So: an icon that is always there while the app is, a menu
// that says what it is doing, and both switches in it.

function buildTrayMenu(): Menu {
  const settings = getBackgroundSettings();
  return Menu.buildFromTemplate([
    // First, and only while it matters: the one way to end a remote control
    // session that does not depend on the banner or the keyboard.
    ...(remoteControl.isActive()
      ? [
          { label: "Parar controle remoto", click: () => remoteControl.stopFromTray() },
          { type: "separator" as const },
        ]
      : []),
    {
      label: "Abrir Go Live",
      click: () => {
        if (!mainWindow) createWindow();
        else focusMainWindow();
      },
    },
    { type: "separator" },
    {
      label: "Manter em segundo plano ao fechar",
      type: "checkbox",
      checked: settings.runInBackground,
      click: (item) => {
        setRunInBackground(item.checked);
        // Rebuilt rather than mutated: the other item's *enabled* state
        // depends on this one, and a menu that describes a state it is no
        // longer in is worse than one that is rebuilt too often.
        refreshTrayMenu();
      },
    },
    {
      label: "Abrir com o sistema",
      type: "checkbox",
      checked: settings.openAtLogin,
      enabled: settings.supported,
      // Store build: autostart belongs to Windows (Task Manager → Startup),
      // so an always-off, greyed-out switch would only mislead.
      visible: !process.windowsStore,
      click: (item) => {
        setOpenAtLogin(item.checked);
        refreshTrayMenu();
      },
    },
    {
      // Off, the shortcuts go back to globalShortcut — see inputHook.ts for
      // why this exists. Windows only: elsewhere there is no hook to turn off.
      label: "Atalhos com botões do mouse (desmarque se o Alt+Tab travar em jogos)",
      type: "checkbox",
      checked: inputHookEnabled(),
      visible: process.platform === "win32",
      click: (item) => {
        setInputHookEnabled(item.checked);
        refreshTrayMenu();
      },
    },
    { type: "separator" },
    {
      label: "Sair do Go Live",
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
}

function refreshTrayMenu() {
  tray?.setContextMenu(buildTrayMenu());
}

// A full-size PNG in a tray is a full-size PNG in a tray on Windows: the OS
// scales it badly rather than refusing, and the result looks like a bug. One
// size alone is blurry on every screen that is not at 100% (all Retina Macs),
// so the image carries one per scale. Linux panels scale what they are given
// and are usually taller than 16.
const TRAY_SCALES = [1, 1.25, 1.5, 2, 3];

function trayImage(): Electron.NativeImage {
  const icon = nativeImage.createFromPath(WINDOW_ICON);
  if (icon.isEmpty()) return icon;
  const size = process.platform === "linux" ? 24 : 16;
  const image = nativeImage.createEmpty();
  for (const scaleFactor of TRAY_SCALES) {
    const pixels = Math.round(size * scaleFactor);
    image.addRepresentation({
      scaleFactor,
      width: pixels,
      height: pixels,
      buffer: icon.resize({ width: pixels, height: pixels, quality: "best" }).toPNG(),
    });
  }
  return image;
}

function createTray() {
  if (tray) return;
  tray = new Tray(trayImage());
  tray.setToolTip("Go Live");
  tray.setContextMenu(buildTrayMenu());
  // The gesture everybody tries first. Not wired on macOS, where clicking a
  // status item is what opens its menu and hijacking that would be wrong.
  if (process.platform !== "darwin") {
    tray.on("click", () => {
      if (!mainWindow) createWindow();
      else if (mainWindow.isVisible() && mainWindow.isFocused()) mainWindow.hide();
      else focusMainWindow();
    });
  }
}

// ---------------------------------------------------------------------------
// The ringing window
// ---------------------------------------------------------------------------
//
// Everything about the call itself — who, whether to answer, what happens next
// — belongs to the website, which is already drawing a ringing screen inside
// the app (see components/CallHost.tsx). The shell's job is the case that
// screen cannot cover: the window is closed to the tray, so there is nothing
// on screen at all.
//
// Throwing the whole application back up to ask one question is the wrong
// answer — somebody closed it on purpose, and a call they decline should leave
// their desktop exactly as they left it. So main draws the ring itself, in a
// small frameless window in the middle of the screen, and the app stays where
// it was unless the call is actually answered.
//
// That window has no session, no token and no socket, and is not given any:
// it reports which button was pressed, and the page behind the hidden window —
// still running, still holding the connection — does the accepting or
// refusing. See call-overlay.html.

let callWindow: BrowserWindow | null = null;
let ringingCall: CallRingingInfo | null = null;
/**
 * When the newest unread notification in the page's bell arrived, or 0 for
 * none — see IPC.unreadNotifications.
 */
let newestUnreadAt = 0;
/** The newest one that was already there the last time the window was open. */
let seenUnreadAt = 0;
/** What the taskbar entry was last told, so it is not re-told on every event. */
let taskbarFlashing = false;

/**
 * The taskbar entry flashes (orange/yellow on Windows) for two reasons: a call
 * ringing with the window open, or a notification that arrived since the window
 * was last in front.
 *
 * One function decides for both because they share a single switch —
 * `flashFrame(false)` at the end of a call would otherwise also silence the
 * notification still waiting. Neither flashes while the window is focused.
 *
 * Bringing the window up counts as having seen the notifications, even without
 * opening the bell: the flash is there to get somebody to look at the app, and
 * they did. So "focus" marks everything unread so far as seen, and only
 * something newer starts the flash again.
 */
function refreshTaskbarFlash() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // Hidden to the tray there is no taskbar entry to flash. Minimized there is.
  const onTaskbar = mainWindow.isVisible() || mainWindow.isMinimized();
  const want =
    onTaskbar &&
    !mainWindow.isFocused() &&
    (ringingCall !== null || newestUnreadAt > seenUnreadAt);
  if (want === taskbarFlashing) return;
  taskbarFlashing = want;
  mainWindow.flashFrame(want);
}

function closeCallWindow() {
  if (!callWindow) return;
  const window = callWindow;
  callWindow = null;
  if (!window.isDestroyed()) window.close();
}

function openCallWindow(call: CallRingingInfo) {
  if (callWindow) return;

  callWindow = new BrowserWindow({
    // Bigger than the card it holds. The window is transparent and the card is
    // centred in it, so the slack is invisible — and it is what the drop
    // shadow is drawn into, plus the room a long name needs without this file
    // having to know anything about the layout.
    width: 384,
    height: 320,
    show: false,
    frame: false,
    // What actually gives the window rounded corners. A `border-radius` on an
    // opaque window paints a rounded shape onto a square sheet of colour and
    // the corners stay square — which is exactly how this looked. With the
    // window transparent, the card's own radius is the outline.
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    // On macOS, only a panel may sit over another application in full screen.
    ...(process.platform === "darwin" ? { type: "panel" } : {}),
    // Centred by Electron, then pinned to the primary display below — see
    // centerOnPrimaryDisplay for why that is a deliberate choice rather than
    // the same thing said twice.
    center: true,
    alwaysOnTop: true,
    // Fully transparent, not the app's dark grey: any opaque colour here is
    // the square that `transparent` exists to remove.
    backgroundColor: "#00000000",
    title: "Chamada recebida",
    webPreferences: {
      preload: path.join(__dirname, "call-overlay-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  callWindow.setMenuBarVisibility(false);
  // Above full-screen applications too — a game is the case this exists for,
  // and the ordinary always-on-top level sits below one.
  callWindow.setAlwaysOnTop(true, "screen-saver");
  // skipTransformProcessType because macOS would otherwise turn the whole app
  // into one without a Dock icon to do this, and every ring made it blink out.
  callWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });

  const window = callWindow;
  window.once("ready-to-show", () => {
    // showInactive, not show: the window appears without taking the keyboard
    // out of whatever is being typed in. A ring interrupts your attention, not
    // your sentence.
    window.showInactive();
    centerOnPrimaryDisplay(window);
  });
  window.on("closed", () => {
    if (callWindow === window) callWindow = null;
  });
  void window.loadFile(path.join(__dirname, "..", "call-overlay.html"));
}

interface CallControls {
  micOn: boolean;
  deafened: boolean;
  micLabel: string;
  deafenLabel: string;
  leaveLabel: string;
}

// The call's buttons in the taskbar preview, as lib/taskbarCallControls last
// described them. Null without a call.
let callControls: CallControls | null = null;

function thumbarIcon(name: string) {
  // createFromPath picks up the @1.5x and @2x files beside it.
  return nativeImage.createFromPath(path.join(__dirname, "..", "build", "thumbar", `${name}.png`));
}

function applyCallControls() {
  if (process.platform !== "win32" || !mainWindow) return;
  const press = (action: string) => () =>
    mainWindow?.webContents.send(IPC.callControlPressed, action);
  mainWindow.setThumbarButtons(
    callControls
      ? [
          {
            icon: thumbarIcon(callControls.micOn ? "mic" : "mic-off"),
            tooltip: callControls.micLabel,
            click: press("mic"),
          },
          {
            icon: thumbarIcon(callControls.deafened ? "headset-off" : "headset"),
            tooltip: callControls.deafenLabel,
            click: press("deafen"),
          },
          { icon: thumbarIcon("hangup"), tooltip: callControls.leaveLabel, click: press("leave") },
        ]
      : []
  );
}

/**
 * The GoLive mark, as a data URL for the ringing window's header and for
 * GoLive's own rows in the picker's app lists.
 *
 * Read from the same file the tray icon comes from, and memoized: it cannot
 * change while the app is running, and re-reading a PNG off disk every time a
 * call arrives is work for nothing.
 *
 * Handed over IPC rather than loaded by the window itself, because that window
 * is a local file under a CSP with no `file:` image source — and it should
 * stay that way for the sake of one 18-pixel logo.
 */
let cachedLogo: string | null | undefined;

function overlayLogo(): string | null {
  if (cachedLogo !== undefined) return cachedLogo;
  try {
    const image = nativeImage.createFromPath(WINDOW_ICON);
    // Resized before encoding: the source is the full app icon and the header
    // draws it at 18 points, so shipping the original would be a hundred
    // kilobytes of base64 across the bridge for no visible difference.
    cachedLogo = image.isEmpty() ? null : image.resize({ width: 36, height: 36 }).toDataURL();
  } catch {
    cachedLogo = null;
  }
  return cachedLogo;
}

/**
 * Puts the window in the middle of monitor 1.
 *
 * The primary display, deliberately, and not the one the cursor happens to be
 * on — which is what this used to do. Following the mouse sounds more helpful
 * and is worse in practice: the ring appears somewhere different every time,
 * so there is no place to learn to look, and the cursor is regularly parked on
 * a second screen holding something the person is *not* looking at. The
 * primary monitor is the one the desktop, the taskbar and every other
 * notification already use, and being predictable beats being clever for a
 * window that has seconds to be found.
 *
 * `workArea` rather than `bounds`: it excludes the taskbar, so the window is
 * centred in the usable space instead of behind it.
 */
function centerOnPrimaryDisplay(window: BrowserWindow) {
  try {
    const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
    const bounds = window.getBounds();
    window.setBounds({
      x: Math.round(x + (width - bounds.width) / 2),
      y: Math.round(y + (height - bounds.height) / 2),
      width: bounds.width,
      height: bounds.height,
    });
  } catch {
    // Whatever `center: true` already did stands. A window on the wrong
    // monitor is a worse ring, not a broken one.
  }
}

// ─── Notifications ────────────────────────────────────────────────────────
//
// The app's own notification, in the bottom-right corner of monitor 1 — drawn
// by the shell the way Discord draws its own, rather than handed to the
// system as a line of text. The page asks for one (and only ever the one
// connection of the account that is meant to announce things does — see the
// API's electAlertTarget, which puts this app first whenever it is running),
// main draws it in a small frameless window, and a click comes back to the
// page to act on: the page has the session, the shell never does.
//
// One window, reused. A newer notification replaces the one on screen rather
// than stacking a column of them up the side of the monitor.

let toastWindow: BrowserWindow | null = null;
let currentToast: ToastInfo | null = null;

// The card is 356 wide; the rest is transparent slack for its shadow.
const TOAST_WIDTH = 380;
const TOAST_HEIGHT = 112;
// Off the screen edge and clear of the taskbar, where system notifications sit.
const TOAST_MARGIN = 8;

// How long a finished notification's window is kept, hidden, for the next
// one. Each window is a whole renderer process, and in an active chat a new
// one was spawned — and a transparent always-on-top surface handed to the
// compositor — every few seconds. Kept for good, though, it would hold that
// process's memory for the rest of the session, so it goes once things are
// quiet.
const TOAST_IDLE_CLOSE_MS = 60_000;
let toastIdleTimer: ReturnType<typeof setTimeout> | null = null;

function clearToastIdleTimer() {
  if (!toastIdleTimer) return;
  clearTimeout(toastIdleTimer);
  toastIdleTimer = null;
}

function closeToastWindow() {
  currentToast = null;
  clearToastIdleTimer();
  if (!toastWindow) return;
  const window = toastWindow;
  toastWindow = null;
  if (!window.isDestroyed()) window.close();
}

/** Done with this notification: hide the window, and keep it for a while. */
function hideToastWindow() {
  currentToast = null;
  const window = toastWindow;
  if (!window || window.isDestroyed()) return;
  window.hide();
  clearToastIdleTimer();
  toastIdleTimer = setTimeout(() => {
    toastIdleTimer = null;
    if (toastWindow === window && !window.isVisible()) closeToastWindow();
  }, TOAST_IDLE_CLOSE_MS);
}

/**
 * Bottom-right of the primary display's work area — monitor 1, for the same
 * reason the ringing window is centred there (see centerOnPrimaryDisplay), and
 * the work area so it sits above the taskbar rather than behind it.
 */
function placeInCorner(window: BrowserWindow) {
  try {
    const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
    window.setBounds({
      x: Math.round(x + width - TOAST_WIDTH - TOAST_MARGIN),
      y: Math.round(y + height - TOAST_HEIGHT - TOAST_MARGIN),
      width: TOAST_WIDTH,
      height: TOAST_HEIGHT,
    });
  } catch {
    // Wherever Electron put it stands — a notification in the wrong corner is
    // still a notification.
  }
}

// Wayland lets no application place its own window or keep it above the others,
// so there the corner card opened in the middle of the screen like any window.
// The desktop's own notification is the one that lands in the right place.
let nativeToast: Notification | null = null;

function showNativeToast(toast: ToastInfo) {
  nativeToast?.close();
  const notification = new Notification({ title: toast.title, body: toast.body, icon: WINDOW_ICON });
  // Held until it is gone: with nothing pointing at it, it can be collected and
  // its click lost.
  nativeToast = notification;
  notification.on("click", () => {
    focusMainWindow();
    mainWindow?.webContents.send(IPC.toastClick, toast.id);
  });
  notification.on("close", () => {
    if (nativeToast === notification) nativeToast = null;
  });
  notification.show();
}

function showToast(toast: ToastInfo) {
  if (isWaylandSession() && Notification.isSupported()) {
    showNativeToast(toast);
    return;
  }
  currentToast = toast;
  if (toastWindow && !toastWindow.isDestroyed()) {
    clearToastIdleTimer();
    if (toastWindow.isVisible()) {
      toastWindow.webContents.send(IPC.toastUpdate, { toast, logo: overlayLogo() });
      return;
    }
    // Kept from an earlier one: shown again as a fresh card, entrance and all.
    placeInCorner(toastWindow);
    toastWindow.showInactive();
    toastWindow.webContents.send(IPC.toastUpdate, { toast, logo: overlayLogo(), fresh: true });
    return;
  }

  toastWindow = new BrowserWindow({
    width: TOAST_WIDTH,
    height: TOAST_HEIGHT,
    show: false,
    frame: false,
    // See openCallWindow: transparent is what gives the card round corners.
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    // Never takes focus, not even when clicked: a notification appearing in
    // the corner must not pull the keyboard out of what somebody is typing,
    // and a click on it brings the *app* up (see the toastAction handler).
    focusable: false,
    backgroundColor: "#00000000",
    title: "Go Live",
    webPreferences: {
      preload: path.join(__dirname, "toast-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  toastWindow.setMenuBarVisibility(false);
  // Above ordinary windows, below a full-screen game's own level — the ring
  // gets to interrupt a game (see openCallWindow), a message does not.
  toastWindow.setAlwaysOnTop(true, "pop-up-menu");

  const window = toastWindow;
  window.once("ready-to-show", () => {
    placeInCorner(window);
    window.showInactive();
  });
  window.on("closed", () => {
    if (toastWindow === window) toastWindow = null;
  });
  void window.loadFile(path.join(__dirname, "..", "toast.html"));
}

/**
 * The notification, re-typed out of whatever arrived over IPC — the same care
 * readCallInfo takes, since this decides what a window on top of the desktop
 * says. Clamped, because a window this size has no business holding an essay.
 */
function readToastInfo(raw: unknown): ToastInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== "string" || typeof value.title !== "string") return null;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(value.id)) return null;
  const title = value.title.trim().slice(0, 120);
  if (!title) return null;
  const body = typeof value.body === "string" ? value.body.trim().slice(0, 300) : "";
  // https anywhere, or our own origin (development runs on plain http) — the
  // same rule the ringing window's avatar follows.
  const icon =
    typeof value.icon === "string" &&
    (value.icon.startsWith("https://") || value.icon.startsWith(`${APP_ORIGIN}/`))
      ? value.icon
      : null;
  return { id: value.id, title, body, icon };
}

function readToastAction(raw: unknown): ToastAction | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== "string") return null;
  if (value.action !== "click" && value.action !== "dismiss") return null;
  return { action: value.action, id: value.id };
}

/**
 * Somebody is calling, or has stopped.
 *
 * Two different jobs depending on where the app is:
 *
 *   - window open: the page is already drawing the ring, so all the shell adds
 *     is a flashing taskbar entry for the case it is behind something. Never
 *     `focus()` — stealing focus out of what somebody is doing is what a phone
 *     gets to do and an application does not.
 *   - window closed to the tray: nothing is on screen, so the small window
 *     above is the ring.
 */
function setCallRinging(call: CallRingingInfo | null) {
  ringingCall = call;
  tray?.setToolTip(call ? "Go Live — chamada recebida" : "Go Live");

  refreshTaskbarFlash();

  if (!call) {
    closeCallWindow();
    return;
  }

  if (mainWindow && mainWindow.isVisible()) {
    closeCallWindow();
    return;
  }

  // Already ringing about somebody else. The window is opened once and reused,
  // and it reads who it is showing exactly once — so this is what keeps a
  // second caller from being answered under the first one's name.
  if (callWindow && !callWindow.isDestroyed()) {
    callWindow.webContents.send(IPC.callOverlayUpdate, { call, logo: overlayLogo() });
    return;
  }
  openCallWindow(call);
}

/**
 * The ring, re-typed out of whatever arrived over IPC.
 *
 * Every field is checked rather than trusted, the same way the picker's own
 * choice is: this comes from a page of remote content, and it decides what a
 * window on top of everything else says.
 */
function readCallInfo(raw: unknown): CallRingingInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== "string" || typeof value.name !== "string") return null;
  // https anywhere, or anything on our own origin — which is what makes this
  // work in development, where APP_ORIGIN is a plain-http localhost and an
  // https-only rule silently dropped every avatar.
  const avatarUrl =
    typeof value.avatarUrl === "string" &&
    (/^https:\/\//.test(value.avatarUrl) || value.avatarUrl.startsWith(APP_ORIGIN))
      ? value.avatarUrl
      : null;
  return { id: value.id.slice(0, 128), name: value.name.slice(0, 64), avatarUrl };
}

function readOverlayChoice(raw: unknown): CallOverlayChoice | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (value.action !== "accept" && value.action !== "decline") return null;
  const reason =
    value.action === "decline" && typeof value.reason === "string" && value.reason.trim()
      ? value.reason.trim().slice(0, 500)
      : undefined;
  return { action: value.action, ...(reason ? { reason } : {}) };
}

function safeProtocol(url: string): string {
  try {
    return new URL(url).protocol;
  } catch {
    return "";
  }
}

// ─── Coming back to where you were after an update ───────────────────────
//
// Applying an update is a quit and a relaunch, and a relaunch used to mean
// the home page. Pressing "atualizar" from a room therefore cost the room:
// the very thing the button is meant to be cheap enough to press at any time
// was the most expensive thing to press while actually using the app.
//
// So the URL is written down on the way out and read back on the way in.
// Three rules keep that from resurrecting something stale:
//
//   - it is written *only* by the update path. A normal quit leaves nothing,
//     because reopening the app by hand is a fresh start and somebody who
//     closed the app on a room did not necessarily mean to go back to it.
//   - it is consumed on read, file deleted, so it applies to exactly the one
//     launch that follows the update.
//   - it expires. An install that fails and is opened again days later must
//     not drop somebody into a call that ended a long time ago.
const RESUME_FILE_NAME = "resume-url.json";

// The gap between "quit to install" and "the new version is on screen".
// Seconds in practice; ten minutes is generous enough to survive a slow
// installer and short enough that nothing else could reasonably be inside it.
const RESUME_MAX_AGE_MS = 10 * 60 * 1000;

function resumeFilePath(): string {
  return path.join(app.getPath("userData"), RESUME_FILE_NAME);
}

// Called just before the installer takes over — see initAutoUpdater's
// onInstallRequested, which is the only caller and deliberately the only
// moment this is written.
function saveResumeUrl() {
  try {
    const current = mainWindow?.webContents.getURL();
    if (!current) return;
    const url = new URL(current);
    // Only ever our own site. will-navigate already guarantees it, but this
    // value is read back to decide what the next launch loads, so it is
    // checked at the point of use rather than assumed from somewhere else.
    if (url.origin !== APP_ORIGIN) return;
    // The one page nobody wants to be returned to: it exists to hand a login
    // result over and immediately move on, so restoring it would restore a
    // spinner waiting on a callback that already happened.
    if (url.pathname.startsWith("/oauth/")) return;
    fs.writeFileSync(resumeFilePath(), JSON.stringify({ url: current, savedAt: Date.now() }));
  } catch {
    // Best-effort: worst case the app comes back on the home page, which is
    // what it always did.
  }
}

/** The URL to reopen, if the last quit was an update and it was recent. */
function takeResumeUrl(): string | null {
  const file = resumeFilePath();
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  // Deleted before it is even parsed, so a malformed file cannot make every
  // future launch try to read it again.
  try {
    fs.unlinkSync(file);
  } catch {
    // Nothing to do; the age check below is the other half of this guard.
  }
  try {
    const { url, savedAt } = JSON.parse(raw) as { url?: unknown; savedAt?: unknown };
    if (typeof url !== "string" || typeof savedAt !== "number") return null;
    if (Date.now() - savedAt > RESUME_MAX_AGE_MS) return null;
    if (new URL(url).origin !== APP_ORIGIN) return null;
    return url;
  } catch {
    return null;
  }
}

// Where the uninstaller looks for this installation's id. Windows only,
// because it is the only platform whose installer can run anything on the
// way out: NSIS has a customUnInstall hook (see electron/build/installer.nsh),
// while a .dmg is uninstalled by dragging the app to the trash and an
// AppImage by deleting a file — neither gives anyone a chance to say goodbye.
//
// Deliberately NOT app.getPath("userData"). That directory's name comes from
// how Electron resolves the app name at runtime, which the .nsh would have to
// reproduce as a literal string — a guess that breaks silently, on the one
// path nobody exercises until somebody actually uninstalls. A directory both
// sides simply agree on has no such failure mode: this constant and the
// `$APPDATA\GoLive\install-id` in the .nsh are the entire contract.
//
// The id itself is not a secret and not proof of anything (see the site's
// lib/installId.ts) — a random number whose only job is to be the same one
// tomorrow. It stays in %APPDATA% rather than the install directory so the
// uninstaller can still read it after the program files are gone.
const INSTALL_ID_DIR_NAME = "GoLive";
const INSTALL_ID_FILE_NAME = "install-id";

// Same shape the server validates against, and for the same reason: this
// value ends up on a command line the uninstaller builds, so it is checked
// rather than trusted even though it arrived from our own origin.
const INSTALL_ID_PATTERN = /^[0-9a-fA-F-]{16,64}$/;

let lastWrittenInstallId: string | null = null;

function writeInstallIdFile(installId: string) {
  if (process.platform !== "win32") return;
  if (!INSTALL_ID_PATTERN.test(installId)) return;
  // The site reports this once per page load, and a page load happens on
  // every navigation. Writing the same bytes each time would be pointless
  // disk churn.
  if (installId === lastWrittenInstallId) return;
  try {
    const dir = path.join(app.getPath("appData"), INSTALL_ID_DIR_NAME);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, INSTALL_ID_FILE_NAME), installId, "utf8");
    lastWrittenInstallId = installId;
  } catch {
    // Best-effort by design: failing to write this costs an uninstall
    // report, which is a statistic, and must never cost anything else.
  }
}

// Camera, microphone and screen capture are the app's reason to exist and
// are granted; everything else a web page can ask for is refused outright
// rather than left to a default that may change between Electron versions.
//
// clipboard-sanitized-write is in that list for a less obvious reason: a
// browser grants navigator.clipboard.writeText() off the user gesture alone
// and never asks, so nothing on the site looks like it needs a permission —
// but Electron routes it here instead, and denying it made "Compartilhar
// sala" fail silently. Writing plain text the user just asked us to copy is
// not a capability worth withholding. ("sanitized" is Chromium's name for
// the text-only write; clipboard-read, which lets a page *read* what the
// user copied elsewhere, is deliberately not here.)
function installPermissionHandlers() {
  const allowed = new Set([
    "media",
    "display-capture",
    "audioCapture",
    "videoCapture",
    "clipboard-sanitized-write",
    // System notifications (chat mentions today, more later — see
    // lib/notifications.ts). Electron shows the renderer's `new Notification()`
    // as a native toast, but still routes the permission request here; without
    // this the web app's Notification.requestPermission() resolves to "denied"
    // in the app while working on the web. Notifications are a push the user
    // opted into, not a capability that can read anything, so granting them to
    // our own origin is safe.
    "notifications",
    // Same story as clipboard-sanitized-write: a browser lets
    // Element.requestFullscreen() through on the user gesture alone and
    // never asks, so nothing on the site looks like it needs permission —
    // but Electron routes it here, and denying it made the tiles'
    // "Tela cheia" button do nothing in the app while working on the web.
    "fullscreen",
  ]);
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (!webContents || !isAppPage(webContents.getURL()) || !allowed.has(permission)) {
      callback(false);
      return;
    }
    if (permission !== "media") {
      callback(true);
      return;
    }
    // Ours to give, but on a Mac not only ours — see macPermissions.ts.
    const { mediaTypes } = details as Electron.MediaAccessPermissionRequest;
    ensureMediaAccess(mediaTypes, mainWindow).then(callback, () => callback(true));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => {
    return isAppPage(origin) && allowed.has(permission);
  });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

// A second launch must hand its deep link to the running instance rather
// than starting a rival copy — on Windows and Linux the OS delivers a
// protocol activation by launching the app again with the URL in argv, so
// without this an OAuth callback would open a whole new window.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    // The system starting us at login, with a copy already open: nobody asked
    // for a window.
    if (argv.includes(HIDDEN_ARG)) return;
    const deepLink = argv.find((arg) => arg.startsWith(`${PROTOCOL}://`));
    if (deepLink) handleDeepLink(deepLink);
    if (!mainWindow && app.isReady()) createWindow();
    focusMainWindow();
  });

  // macOS delivers protocol activations as an event instead, and can do so
  // before the app has finished starting.
  app.on("open-url", (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });

  app.whenReady().then(() => {
    // Declare the app identity to Windows before anything can raise a toast,
    // or notifications silently no-op (see APP_USER_MODEL_ID).
    // A Store (MSIX) install already has one, from its package identity, and
    // toasts are routed by it — overriding it would point them elsewhere.
    if (!process.windowsStore) app.setAppUserModelId(APP_USER_MODEL_ID);

    // In dev the executable is Electron itself, so the OS has to be told
    // which binary and argv to invoke — otherwise the protocol registers
    // against `electron.exe` with no script and the callback lands nowhere.
    // A Store (MSIX) install declares the scheme in its manifest instead
    // (`protocols` in electron-builder.yml): a runtime registration would only
    // land in the package's virtualized registry.
    if (process.windowsStore) {
      // Nothing to do.
    } else if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
    } else {
      app.setAsDefaultProtocolClient(PROTOCOL);
    }

    installPermissionHandlers();
    installDisplayMediaHandler();
  installShareSourceHandlers();
    installChunkRecovery();

    // Windows' lock screen (Win+L, or the screensaver's own lock) and system
    // sleep both leave the window "visible" as far as Electron is concerned,
    // so without these the desktop app would keep answering calls and chat
    // notifications nobody is there to see, instead of letting them fall
    // through to a push on the phone — see isMainWindowBackground.
    powerMonitor.on("lock-screen", () => {
      screenLocked = true;
      reportWindowBackground();
      releaseHeldKeys();
    });
    powerMonitor.on("suspend", () => {
      asleep = true;
      reportWindowBackground();
      releaseHeldKeys();
    });
    powerMonitor.on("unlock-screen", () => {
      screenLocked = false;
      asleep = false;
      reportWindowBackground();
    });
    powerMonitor.on("resume", () => {
      asleep = false;
      reportWindowBackground();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.powerResume);
      }
    });

    ipcMain.handle(IPC.oauthStart, (_event, startUrl: unknown, nonce: unknown) => {
      if (typeof startUrl !== "string" || typeof nonce !== "string") return null;
      if (!/^[a-zA-Z0-9_-]{8,128}$/.test(nonce)) return null;
      return startOAuth(startUrl, nonce);
    });
    ipcMain.on(IPC.oauthCancel, (_event, nonce: unknown) => {
      if (typeof nonce === "string") settleLogin(nonce, null);
    });

    // ─── Discord Rich Presence ──────────────────────────────────────────────
    getDiscordRpc().onReady = () => mainWindow?.webContents.send(IPC.discordRpcReady);

    ipcMain.on(IPC.discordRpcUpdate, (event, activity: unknown) => {
      if (!isAppPage(event.sender.getURL())) return;
      if (activity && typeof activity === "object") {
        getDiscordRpc().setActivity(activity as DiscordActivity);
      }
    });

    ipcMain.on(IPC.discordRpcClear, (event) => {
      if (!isAppPage(event.sender.getURL())) return;
      getDiscordRpc().clearActivity();
    });

    ipcMain.on(IPC.discordRpcConfigure, (event, config: unknown) => {
      if (!isAppPage(event.sender.getURL())) return;
      if (config && typeof config === "object") {
        const { clientId, enabled } = config as { clientId?: string; enabled?: boolean };
        if (typeof clientId === "string" && clientId.trim()) {
          getDiscordRpc().setClientId(clientId.trim());
        }
        if (enabled === false) {
          getDiscordRpc().clearActivity();
        }
      }
    });
    ipcMain.handle(IPC.openExternal, (_event, url: unknown) => {
      if (typeof url !== "string" || !/^https?:$/.test(safeProtocol(url))) return;
      return shell.openExternal(url);
    });

    // Parks the site's install id where the NSIS uninstaller can find it —
    // see writeInstallIdFile, and electron/build/installer.nsh for the half
    // that reads it. Origin-checked like the capabilities above: this writes
    // a file the uninstaller acts on, so it takes its value from our own
    // page and not from whatever happens to be loaded.
    ipcMain.on(IPC.installIdReport, (event, installId: unknown) => {
      if (!isAppPage(event.sender.getURL())) return;
      if (typeof installId === "string") writeInstallIdFile(installId);
    });

    // Checked against our own origin like every other capability: the
    // renderer is remote content, and starting an OS-level audio capture is
    // not something an arbitrary page that ended up in this window should be
    // able to do. (Nothing else *can* be in this window — will-navigate
    // sends other origins to the browser — but the handler must not depend
    // on that being true forever.)
    ipcMain.handle(IPC.systemAudioStart, (event) => {
      if (!isAppPage(event.sender.getURL())) return false;
      return startSystemAudioCapture(event.sender);
    });
    ipcMain.on(IPC.systemAudioStop, () => stopSystemAudioCapture());

    // The GPU screen capture (see nativeVideo.ts), origin-checked for the same
    // reason: it records the screen.
    ipcMain.handle(IPC.nativeVideoProbe, (event) => {
      if (!isAppPage(event.sender.getURL())) return { supported: false, encoder: null };
      return probeNativeVideo();
    });
    ipcMain.handle(IPC.nativeVideoStart, (event, raw: unknown) => {
      if (!isAppPage(event.sender.getURL())) return { ok: false, reason: "unsupported" };
      const options = parseNativeVideoOptions(raw);
      if (!options) return { ok: false, reason: "failed" };
      return startNativeVideo(event.sender, options);
    });
    ipcMain.on(IPC.nativeVideoControl, (event, raw: unknown) => {
      if (!isAppPage(event.sender.getURL())) return;
      const command = (raw ?? {}) as { bitrateKbps?: unknown; keyFrame?: unknown };
      controlNativeVideo({
        bitrateKbps: typeof command.bitrateKbps === "number" ? command.bitrateKbps : undefined,
        keyFrame: command.keyFrame === true,
      });
    });
    ipcMain.on(IPC.nativeVideoStop, () => stopNativeVideo());
    // Not origin-checked into a refusal but into a "no": anything that is not
    // our page saying yes leaves the picker without the hide panel, which is
    // the safe side of this particular switch.
    ipcMain.on(IPC.nativeVideoIntent, (event, wanted: unknown) => {
      setNativeVideoIntent(isAppPage(event.sender.getURL()) && wanted === true);
    });

    // The background switches, as the website's settings page reads and
    // writes them. Origin-checked like every other capability here: these
    // change how the machine behaves after the app is closed, so they take
    // their instruction from our own page and not from whatever might one day
    // be loaded into this window.
    ipcMain.handle(IPC.windowBackgroundGet, () => isMainWindowBackground());
    ipcMain.on(IPC.windowCoverWatch, (event, on: unknown) => {
      if (!mainWindow || event.sender !== mainWindow.webContents) return;
      coverWatch.setWanted(on === true);
      if (on === true) event.sender.send(IPC.windowCovered, coverWatch.isCovered());
    });

    ipcMain.handle(IPC.backgroundGet, (event) => {
      if (!isAppPage(event.sender.getURL())) return null;
      return getBackgroundSettings();
    });
    ipcMain.handle(IPC.backgroundSet, (event, patch: unknown) => {
      if (!isAppPage(event.sender.getURL())) return null;
      if (!patch || typeof patch !== "object") return getBackgroundSettings();
      const next = patch as { runInBackground?: unknown; openAtLogin?: unknown };
      if (typeof next.runInBackground === "boolean") setRunInBackground(next.runInBackground);
      if (typeof next.openAtLogin === "boolean") setOpenAtLogin(next.openAtLogin);
      refreshTrayMenu();
      return getBackgroundSettings();
    });

    // A ring, relayed to the shell. Origin-checked like the rest: this one
    // opens a window and puts a name and a face in it, so what it draws comes
    // from our own page and not from whatever else could be loaded here.
    ipcMain.on(IPC.callRinging, (event, raw: unknown) => {
      if (!isAppPage(event.sender.getURL())) return;
      setCallRinging(readCallInfo(raw));
    });

    ipcMain.on(IPC.callControlsSet, (event, raw: unknown) => {
      if (!isAppPage(event.sender.getURL())) return;
      callControls = raw && typeof raw === "object" ? (raw as CallControls) : null;
      applyCallControls();
    });

    // What the small window is showing. Asked for once, as it opens.
    ipcMain.handle(IPC.callOverlayData, (): CallOverlayData | null =>
      ringingCall ? { call: ringingCall, logo: overlayLogo() } : null
    );

    // And the button that was pressed there, handed straight to the page —
    // which is the only side with a session to act with. The window closes
    // first either way: the answer is given, and leaving it up would let a
    // second press act on a call that is already over.
    ipcMain.on(IPC.callOverlayChoose, (_event, raw: unknown) => {
      const choice = readOverlayChoice(raw);
      const call = ringingCall;
      closeCallWindow();
      if (!choice || !call || !mainWindow) return;
      // Accepting means walking into a room, which is the one outcome that
      // does need the whole app back. Refusing leaves the desktop exactly as
      // it was, which is the point of the small window in the first place.
      if (choice.action === "accept") focusMainWindow();
      mainWindow.webContents.send(IPC.callAction, { callId: call.id, ...choice });
    });

    // The bell's newest unread notification. Only a number, but origin-checked
    // anyway: it is our page's bell, not whatever else could be loaded here.
    ipcMain.on(IPC.unreadNotifications, (event, raw: unknown) => {
      if (!isAppPage(event.sender.getURL())) return;
      newestUnreadAt = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
      // Arriving while the window is in front is arriving where it can be seen.
      if (mainWindow?.isFocused()) seenUnreadAt = newestUnreadAt;
      refreshTaskbarFlash();
    });

    // A notification, drawn by the shell in the corner of the screen.
    // Origin-checked like the ring: it puts words on top of the desktop, so
    // they come from our own page and nothing else.
    ipcMain.on(IPC.toastShow, (event, raw: unknown) => {
      if (!isAppPage(event.sender.getURL())) return;
      const toast = readToastInfo(raw);
      if (toast) showToast(toast);
    });

    // What the corner window is showing. Asked for once, as it opens.
    ipcMain.handle(IPC.toastData, (): ToastWindowData | null =>
      currentToast ? { toast: currentToast, logo: overlayLogo() } : null
    );

    // Clicked, or gone. Only from the corner window itself, and only about the
    // notification it is showing now: a click that lands on one that was just
    // replaced must not open the newer one's conversation.
    ipcMain.on(IPC.toastAction, (event, raw: unknown) => {
      if (!toastWindow || event.sender !== toastWindow.webContents) return;
      const action = readToastAction(raw);
      if (!action || !currentToast || action.id !== currentToast.id) return;
      hideToastWindow();
      if (action.action !== "click" || !mainWindow) return;
      // The app comes up first, so whatever the page opens for this click
      // lands on a window somebody can see.
      focusMainWindow();
      mainWindow.webContents.send(IPC.toastClick, action.id);
    });

    // Global keyboard shortcuts management
    ipcMain.on(IPC.shortcutsSet, (_event, shortcuts) => {
      if (shortcuts && typeof shortcuts === "object") {
        updateGlobalShortcuts(shortcuts as Record<string, string>);
      }
    });

    ipcMain.handle(IPC.captureProtectionSet, (event, on: unknown) => {
      if (!mainWindow || event.sender !== mainWindow.webContents) return false;
      return setCaptureProtection(on === true);
    });

    // "Desenhar na tela" — see screenPen.ts. Keeping the marks out of the
    // share needs a window the capture can be told to skip, which is the
    // same "full" protection the protected rooms rely on.
    screenPen.registerIpc((sender) => Boolean(mainWindow && sender === mainWindow.webContents));

    // "Controle remoto" — see remoteControl.ts. Only the main window's page
    // may ask, and only the shell's own window can say yes. The page has to
    // be ours, too, not merely the window: a page from anywhere else that
    // ended up in it (see will-redirect above) gets nothing out of this.
    remoteControl.registerIpc((sender) => {
      if (!mainWindow || sender !== mainWindow.webContents) return false;
      try {
        return new URL(sender.getURL()).origin === APP_ORIGIN;
      } catch {
        return false;
      }
    });

    ipcMain.on(IPC.pushToTalkSet, (_event, accelerator) => {
      // Released first, and unconditionally: a page that reloaded while the
      // key was down re-registers the same key on the way up, and without
      // this the shell would still believe it is held — and never send the
      // "down" that opens the mic again.
      releasePushToTalk();
      setPushToTalkAccelerator(typeof accelerator === "string" ? accelerator : "");
    });

    // A launch *from* a deep link on Windows/Linux arrives in this process's
    // own argv rather than through "second-instance". Read before the window
    // is created, not after: handling it afterwards would load the home page
    // and then immediately navigate away from it, which on a cold start is a
    // visible flash of the wrong page plus a wasted round trip.
    const initialLink = process.argv.find((arg) => arg.startsWith(`${PROTOCOL}://`));
    if (initialLink) {
      handleDeepLink(initialLink);
    }
    // The tray exists for the app's whole life, not only while a window does:
    // it is the only way back to an app whose window has been closed, and
    // creating it lazily would mean the one moment it is needed is the one
    // moment it is not there.
    createTray();
    // Autostart, on the very first run only — see applyFirstRunDefaults for
    // why "only".
    applyFirstRunDefaults();
    // Linux: the menu entry and what answers `golive://` (see linuxDesktop.ts).
    refreshLinuxEntries(WINDOW_ICON, HIDDEN_ARG);
    // The Store installs no desktop shortcut; make one, first run only.
    createStoreDesktopShortcutOnce();
    refreshTrayMenu();

    // Read unconditionally, and therefore deleted unconditionally, even when
    // a deep link is about to win: a launch that went somewhere else has
    // answered the question of where this launch belongs, and leaving the
    // file behind would let it answer the *next* one too.
    const resumeUrl = takeResumeUrl();
    // Still needed when the link was not a room one (an OAuth callback that
    // launched the app, or no link at all) — openRoom creates the window
    // itself, so this must not make a second one.
    if (!mainWindow) createWindow(resumeUrl ?? undefined);

    // Keeps the shell current. The website updates itself by being loaded
    // fresh; this is for the code that ships inside the executable.
    initAutoUpdater(APP_URL, {
      onInstallRequested: saveResumeUrl,
      onAppImageMoved: (file) => refreshLinuxEntries(WINDOW_ICON, HIDDEN_ARG, file),
      isWindowShown: () => !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized(),
    });

    // The other half of the crash log (see recoverFromRendererCrash). A GPU
    // process that keeps dying can also leave the window blank, and Chromium
    // restarts it on its own, so writing it down is all there is to do.
    app.on("child-process-gone", (_event, details) => {
      if (details.reason === "clean-exit") return;
      logProcessCrash(
        `${details.type} gone: reason=${details.reason} exitCode=${details.exitCode}${details.name ? ` name=${details.name}` : ""}`
      );
      // What it came back on. A GPU process that keeps dying gets moved to
      // software for the rest of the run — compositing, video decode and
      // encode all on the CPU — which from outside reads as the app suddenly
      // using a lot of CPU after a while, with nothing in the page changed.
      // Read once the replacement has had time to start.
      if (details.type === "GPU") {
        setTimeout(() => {
          try {
            const status = app.getGPUFeatureStatus() as unknown as Record<string, string | undefined>;
            const keys = ["gpu_compositing", "rasterization", "video_decode", "video_encode", "webgl"];
            logProcessCrash(`GPU after restart: ${keys.map((key) => `${key}=${status[key] ?? "?"}`).join(" ")}`);
          } catch {
            // Nothing to add to the log, then.
          }
        }, GPU_STATUS_AFTER_CRASH_MS).unref?.();
      }
    });

    // The Dock icon. Closing the window only hides it, so there is nearly always
    // a window to bring back rather than one to create, and counting windows
    // made this do nothing: the app looked dead until it was quit from the menu.
    app.on("activate", () => {
      if (!mainWindow) createWindow();
      else focusMainWindow();
    });
  });

  // An update about to be applied. macOS closes the windows first and only then
  // says "before-quit", so the "close" handler hid the window instead and the
  // update never went in. Linux opens the new version while this one is still
  // leaving, and the new one gave way to it: neither was left running.
  nativeAutoUpdater.on("before-quit-for-update", () => {
    quitting = true;
    if (process.platform === "linux") app.releaseSingleInstanceLock();
  });

  const screenPen = createScreenPen({
    canHideFromViewers: captureProtectionLevel() === "full",
    onEvent: (name, value) => mainWindow?.webContents.send(IPC.screenPenEvent, { name, value }),
  });

  // Follows the shortcuts system-wide without taking them from other apps —
  // see electron/inputHook.ts. Whatever it cannot follow on this machine
  // still goes through globalShortcut below, as it always did.
  const inputHook = createInputHook({
    onAction: (action) => mainWindow?.webContents.send(IPC.shortcutsTriggered, action),
    onPushToTalk: (held) => {
      // Real key-up from the hook, so none of the repeat-inference below.
      if (held) {
        if (pttReleaseTimer) clearTimeout(pttReleaseTimer);
        pttReleaseTimer = null;
      }
      sendPushToTalk(held);
    },
    appFocused: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
  });

  // The last set the site sent, so the tray's hook switch can register them
  // again on the other path without waiting for the site to resend them.
  let currentShortcuts: Record<string, string> = {};
  onInputHookEnabledChange(() => {
    // The hook may have been holding push to talk down; the other path
    // starts from released.
    releasePushToTalk();
    updateGlobalShortcuts(currentShortcuts);
  });

  function updateGlobalShortcuts(shortcuts: Record<string, string>) {
    currentShortcuts = shortcuts;
    globalShortcut.unregisterAll();
    const hooked: Record<string, string> = {};
    for (const [action, accelerator] of Object.entries(shortcuts)) {
      if (!accelerator) continue;
      if (inputHook.canHandle(accelerator)) {
        hooked[action] = accelerator;
        continue;
      }
      // A mouse button is not an accelerator; without the hook it is only
      // followed by the page, while GoLive has focus.
      if (/(^|\+)Mouse\d+$/i.test(accelerator)) continue;
      try {
        globalShortcut.register(accelerator, () => {
          mainWindow?.webContents.send(IPC.shortcutsTriggered, action);
        });
      } catch {
        // Ignore accelerators not supported by OS
      }
    }
    inputHook.setActions(hooked);
    // unregisterAll above took push-to-talk's key down with everybody else's,
    // so it is put back here — the site sets the two independently and must
    // not have one of them silently clear the other.
    registerPushToTalk();
  }

  // ── Push to talk ───────────────────────────────────────────────────────
  //
  // Electron's globalShortcut answers "this key was pressed" and nothing
  // else: there is no key-up, and no way to ask whether a key is down right
  // now. What there *is*, on every platform we ship, is the OS repeating the
  // hotkey while it stays held. So the key going down is the first trigger,
  // and the key coming up is inferred from the repeats stopping.
  //
  // That inference costs a tail — the mic stays open for a fraction of a
  // second after the key is released — and the tail has to be longer than the
  // gap before the *first* repeat (Windows' default keyboard delay, up to
  // ~1s, typically 500ms) or every press would cut itself off mid-word. Once
  // repeats are actually arriving the gap between them is small, so the wait
  // drops to a much shorter one and the tail with it.
  //
  // The renderer narrows this further on its own: while GoLive has focus it
  // has real keyup events and uses those instead (see lib/pushToTalk.ts).
  // This path is for what only the shell can do — the key held inside a game,
  // with the window nowhere on screen.
  const PTT_FIRST_REPEAT_MS = 1100;
  const PTT_REPEAT_MS = 320;
  let pttAccelerator = "";
  let pttHeld = false;
  let pttRepeats = 0;
  let pttReleaseTimer: NodeJS.Timeout | null = null;

  function sendPushToTalk(held: boolean) {
    if (pttHeld === held) return;
    pttHeld = held;
    mainWindow?.webContents.send(IPC.pushToTalkState, held);
  }

  /** The key is up, or presumed up — always safe to call. */
  function releasePushToTalk() {
    if (pttReleaseTimer) {
      clearTimeout(pttReleaseTimer);
      pttReleaseTimer = null;
    }
    pttRepeats = 0;
    sendPushToTalk(false);
  }

  // The lock screen and sleep keep the keys to themselves: a push-to-talk key let go
  // of there never comes up here, and the microphone would stay open.
  function releaseHeldKeys() {
    inputHook.releaseHeld();
    releasePushToTalk();
  }

  function onPushToTalkPressed() {
    pttRepeats += 1;
    sendPushToTalk(true);
    if (pttReleaseTimer) clearTimeout(pttReleaseTimer);
    pttReleaseTimer = setTimeout(
      releasePushToTalk,
      pttRepeats > 1 ? PTT_REPEAT_MS : PTT_FIRST_REPEAT_MS
    );
  }

  function registerPushToTalk() {
    if (!pttAccelerator) {
      inputHook.setPushToTalk("");
      return;
    }
    if (inputHook.canHandle(pttAccelerator)) {
      inputHook.setPushToTalk(pttAccelerator);
      return;
    }
    inputHook.setPushToTalk("");
    if (/(^|\+)Mouse\d+$/i.test(pttAccelerator)) return;
    try {
      globalShortcut.register(pttAccelerator, onPushToTalkPressed);
    } catch {
      // Not an accelerator this OS accepts — the site keeps working, just
      // without the key.
    }
  }

  function setPushToTalkAccelerator(accelerator: string) {
    if (accelerator === pttAccelerator) return;
    // Whatever was held under the old key is not held under the new one, and
    // an unregistered key can never send its own release.
    releasePushToTalk();
    if (pttAccelerator) {
      try {
        globalShortcut.unregister(pttAccelerator);
      } catch {
        // Never registered in the first place.
      }
    }
    pttAccelerator = accelerator;
    registerPushToTalk();
  }

  // The helper is a child process holding an open audio client. Its own
  // stdin watchdog would end it once our pipes close, but doing it here
  // means it stops while WASAPI can still be shut down cleanly, rather than
  // during the process teardown that follows.
  app.on("will-quit", () => {
    coverWatch.stop();
    // Otherwise a quit while the phone is ringing leaves a frameless,
    // always-on-top window on screen with nothing behind it.
    closeCallWindow();
    stopSystemAudioCapture();
    stopNativeVideo();
    releasePushToTalk();
    screenPen.destroy();
    // Lets go of anything held and stops golive-input before the process goes.
    remoteControl.destroy();
    inputHook.stop();
    globalShortcut.unregisterAll();
    getDiscordRpc().disconnect();
  });

  // A real quit, from the tray menu or from the OS. Read by the window's
  // "close" handler, which otherwise turns every quit into a hide.
  app.on("before-quit", () => {
    quitting = true;
  });

  // Listened to so that Electron does not quit by itself. What ends the app is
  // the main window going away for real, decided in its own "closed" handler:
  // the ringing window and the notification come and go by themselves, and
  // must neither keep the app alive nor take it with them.
  app.on("window-all-closed", () => {});
}
