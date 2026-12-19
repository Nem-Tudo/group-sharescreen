// IPC channel names, shared between main and the two preloads.
//
// Kept in one file so a rename can never leave one side listening on a
// string the other stopped sending — an IPC channel is a stringly-typed
// contract and nothing else would catch the drift.

export const IPC = {
  /** renderer -> main: open an OAuth start URL in the system browser. */
  oauthStart: "golive:oauth:start",
  /** renderer -> main: give up on a pending login. */
  oauthCancel: "golive:oauth:cancel",
  /** renderer -> main: open an arbitrary URL in the default browser. */
  openExternal: "golive:open-external",
  /** main -> renderer: app metadata, resolved once at preload time. */
  appInfo: "golive:app-info",

  /**
   * main -> renderer: a shell update finished downloading and is sitting on
   * disk, ready to be applied. Payload is the version string.
   */
  updateReady: "golive:update:ready",
  /**
   * renderer -> main: the version already downloaded, or null. The push
   * above can (and usually does) fire while no page is listening — the site
   * reloads on every navigation, and the download lands 45s after launch —
   * so the button needs a way to ask rather than only being told.
   */
  updatePending: "golive:update:pending",
  /** renderer -> main: quit and apply the downloaded update now. */
  updateInstall: "golive:update:install",
  /**
   * renderer -> main: check GitHub for a release right now, instead of
   * waiting for the next scheduled poll. Sent when the site relays the
   * admin panel's "lançar atualização" broadcast.
   */
  updateCheck: "golive:update:check",
  /**
   * renderer -> main (invoke): apply the downloaded update now, *unattended* —
   * nobody is at the machine (see the site's IdleAutoUpdate). Resolves false
   * without doing anything when it could not be done quietly: nothing
   * downloaded, or an install that would need a visible installer (elevation,
   * or an earlier silent attempt that did not take). Comes back hidden in the
   * tray if the window was hidden.
   */
  updateInstallIdle: "golive:update:install-idle",
  /** renderer -> main (invoke): seconds since the last keyboard/mouse input anywhere on the system. */
  systemIdle: "golive:system:idle",

  /** picker -> main: the sources to show, and the state of the audio switch. */
  pickerList: "golive:picker:list",
  /**
   * picker -> main: the applications that currently have sound, for the
   * per-app mute panel.
   *
   * Separate from pickerList, and asked for only when that panel is opened,
   * because it is not free: it enumerates the machine's audio sessions and
   * reads an icon out of every executable it finds. Paying that on every
   * picker open would delay the window everyone sees for a panel almost
   * nobody opens.
   */
  pickerAudioApps: "golive:picker:audio-apps",
  /**
   * picker -> main: the applications that are open, for the "hide these
   * windows" panel. Asked for when that panel is opened, and separate from
   * pickerList for the same reason pickerAudioApps is — it reads an icon out
   * of every executable it finds.
   */
  pickerHiddenApps: "golive:picker:hidden-apps",
  /** picker -> main: the user's choice (see PickerChoice), or null to cancel. */
  pickerChoose: "golive:picker:choose",

  /**
   * renderer -> main: begin capturing system audio with GoLive's own output
   * left out of it (see electron/systemAudio.ts). Answers whether it
   * actually started — false means the renderer should ask getDisplayMedia
   * for audio the ordinary way instead.
   *
   * Deliberately called *before* getDisplayMedia rather than after: a
   * capture already running is exactly how the display-media handler knows
   * not to attach Electron's own loopback track to the same share.
   */
  systemAudioStart: "golive:system-audio:start",
  /** renderer -> main: stop the capture started above. */
  systemAudioStop: "golive:system-audio:stop",
  /** main -> renderer: one chunk of PCM, in SYSTEM_AUDIO_FORMAT. */
  systemAudioData: "golive:system-audio:data",
  /**
   * main -> renderer: the helper exited on its own (a device was
   * invalidated, or it crashed). No more chunks are coming.
   */
  systemAudioEnded: "golive:system-audio:ended",

  /**
   * renderer -> main: whether this machine can capture and encode a share on
   * the GPU (see electron/nativeVideo.ts). Answers a NativeVideoProbe.
   */
  nativeVideoProbe: "golive:native-video:probe",
  /**
   * renderer -> main: whether a share from this page would be captured by the
   * helper at all — the experiment is on, and the person has not switched the
   * GPU capture off.
   *
   * Sent because the picker has to decide, before any of that has happened,
   * whether to offer "hide these windows". Covering a window is something
   * only the helper can do; on Chromium's own capture the panel would be a
   * privacy promise the share does not keep, which is the one kind of broken
   * control worth going out of the way to avoid.
   */
  nativeVideoIntent: "golive:native-video:intent",
  /**
   * renderer -> main: start the GPU capture on the surface the last
   * getDisplayMedia was answered with. Answers a NativeVideoStartResult.
   */
  nativeVideoStart: "golive:native-video:start",
  /** renderer -> main: a new bitrate, or a keyframe request. */
  nativeVideoControl: "golive:native-video:control",
  /** renderer -> main: stop the capture started above. */
  nativeVideoStop: "golive:native-video:stop",
  /** main -> renderer: one encoded frame: (NativeFrameMeta, Uint8Array). */
  nativeVideoFrame: "golive:native-video:frame",
  /**
   * main -> renderer: the MessagePort the frames arrive on instead, when the
   * page asked for one. Passed on to the page's window, whose worker reads it
   * directly: the page's main thread can be busy without the picture noticing.
   */
  nativeVideoFramePort: "golive:native-video:frame-port",
  /**
   * main -> renderer: the capture ended on its own. "target-gone" when the
   * window or monitor went away, "failed" for anything else.
   */
  nativeVideoEnded: "golive:native-video:ended",

  /**
   * renderer -> main: this installation's id (see the site's
   * lib/installId.ts), so main can drop it somewhere the *uninstaller* can
   * read it — the renderer keeps it in localStorage, which NSIS has no way
   * to open (it is a LevelDB directory, not a file).
   *
   * The only reason this crosses the bridge at all. Nothing in the shell
   * reads the value otherwise.
   */
  installIdReport: "golive:install-id:report",

  /**
   * renderer -> main: read the background settings — whether the shell keeps
   * running in the tray after the window is closed, and whether it starts
   * with the system.
   *
   * The two together are the desktop's *entire* answer to "the ring has to
   * arrive with the app closed": Electron has no push service, so there is
   * nothing anybody can send to a desktop app that is not running. What there
   * can be is an app that is still running — quietly, in the tray, with its
   * socket open — which is the same thing every other desktop chat app does
   * and for the same reason.
   */
  backgroundGet: "golive:background:get",
  /** renderer -> main: change one of those settings. */
  backgroundSet: "golive:background:set",
  /**
   * renderer -> main: somebody is calling, or has stopped calling.
   *
   * Carries who is calling (see CallRingingInfo) rather than a bare boolean,
   * because the shell now has to be able to *draw* the call: when the window
   * is closed to the tray, throwing the whole app back on screen to answer one
   * question is the wrong answer, so main opens a small window with just the
   * ring in it (see call-overlay.html). It cannot do that without a name and a
   * face.
   *
   * Null the moment the call is over — a window left ringing about a call that
   * already ended is worse than one that never opened.
   */
  callRinging: "golive:call:ringing",
  /** renderer -> main: the call's taskbar buttons (Windows). Null without a call. */
  callControlsSet: "golive:call:controls-set",
  /** main -> renderer: one of those buttons was pressed. */
  callControlPressed: "golive:call:control-pressed",
  /** overlay -> main: what to show. Asked for once, as the window opens. */
  callOverlayData: "golive:call:overlay-data",
  /**
   * main -> overlay: show somebody else instead.
   *
   * The window is opened once and reused, so without this a second caller
   * arriving while the first is still ringing left the window showing the
   * first person's name over buttons that answered the second one's call —
   * answering the wrong person, silently.
   */
  callOverlayUpdate: "golive:call:overlay-update",
  /** overlay -> main: the button that was pressed, and any typed reason. */
  callOverlayChoose: "golive:call:overlay-choose",
  /**
   * main -> renderer: act on what was pressed in that small window.
   *
   * The overlay itself does nothing: it has no session, no token and no socket,
   * and giving it any of those would mean a second copy of the sign-in state
   * living in the shell. It reports a button press, and the page — which is
   * still running behind the hidden window, holding the connection it has held
   * all along — does the actual accepting or refusing.
   */
  callAction: "golive:call:action",

  /**
   * renderer -> main: show a notification in the shell's own window, in the
   * bottom-right corner of the primary monitor, instead of a system toast.
   *
   * Only ever sent by the one connection of the account that is meant to make
   * the noise (see the API's electAlertTarget) — which, whenever this app is
   * running, is this app. See toast.html.
   */
  toastShow: "golive:toast:show",
  /** toast -> main: what to show. Asked for once, as the window opens. */
  toastData: "golive:toast:data",
  /** main -> toast: show this one instead — a newer notification replaces the one up. */
  toastUpdate: "golive:toast:update",
  /** toast -> main: it was clicked, or it went away on its own / was closed. */
  toastAction: "golive:toast:action",
  /**
   * main -> renderer: the notification with this id was clicked. The page
   * runs whatever the notification was about (opening the conversation, the
   * group room) — the shell has already brought the window up by then.
   */
  toastClick: "golive:toast:click",

  /**
   * renderer -> main: when the bell's newest unread notification arrived (ms
   * since epoch), or 0 for none. A number and nothing else — the shell only
   * needs to tell a notification it has not flashed for from one the window
   * was already open on, not what the notifications say.
   */
  unreadNotifications: "golive:notifications:unread",

  /**
   * main -> renderer: whether the main window is out of sight — minimised or
   * closed to the tray. A boolean, sent on every change.
   *
   * The page cannot work this out for itself here, which is the only reason
   * this exists: backgroundThrottling is off (see main.ts's webPreferences),
   * and Electron ties the Page Visibility API to that same switch, so
   * `document.visibilityState` stays "visible" through a minimise or a hide.
   * Without this the app reports itself as in front forever, and the presence
   * dot of everybody on it stays green.
   */
  windowBackground: "golive:window:background",
  /**
   * main -> renderer: the machine just woke from sleep. The page's own
   * "online"/"visibilitychange" cannot say so here (background throttling is
   * off, so visibility never changes), and a signaling socket that slept
   * through the suspend reads OPEN while being dead.
   */
  powerResume: "golive:power:resume",
  /**
   * renderer -> main: the same thing, asked for. A page that just loaded — the
   * site reloads on navigation, and a start at login loads it behind a hidden
   * window — has missed every change pushed so far.
   */
  windowBackgroundGet: "golive:window:background-get",

  /**
   * renderer -> main: whether to watch for the window being hidden behind
   * another application's (experiment "desktop-cover-hide", see
   * windowCover.ts). A boolean; the shell answers with windowCovered.
   */
  windowCoverWatch: "golive:window:cover-watch",
  /**
   * main -> renderer: whether the window is hidden behind another one right
   * now. Sent on every change while watched, and once when watching starts.
   * Kept apart from windowBackground on purpose: that one also decides where a
   * call rings (see PushRegistrar), and a window behind a game is still the
   * desktop somebody is sitting at.
   */
  windowCovered: "golive:window:covered",

  /** renderer -> main: register or update global shortcuts map. */
  shortcutsSet: "golive:shortcuts:set",
  /** main -> renderer: a registered global shortcut fired. */
  shortcutsTriggered: "golive:shortcuts:triggered",
  /**
   * renderer -> main: the push-to-talk key, as an accelerator ("" turns it
   * off). Kept apart from shortcutsSet because this one is not an action that
   * fires: it is a key whose *held* state the site follows.
   */
  pushToTalkSet: "golive:ptt:set",
  /**
   * renderer -> main: keep the main window out of screenshots and screen
   * recorders (true), or stop (false). Answers whether the OS took it. See
   * the site's lib/captureProtection.ts, which counts who is asking.
   */
  captureProtectionSet: "golive:capture-protection:set",
  /** main -> renderer: the push-to-talk key went down (true) or came up (false). */
  pushToTalkState: "golive:ptt:state",
  /**
   * renderer -> main: the next getDisplayMedia should reuse the last shared
   * source instead of opening the picker.
   *
   * Answers whether there is one to reuse, so the caller knows whether the
   * share it is about to start will be silent or will still put a window on
   * screen. A one-shot: main clears it on the first request that reads it.
   */
  shareUseSaved: "golive:share:use-saved",
  /**
   * renderer -> main: the category of the window being shared now (see
   * lib/shareInterest.ts), or null. Only the category: the window's title
   * never crosses to the page.
   */
  shareInterest: "golive:share:interest",
  /**
   * renderer -> main: experiment "elevated-window-share" on or off — whether
   * a window of an elevated program in full screen may be offered as its
   * monitor instead (see elevatedWindow.ts).
   */
  elevatedWindowShareSet: "golive:share:elevated-window-set",
  /**
   * renderer -> main, invoke: what was learned about the window of the share
   * that just settled, taken once (WindowShareReport), or null.
   */
  windowShareReport: "golive:share:window-report",

  // ── Desenhar na tela (see screenPen.ts) ────────────────────────────────
  /** renderer -> main: the feature on or off for this person, and its words. */
  screenPenConfigure: "golive:screen-pen:configure",
  /** renderer -> main: one of the three shortcuts was pressed. */
  screenPenAction: "golive:screen-pen:action",
  /** main -> renderer: something happened, for the usage stats. */
  screenPenEvent: "golive:screen-pen:event",
  /** pen windows -> main: what to draw with and where things stand. Asked for once, as each opens. */
  screenPenState: "golive:screen-pen:state",
  /** main -> pen windows: the state changed. */
  screenPenUpdate: "golive:screen-pen:update",
  /** toolbar -> main: a new pen, colour or size; or "stop drawing", "undo"… */
  screenPenCommand: "golive:screen-pen:command",
  /** main -> canvas: undo / redo / clear, pressed on the toolbar. */
  screenPenCanvasCommand: "golive:screen-pen:canvas-command",
  /** canvas -> main: how many marks it holds and whether undo/redo apply. */
  screenPenCanvasInfo: "golive:screen-pen:canvas-info",

  // ── Controle remoto (see remoteControl.ts) ─────────────────────────────
  /**
   * renderer -> main (invoke): somebody in the room wants to control this
   * computer, or this person wants to hand it over. Main asks in a window of
   * its own and answers with RemoteControlConsent. The page can only ask: the
   * yes is a click in that window, never something the page can say.
   */
  remoteControlRequest: "golive:remote-control:request",
  /** renderer -> main: a batch of RemoteControlInput from the person controlling. */
  remoteControlInput: "golive:remote-control:input",
  /** renderer -> main: hold the input (true) while the connection is down, or resume. */
  remoteControlPause: "golive:remote-control:pause",
  /** renderer -> main: the session is over. */
  remoteControlStop: "golive:remote-control:stop",
  /**
   * renderer -> main: this page is *controlling* someone else's computer and
   * its surface has the keyboard (true), or no longer (false). While true and
   * GoLive is in front, the Windows key, Alt+Tab and the like are kept from
   * this computer and come back as RemoteControlEvent "key".
   */
  remoteControlGrab: "golive:remote-control:grab",
  /**
   * renderer -> main: text the person controlling copied, to put on this
   * computer's clipboard — only while the session allows the clipboard.
   */
  remoteControlClipboard: "golive:remote-control:clipboard",
  /**
   * renderer -> main (invoke): this computer's clipboard text, for a paste
   * into the computer being controlled. Answered only while the page's
   * remote control surface has the keyboard (see IPC.remoteControlGrab);
   * null otherwise. The app refuses pages the general clipboard-read
   * permission, and this is not that.
   */
  remoteControlReadClipboard: "golive:remote-control:read-clipboard",
  /** main -> renderer: RemoteControlEvent. */
  remoteControlEvent: "golive:remote-control:event",
  /** consent/banner window -> main (invoke): what to show. */
  remoteControlWindowData: "golive:remote-control:window-data",
  /** consent/banner window -> main: the button that was pressed. */
  remoteControlWindowChoose: "golive:remote-control:window-choose",
  /**
   * renderer -> main (invoke): start (true) or stop (false) capturing this
   * computer's sound for the person controlling it. Started only while the
   * session allows it (the prompt's "Ouvir o som do computador", the banner);
   * the PCM arrives on IPC.systemAudioData like a share's. Resolves whether it
   * is running.
   */
  remoteControlSound: "golive:remote-control:sound",

  // ─── Discord Rich Presence ──────────────────────────────────────────────────
  /** renderer -> main: update Discord Rich Presence state. */
  discordRpcUpdate: "golive:discord-rpc:update",
  /** renderer -> main: clear Discord Rich Presence. */
  discordRpcClear: "golive:discord-rpc:clear",
  /** renderer -> main: configure Discord RPC. */
  discordRpcConfigure: "golive:discord-rpc:configure",
  /** main -> renderer: Discord accepted the connection. */
  discordRpcReady: "golive:discord-rpc:ready",
} as const;

