// Screen capture encoded on the GPU — the shell's half.
//
// The share's picker, and the getDisplayMedia call behind it, stay exactly as
// they are: the person picks a screen or a window the usual way. What changes
// is who captures it afterwards. When the page asks (see
// lib/nativeVideoCapture.ts), this starts golive-videocap on the surface that
// was just picked, and forwards the H.264 it writes to the page, which puts it
// on the wire in place of Chromium's own capture. Why that is worth a helper
// process is at the top of electron/native/src/videocap.cpp.
//
// An experiment: the page only asks when the "native-video-capture" feature
// is on for this person, and every way this can fail sends the share back to
// Chromium's capture rather than ending it.

import { app, MessageChannelMain, screen, type DesktopCapturerSource, type MessagePortMain, type WebContents } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { NativeFrameReader } from "../lib/nativeVideoFrames";
import { IPC, type NativeVideoStartOptions, type NativeVideoStartResult } from "./channels";
import { getHiddenWindowSettings } from "./videoSettings";

const HELPER = "golive-videocap.exe";
// What is written across a window kept out of the share (see HiddenWindows in
// videocap.cpp; the wordmark under it is drawn from the helper's own
// resources). Sent on the command line rather than compiled in, so the one
// place this text exists is here, in the shell, with the rest of the app's
// Portuguese.
const HIDDEN_LABEL = "Oculto pelo usuário";
const READY_TIMEOUT_MS = 6000;
// How long after READY the first encoded frame may take. READY means the
// capture and the encoder are set up, not that the encoder produces anything
// — an encoder that accepts its configuration and then never outputs a frame
// is a real failure, and without this wait it left a share with nothing in it.
const FIRST_FRAME_TIMEOUT_MS = 5000;
const PROBE_TIMEOUT_MS = 10000;
const EXIT_UNSUPPORTED = 3;
const EXIT_TARGET_GONE = 4;

function helperPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, HELPER)
    : path.join(__dirname, "..", "native", "bin", HELPER);
}

/** Whether it is worth asking at all: Windows, with the helper shipped. */
export function isNativeVideoAvailable(): boolean {
  return process.platform === "win32" && existsSync(helperPath());
}

// ---------------------------------------------------------------------------
// Probe

export interface NativeVideoProbe {
  supported: boolean;
  encoder: string | null;
}

let probe: Promise<NativeVideoProbe> | null = null;

/**
 * Whether this machine has Graphics Capture and a hardware H.264 encoder.
 * Asked once per run: neither changes while the app is open, and the answer
 * costs a process start.
 */
export function probeNativeVideo(): Promise<NativeVideoProbe> {
  if (probe) return probe;
  probe = new Promise<NativeVideoProbe>((resolve) => {
    if (!isNativeVideoAvailable()) {
      resolve({ supported: false, encoder: null });
      return;
    }
    let output = "";
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(helperPath(), ["--probe"], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch {
      resolve({ supported: false, encoder: null });
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      resolve({ supported: false, encoder: null });
    }, PROBE_TIMEOUT_MS);
    timer.unref?.();
    child.stdout.on("data", (data: Buffer) => {
      output += data.toString();
    });
    child.stderr.on("data", () => {});
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ supported: false, encoder: null });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      const line = output.split(/\r?\n/).find((l) => l.startsWith("OK "));
      resolve(code === 0 && line ? { supported: true, encoder: line.slice(3).trim() } : { supported: false, encoder: null });
    });
    child.stdin.end();
  });
  return probe;
}

// ---------------------------------------------------------------------------
// Whether the page is going to use this at all

// Set by the renderer (see IPC.nativeVideoIntent), and read by the picker,
// which has to decide whether to offer "não mostrar estas janelas" *before*
// any share has started. False until the page says otherwise: on Chromium's
// own capture nothing can be covered, and a panel that promised otherwise
// would be worse than no panel at all.
let nativeWanted = false;