export type ScreenPenTool = "pen" | "highlighter" | "arrow" | "rect" | "ellipse" | "text" | "eraser";
export const SCREEN_PEN_TOOLS: ScreenPenTool[] = ["pen", "highlighter", "arrow", "rect", "ellipse", "text", "eraser"];
export const SCREEN_PEN_COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7", "#ffffff", "#111111"];
export const SCREEN_PEN_SIZES = [3, 6, 12];

/** The three shortcuts. */
export type ScreenPenAction = "screenPenDraw" | "screenPenShow" | "screenPenViewers";

/** What the pen windows draw from — the same object for the canvas and the toolbar. */
export interface ScreenPenState {
  /** The canvas takes the mouse and the toolbar is up. */
  drawing: boolean;
  /** The marks are on screen at all. */
  visible: boolean;
  /** Kept out of the screen share (and every other capture). */
  hiddenFromViewers: boolean;
  /** Whether this OS can keep a window out of a capture at all. */
  canHideFromViewers: boolean;
  tool: ScreenPenTool;
  color: string;
  size: number;
  /** Set on the canvas window only: whether it is the one being drawn on. */
  active?: boolean;
  /** Whether undo / redo / clear have anything to act on, on the canvas being drawn on. */
  canUndo: boolean;
  canRedo: boolean;
  hasMarks: boolean;
  labels: Record<string, string>;
}