export function setNativeVideoIntent(wanted: boolean): void {
  nativeWanted = wanted;
}

export function willUseNativeVideo(): boolean {
  return nativeWanted;
}

// Whether the hide panel was opened on the way to the share that is about to
// start. Handed to the page with the start result and cleared there: it is a
// fact about one trip through the picker, and reporting it again on the next
// share would count one person's curiosity twice.
let hiddenPanelOpened = false;

export function rememberHiddenPanelOpened(opened: boolean): void {
  hiddenPanelOpened = opened;
}

// ---------------------------------------------------------------------------
// Which surface

let lastSource: { id: string; displayId: string } | null = null;

/**
 * Remembered by the display-media handler (see main.ts) for every share it
 * answers, because the page cannot name the surface itself: it only ever gets
 * a MediaStream. The native capture is started right after that answer, on
 * this.
 */
export function rememberSharedSource(source: DesktopCapturerSource): void {
  const changed = lastSource !== null && lastSource.id !== source.id;
  lastSource = { id: source.id, displayId: source.display_id };
  if (changed) for (const listener of sourceListeners) listener();
}

const sourceListeners = new Set<() => void>();

/**
 * Told when a share starts on a different surface than the one before.
 * Remote control listens: the person controlling aims at the picture they
 * see, and a session that kept going after the surface changed would map
 * their clicks onto a screen they are not looking at.
 */
export function onSharedSourceChanged(listener: () => void): () => void {
  sourceListeners.add(listener);
  return () => {
    sourceListeners.delete(listener);
  };
}

/**
 * The surface being shared, as the arguments golive-videocap and golive-input
 * both take (`--monitor x y` or `--window hwnd`). Null before any share.
 */
export function sharedSourceArgs(): string[] | null {
  return lastSource ? argsForSource(lastSource) : null;
}

/** The display a monitor share is on, as Electron names it; null for a window or before any share. */
export function sharedDisplayId(): string | null {
  return lastSource?.id.startsWith("screen:") && lastSource.displayId ? lastSource.displayId : null;
}

function argsForSource(source: { id: string; displayId: string }): string[] | null {
  const [kind, handle] = source.id.split(":");
  if (kind === "window") {
    // Electron's window source id carries the HWND itself.
    return handle && /^\d+$/.test(handle) ? ["--window", handle] : null;
  }
  if (kind !== "screen") return null;
  const displays = screen.getAllDisplays();
  const display = displays.find((d) => String(d.id) === source.displayId) ?? screen.getPrimaryDisplay();
  const centre = {
    x: Math.round(display.bounds.x + display.bounds.width / 2),
    y: Math.round(display.bounds.y + display.bounds.height / 2),
  };
  // The helper runs per-monitor DPI aware, in physical pixels; Electron's
  // bounds are in DIPs.
  const point = screen.dipToScreenPoint(centre);
  return ["--monitor", String(point.x), String(point.y)];
}

// ---------------------------------------------------------------------------
// Capture

interface Capture {
  child: ChildProcessWithoutNullStreams;
  target: WebContents;
  stopping: boolean;
  detach: () => void;
  /** Where the frames go when the page asked for a port (see IPC.nativeVideoFramePort). */
  framePort: MessagePortMain | null;
}

let capture: Capture | null = null;

export async function startNativeVideo(
  target: WebContents,
  options: NativeVideoStartOptions
): Promise<NativeVideoStartResult> {
  stopNativeVideo();
  if (!(await probeNativeVideo()).supported) return { ok: false, reason: "unsupported" };
  const source = lastSource;
  const sourceArgs = source ? argsForSource(source) : null;
  if (!sourceArgs) return { ok: false, reason: "no-source" };

  const args = [
    ...sourceArgs,
    "--max-width",
    String(Math.round(options.maxWidth)),
    "--max-height",
    String(Math.round(options.maxHeight)),
    "--fps",
    String(Math.round(options.fps)),
    "--bitrate",
    String(Math.round(options.bitrateKbps)),
    "--cursor",
    options.cursor === false ? "0" : "1",
    "--capture-method",
    options.captureMethod === "wgc" ? "wgc" : "duplication",
  ];

  // The applications whose windows are painted over. Only on a screen share:
  // a window capture contains the one window that was picked and nothing
  // else, so there is nothing in it to hide — and the helper refuses the
  // argument there anyway.
  const hiddenApps = source?.id.startsWith("screen:") ? getHiddenWindowSettings().hiddenApps : [];
  for (const key of hiddenApps) args.push("--hide", key);
  if (hiddenApps.length > 0) args.push("--hide-label", HIDDEN_LABEL);
  const hidden = { count: hiddenApps.length, panelOpened: hiddenPanelOpened };
  hiddenPanelOpened = false;

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(helperPath(), args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  } catch {
    return { ok: false, reason: "failed" };
  }

  const active: Capture = { child, target, stopping: false, detach: () => {}, framePort: null };
  capture = active;
  // A command written to a helper that has just died fails later, as an event, and one
  // nobody listens to is an error dialog over the app. "exit" below says it is gone.
  child.stdin.on("error", () => {});
  // Read by the helper once it is running; a pipe holds it until then.
  if (cursorHidden) writeCursor(active);
  if (options.framePort) {
    const { port1, port2 } = new MessageChannelMain();
    active.framePort = port1;
    port1.start();
    target.postMessage(IPC.nativeVideoFramePort, null, [port2]);
  }
  const reader = new NativeFrameReader();

  return new Promise<NativeVideoStartResult>((resolve) => {
    let settled = false;
    // The last things the helper said, handed back with a failure.
    const diagnostics: string[] = [];
    const detail = () => diagnostics.join(" | ") || undefined;
    const settle = (result: NativeVideoStartResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!result.ok) stopNativeVideo();
      resolve(result);
    };
    let timer = setTimeout(() => settle({ ok: false, reason: "timeout", detail: detail() }), READY_TIMEOUT_MS);
    timer.unref?.();
    let ready: { width: number; height: number; encoder: string } | null = null;

    let stderr = "";
    child.stderr.on("data", (data: Buffer) => {
      stderr += data.toString();
      let newline: number;
      while ((newline = stderr.indexOf("\n")) >= 0) {
        const line = stderr.slice(0, newline).trim();
        stderr = stderr.slice(newline + 1);
        const match = /^READY (\d+) (\d+) (.*)$/.exec(line);
        if (match && !ready) {
          ready = { width: Number(match[1]), height: Number(match[2]), encoder: match[3] };
          clearTimeout(timer);
          timer = setTimeout(
            () => settle({ ok: false, reason: "no-frames", detail: detail() }),
            FIRST_FRAME_TIMEOUT_MS
          );
          timer.unref?.();
        } else if (line) {
          diagnostics.push(line.slice(0, 200));
          if (diagnostics.length > 6) diagnostics.shift();
          process.stderr.write(`[videocap] ${line}\n`);
        }
      }
    });

    child.stdout.on("data", (data: Buffer) => {
      if (active.stopping || capture !== active || target.isDestroyed()) return;
      let frames;
      try {
        frames = reader.push(data);
      } catch (err) {
        console.error("[golive] native video stream unreadable:", err);
        settle({ ok: false, reason: "failed", detail: "unreadable stream" });
        end(active, "failed");
        return;
      }
      // The first frame, not READY, is what makes this a capture the page can
      // use. Frames before the page has heard back are still sent: it
      // subscribes before it asks, and asks for a fresh IDR anyway.
      if (frames.length > 0 && ready && !settled) settle({ ok: true, ...ready, hidden });
      for (const frame of frames) {
        const { data: payload, ...meta } = frame;
        if (active.framePort) active.framePort.postMessage({ data: payload, timeMs: meta.timeMs });
        else target.send(IPC.nativeVideoFrame, meta, payload);
      }
    });

    child.on("error", () => {
      settle({ ok: false, reason: "failed", detail: "the helper could not be started" });
      end(active, "failed");
    });
    child.on("exit", (code) => {
      settle({
        ok: false,
        reason: code === EXIT_UNSUPPORTED ? "unsupported" : code === EXIT_TARGET_GONE ? "no-source" : "failed",
        detail: detail() ?? `exit ${code}`,
      });
      if (active.stopping || capture !== active) return;
      end(active, code === EXIT_TARGET_GONE ? "target-gone" : "failed");
    });

    active.detach = watchTarget(active);
  });
}