export type ScreenPenCommand =
  | { type: "tool"; tool: ScreenPenTool }
  | { type: "color"; color: string }
  | { type: "size"; size: number }
  | { type: "undo" | "redo" | "clear" | "stop" | "toggleViewers" };

export interface ScreenPenCanvasInfo {
  marks: number;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * The wire format of the PCM on `systemAudioData`, shared so the native
 * helper, the shell and the web app's AudioWorklet cannot drift apart on it.
 * Interleaved little-endian signed 16-bit — which is what a Buffer from the
 * helper already is, and one multiply away from what Web Audio wants.
 *
 * Fixed rather than negotiated because process loopback is not tied to an
 * audio endpoint: the capture asks the audio engine for this format and gets
 * it, instead of having to accept whatever a device's mix format happens to
 * be.
 */
export const SYSTEM_AUDIO_FORMAT = {
  sampleRate: 48000,
  channels: 2,
  bitsPerSample: 16,
} as const;

/** Who is calling, as the small ringing window needs to draw them. */
export interface CallRingingInfo {
  /** The call id, echoed back with the choice so a stale window cannot answer. */
  id: string;
  name: string;
  avatarUrl: string | null;
}

/**
 * Everything the ringing window needs to draw itself.
 *
 * The logo rides along rather than being loaded from disk by the window
 * itself: that window is a local file under a strict CSP with no `file:`
 * image source, and handing it a data URL keeps it that way. Read once by
 * main from the same icon the tray uses.
 */
export interface CallOverlayData {
  call: CallRingingInfo;
  /** The GoLive mark as a data URL, or null if the icon could not be read. */
  logo: string | null;
}

/** One notification, as the corner window draws it. */
export interface ToastInfo {
  /** Echoed back on a click, so the page knows which notification it was. */
  id: string;
  title: string;
  body: string;
  /** A face or a group icon (https, or our own origin), or null for the GoLive mark. */
  icon: string | null;
}

/** Everything the corner window needs to draw itself. */
export interface ToastWindowData {
  toast: ToastInfo;
  /** The GoLive mark as a data URL — same reasoning as CallOverlayData.logo. */
  logo: string | null;
  /**
   * The window was hidden, kept from an earlier notification (see main's
   * hideToastWindow): play the entrance, not the "replaced" nudge.
   */
  fresh?: boolean;
}

/** What happened to the notification on screen. */
export interface ToastAction {
  action: "click" | "dismiss";
  /** Which one — a click on one already replaced must not open the newer one's target. */
  id: string;
}

/** What was pressed in that window. */
export interface CallOverlayChoice {
  action: "accept" | "decline";
  /** The typed refusal, when there was one. Never present on "accept". */
  reason?: string;
}

/**
 * The background settings, as the tray and the website both see them.
 *
 * `supported` is false where the platform has no login-item concept Electron
 * can drive, and the website hides the switch rather than offering one that
 * silently does nothing.
 */
export interface BackgroundSettings {
  /** Closing the window leaves the app running in the tray. */
  runInBackground: boolean;
  /** The app starts with the system, hidden. */
  openAtLogin: boolean;
  supported: boolean;
}

// Prefix of the argv entry main.ts injects via `additionalArguments` to hand
// the app version to the sandboxed preload — see preload.ts's readVersion.
export const VERSION_ARG = "--golive-version=";

// Present in the same argv when this machine can capture system audio with
// GoLive's own output excluded (Windows 11 or later, helper binary present —
// see systemAudio.ts's isSystemAudioExclusionSupported). The preload uses it
// to decide whether to expose the `systemAudio` half of the bridge at all,
// so the website's feature check is "does this function exist" rather than a
// round trip it would have to make before every share.
export const SYSTEM_AUDIO_ARG = "--golive-system-audio-exclusion";

// Present when the GPU capture helper shipped with this build (see
// nativeVideo.ts). Whether the machine can actually run it is a separate
// question, answered by the probe.
export const NATIVE_VIDEO_ARG = "--golive-native-video";

// Present when remote control can run here: Windows, with golive-input.exe
// shipped (see remoteControl.ts). The preload exposes `remoteControl` only
// then, so the site's check is "does the function exist".
export const REMOTE_CONTROL_ARG = "--golive-remote-control";

/**
 * How well this machine can keep the window out of captures: "full" or
 * "partial" (see captureProtectionLevel in main.ts). Absent where it cannot
 * at all, and then the preload exposes no captureProtection bridge.
 */
export const CAPTURE_PROTECTION_ARG = "--golive-capture-protection=";

export interface NativeVideoStartOptions {
  maxWidth: number;
  maxHeight: number;
  fps: number;
  bitrateKbps: number;
  cursor?: boolean;
  /**
   * How a monitor is captured: Desktop Duplication (no frame around the
   * screen) or Windows Graphics Capture. Windows always use the latter.
   */
  captureMethod?: NativeVideoCaptureMethod;
  /** Deliver the frames over a MessagePort (see IPC.nativeVideoFramePort). */
  framePort?: boolean;
}

export type NativeVideoCaptureMethod = "duplication" | "wgc";

export type NativeVideoStartResult =
  | {
      ok: true;
      width: number;
      height: number;
      encoder: string;
      /**
       * How many applications this capture is covering, and whether the panel
       * that chooses them was opened on the way here. Reported back because
       * the usage statistics live on the website (trackFeatureEvent) and the
       * picker that collected this is a shell window with no way to reach
       * them.
       */
      hidden?: { count: number; panelOpened: boolean };
    }
  | {
      ok: false;
      reason: "unsupported" | "no-source" | "timeout" | "no-frames" | "failed";
      /** The helper's last diagnostic lines, for the page's console. */
      detail?: string;
    };

/** What the picker window renders for each capturable surface. */
export interface PickerSource {
  id: string;
  name: string;
  /** PNG data URL of the live thumbnail. */
  thumbnail: string;
  /** Screens are listed before windows and labelled differently. */
  kind: "screen" | "window";
  /** App icon, when the OS provides one (windows only). */
  appIcon: string | null;
}

/** One row of the picker's "do not share sound from these apps" panel. */
export interface PickerAudioApp {
  /** Lower-cased executable file name — what the mute list is written in. */
  key: string;
  /** What the vendor calls it ("Discord"), or the file name as a fallback. */
  name: string;
  /** PNG data URL of the executable's icon, when one could be read. */
  icon: string | null;
  /** Whether its sound is currently left out of a share. */
  muted: boolean;
  /**
   * GoLive itself: shown muted and not switchable. Its exclusion is what
   * stops the room from hearing its own voices come back through the share,
   * so it is a fact about how the capture works rather than a preference —
   * and a switch that pretended otherwise would be one that breaks the call.
   */
  locked: boolean;
}

/** One row of the picker's "hide these windows" panel. */
export interface PickerHiddenApp {
  /** Lower-cased executable file name — what the hidden list is written in. */
  key: string;
  /** What the vendor calls it ("WhatsApp"), or the file name as a fallback. */
  name: string;
  /** PNG data URL of the executable's icon, when one could be read. */
  icon: string | null;
  /** Whether its windows are currently painted over in a share. */
  hidden: boolean;
}

/** Everything the picker window needs to draw itself. */
export interface PickerData {
  sources: PickerSource[];
  /**
   * The source id to open pre-selected — the last one shared, resolved
   * against this very list, or null when there is nothing remembered or it is
   * no longer on screen.
   *
   * Resolved in main rather than sent as "whatever was saved", because a
   * saved id can be stale (a window's id is rebuilt from its OS handle every
   * launch) and the picker has no way to tell a stale id from an absent one.
   * What arrives here is always something in `sources`.
   */
  selectedId: string | null;
  audio: {
    /**
     * Whether a share on this machine can carry system audio at all. False
     * on macOS and Linux, where Electron has no loopback capture and there
     * is no equivalent without a virtual audio device — the whole audio row
     * is hidden rather than shown as a switch that does nothing.
     */
    supported: boolean;
    /**
     * Whether individual applications can be left out. Needs the native
     * helper; without it the only choice on offer is all of the sound or
     * none of it, so the gear is hidden and the checkbox stays.
     */
    perApp: boolean;
    /** The "Compartilhar som da tela" checkbox. */
    enabled: boolean;
  };
  video: {
    /**
     * Whether windows can be kept out of the picture at all.
     *
     * True only when a share from this machine is actually going to be
     * captured by the helper: it can run here (the probe) and the page said
     * it means to use it (IPC.nativeVideoIntent). Chromium's own capture has
     * no way to cover anything, so anywhere else the control is not drawn —
     * a checkbox that says a window will not be shared had better be right.
     */
    supported: boolean;
    /** How many applications are hidden already, for the button's badge. */
    hiddenCount: number;
  };
}

/** What the picker sends back when the user confirms. */
export interface PickerChoice {
  /** The chosen source id, or null for a cancellation. */
  id: string | null;
  /**
   * The audio settings as they stood on confirm. Absent on a cancellation:
   * dismissing the picker calls the whole share off, including any change
   * made to these while it was open.
   */
  audio?: {
    enabled: boolean;
    /**
     * Lower-cased executable file names. Never includes GoLive's own, whose
     * exclusion is not a setting.
     *
     * Absent when the user never opened the settings panel, which is not the
     * same as an empty list and must not be read as one: the panel is where
     * the picker *learns* what is muted, so before it has been opened the
     * window genuinely does not know, and main keeps what it had saved.
     * Sending [] instead would un-mute everything for everybody who shares
     * without opening the panel — which is almost everybody.
     */
    muted?: string[];
    /**
     * Every application the panel actually showed — which is only the ones
     * open at the time.
     *
     * Sent alongside `muted` because the panel is a view of part of the
     * setting, not all of it: an application that was muted and has since
     * been closed is not on screen to stay ticked, and replacing the saved
     * list with what the panel could see would silently forget it. main
     * changes only the keys named here.
     */
    listed?: string[];
  };
  /**
   * The windows to keep out of the picture, as they stood on confirm. Absent
   * on a cancellation, and `apps` is absent until the panel has been opened
   * — the same distinction the audio half makes, for the same reason.
   */
  hidden?: {
    /** Lower-cased executable file names. */
    apps?: string[];
    /** Every application the panel showed, which is only the ones open. */
    listed?: string[];
    /**
     * Whether the panel was opened at all. The page counts that separately
     * from going through with it: "people find this" and "people use this"
     * are different questions and the first one is how you tell a feature
     * nobody wants from one nobody can find.
     */
    opened?: boolean;
  };
}

// ─── Controle remoto ─────────────────────────────────────────────────────────

/** The languages the consent window and the banner are written in. */
export type RemoteControlLang = "pt" | "en" | "es";

export interface RemoteControlRequestInfo {
  /**
   * "request": they asked to control. "offer": this person is handing control
   * to them. Same window, different sentence — and the same click needed.
   */
  kind: "request" | "offer";
  name: string;
  handle?: string;
  /** https only; anything else is dropped. */
  avatar?: string;
  lang: RemoteControlLang;
  /**
   * The name follows the pointer on this screen while they move it (the
   * "remote-control-label" experiment; see golive-input's --label).
   */
  cursorLabel?: boolean;
  /**
   * The room offers "Ouvir o som do computador" (the "remote-control-sound"
   * experiment): the prompt shows its box, the banner its switch.
   */
  sound?: boolean;
}

/**
 * What the person being controlled lets through, chosen in the consent window
 * (and remembered there as the next time's defaults). mouse, keyboard and
 * clipboard can also be changed during the session, from the banner.
 */
export interface RemoteControlPermissions {
  mouse: boolean;
  keyboard: boolean;
  /** Copying and pasting text between the two computers, both ways. */
  clipboard: boolean;
  /** GoLive's own ordinary windows may be controlled too (golive-input --allow-app). */
  app: boolean;
  /** Windows is locked when the session ends, however it ends. */
  lockOnEnd: boolean;
  /** The person controlling may hear this computer's sound. */
  sound: boolean;
}

/** The part of the permissions the page and the other side need to know. */
export interface RemoteControlLivePermissions {
  mouse: boolean;
  keyboard: boolean;
  clipboard: boolean;
  sound: boolean;
}

export type RemoteControlConsent =
  | { ok: true; perms: RemoteControlLivePermissions }
  | {
      ok: false;
      reason: "declined" | "timeout" | "busy" | "no-source" | "unsupported" | "failed";
      /** A no that also stops this person asking: for an hour, or for good. */
      block?: "hour" | "forever";
    };

/**
 * One input event, as the page hands it over. Coordinates are 0..65535 across
 * the shared picture. Keys travel as KeyboardEvent.code; main turns them into
 * scan codes with a closed table (remoteControlKeys.ts) and drops the rest.
 */
export type RemoteControlInput =
  | { t: "m"; x: number; y: number }
  | { t: "b"; b: number; d: boolean; x: number; y: number }
  | { t: "w"; dx: number; dy: number }
  | { t: "k"; c: string; d: boolean }
  /** "Modo jogo": the mouse moved by this much, wherever the pointer is. */
  | { t: "d"; dx: number; dy: number }
  /** "Modo jogo": a button pressed or let go where the pointer already is. */
  | { t: "c"; b: number; d: boolean };

export type RemoteControlEndReason =
  | "page"
  | "banner"
  | "tray"
  | "hotkey"
  | "gone"
  | "helper"
  | "idle"
  | "navigated"
  | "source-changed";

export type RemoteControlEvent =
  | { type: "ended"; reason: RemoteControlEndReason }
  /** The person at the computer moved the mouse or typed; remote input paused for a moment. */
  | { type: "local" }
  /** A click or key was dropped, and why. */
  | { type: "blocked"; why: "golive" | "covered" | "elevated" }
  /** What is under the pointer now — "ok", or why a click there would be dropped. */
  | { type: "zone"; zone: RemoteControlZone }
  /** The pointer's shape changed, as a CSS cursor name (REMOTE_CONTROL_CURSORS). */
  | { type: "cursor"; shape: RemoteControlCursor }
  /** Controlling side: a system shortcut key kept from this computer (see IPC.remoteControlGrab). */
  | { type: "key"; code: string; down: boolean }
  /** The banner changed what is allowed, during the session. */
  | { type: "perms"; perms: RemoteControlLivePermissions }
  /** Text copied on this computer during a session that allows the clipboard. */
  | { type: "clipboard"; text: string }
  /** A session asked for the name beside the pointer: whether it could be shown. */
  | { type: "label"; shown: boolean };

export const REMOTE_CONTROL_ZONES = ["ok", "golive", "covered", "elevated"] as const;
export type RemoteControlZone = (typeof REMOTE_CONTROL_ZONES)[number];

/** The pointer shapes golive-input reports — the same list, in the same order, as lib/remoteControlWire's CURSORS. */
export const REMOTE_CONTROL_CURSORS = [
  "default",
  "text",
  "pointer",
  "wait",
  "progress",
  "crosshair",
  "ew-resize",
  "ns-resize",
  "nwse-resize",
  "nesw-resize",
  "move",
  "not-allowed",
  "help",
  "none",
] as const;
export type RemoteControlCursor = (typeof REMOTE_CONTROL_CURSORS)[number];

/** What the consent window and the banner draw from. */
export interface RemoteControlWindowData {
  mode: "consent" | "banner";
  kind: RemoteControlRequestInfo["kind"];
  name: string;
  handle: string | null;
  avatar: string | null;
  lang: RemoteControlLang;
  /** Seconds the consent window waits before answering "no" by itself. */
  timeoutSeconds: number;
  /** The GoLive mark, as a data URL (see main's overlayLogo). */
  logo: string | null;
  /** The prompt: the boxes as last chosen. The banner: what is allowed now. */
  perms: RemoteControlPermissions;
  /** Whether "Ouvir o som do computador" is offered (RemoteControlRequestInfo.sound). */
  soundOption: boolean;
}