// The pointer kept out of the picture while somebody controls this computer
// (see remoteControl.ts): they aim with their own, drawn on their side with
// no delay, and the real one arriving late in the video is a second pointer
// trailing the first. Held here rather than only sent, so a capture restarted
// mid-session (a quality change) starts without it too.
let cursorHidden = false;

function writeCursor(active: Capture) {
  try {
    active.child.stdin.write(`cursor ${cursorHidden ? 0 : 1}\n`);
  } catch {
    // The helper is on its way out.
  }
}

/** Remote control's switch. Does nothing to a share that is not the native capture. */
export function setNativeVideoCursorHidden(hidden: boolean): void {
  if (cursorHidden === hidden) return;
  cursorHidden = hidden;
  const active = capture;
  if (active && !active.stopping) writeCursor(active);
}

export function controlNativeVideo(command: { bitrateKbps?: number; keyFrame?: boolean }): void {
  const active = capture;
  if (!active || active.stopping) return;
  const lines: string[] = [];
  if (typeof command.bitrateKbps === "number" && Number.isFinite(command.bitrateKbps)) {
    lines.push(`bitrate ${Math.round(command.bitrateKbps)}`);
  }
  if (command.keyFrame) lines.push("key");
  if (lines.length === 0) return;
  try {
    active.child.stdin.write(`${lines.join("\n")}\n`);
  } catch {
    // The helper is on its way out; its exit handler reports that.
  }
}

/** Stops the capture. Safe when nothing is running. */
export function stopNativeVideo(): void {
  const active = capture;
  if (!active) return;
  capture = null;
  active.stopping = true;
  active.detach();
  active.framePort?.close();
  active.framePort = null;
  const { child } = active;
  // Closing stdin is the helper's shutdown signal; kill() is the backstop for
  // one that is wedged in a driver.
  try {
    child.stdin.end();
  } catch {
    // Already closed.
  }
  const forceKill = setTimeout(() => {
    if (child.exitCode === null) child.kill();
  }, 2000);
  forceKill.unref?.();
  child.once("exit", () => clearTimeout(forceKill));
}

// The capture ended on its own. The page is told, and the share ends (see onEnded in
// nativeVideoCapture.ts); after a failure the next one uses Chromium's capture.
function end(active: Capture, reason: "target-gone" | "failed") {
  // Already stopped — by the page, or by a start that failed before it was
  // ever handed to the page. Neither is news to it.
  if (active.stopping) return;
  const target = active.target;
  stopNativeVideo();
  if (!target.isDestroyed()) target.send(IPC.nativeVideoEnded, reason);
}

// A page that goes away takes its share with it; see the same function in
// systemAudio.ts for why each of these events.
function watchTarget(active: Capture): () => void {
  const { target } = active;
  const onGone = () => {
    if (capture === active) stopNativeVideo();
  };
  const onNavigate = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (details.isMainFrame && !details.isSameDocument) onGone();
  };
  target.once("destroyed", onGone);
  target.on("render-process-gone", onGone);
  target.on("did-start-navigation", onNavigate);
  return () => {
    if (target.isDestroyed()) return;
    target.off("destroyed", onGone);
    target.off("render-process-gone", onGone);
    target.off("did-start-navigation", onNavigate);
  };
}
