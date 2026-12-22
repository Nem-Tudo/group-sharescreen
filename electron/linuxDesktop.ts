// What an installer would have done, for an AppImage that has none.
//
// An AppImage is one file somebody downloaded and double-clicked. Nothing about
// it reaches the desktop: no menu entry, no icon, and — the part that broke the
// app — nothing that answers `golive://`. Logging in with Google or Discord
// happens in the browser and comes back over that link, so on a Linux machine
// without AppImageLauncher the login finished in the browser and the app never
// heard about it. Electron's setAsDefaultProtocolClient does not help: it only
// points the scheme at a .desktop file that has to exist already.
//
// So the app writes that file itself, on every launch — every launch because
// the AppImage can be moved or renamed, and an entry pointing at where it used
// to be is a dead one.
//
// Starting with the system is the same story. Electron's login item functions
// exist on Linux and do nothing, so "Abrir com o sistema" was a switch that
// never moved; on Linux it is an autostart .desktop file, written here.

import { app } from "electron";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { desktopExecArgument, isAutostartEnabled } from "./linuxDesktopEntry";

// The name Electron gives the app's windows (app_id on Wayland, WM_CLASS on
// X11) and looks for in CHROME_DESKTOP. The file has to be called this for the
// desktop to tie window, icon and entry together.
const ENTRY_NAME = "sharescreen.desktop";
const SCHEME_MIME = "x-scheme-handler/golive";

/**
 * Whether this is a Wayland session, by the same test Chromium makes before it
 * captures through the system's portal: there, listing what can be shared is
 * itself a system dialog, so it must never happen without a person asking.
 */
export function isWaylandSession(): boolean {
  return (
    process.platform === "linux" &&
    (process.env.XDG_SESSION_TYPE ?? "").startsWith("wayland") &&
    Boolean(process.env.WAYLAND_DISPLAY)
  );
}

/**
 * The AppImage we are running from, or null for any other way of running.
 *
 * APPDIR is checked too because both variables are inherited: an app opened by
 * a program that is itself an AppImage would otherwise point the menu entry at
 * that program.
 */
export function appImagePath(): string | null {
  const { APPIMAGE: file, APPDIR: mount } = process.env;
  if (process.platform !== "linux" || !app.isPackaged || !file || !path.isAbsolute(file)) return null;
  if (!mount || !process.execPath.startsWith(path.join(mount, path.sep))) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

function dataHome(): string {
  return process.env.XDG_DATA_HOME || path.join(app.getPath("home"), ".local", "share");
}

function autostartFile(): string {
  const config = process.env.XDG_CONFIG_HOME || path.join(app.getPath("home"), ".config");
  return path.join(config, "autostart", ENTRY_NAME);
}

function read(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** Writes only what changed, so an ordinary launch touches nothing. */
function writeIfChanged(file: string, content: string): boolean {
  if (read(file) === content) return false;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
  return true;
}

// AppImageLauncher and Gear Lever add an entry of their own for the same file.
// Two "Go Live" in the menu is confusing, so ours then answers links and names
// the window without being listed.
function listedByAnotherEntry(applications: string, target: string): boolean {
  try {
    return readdirSync(applications).some(
      (file) =>
        file !== ENTRY_NAME && file.endsWith(".desktop") && Boolean(read(path.join(applications, file))?.includes(target))
    );
  } catch {
    return false;
  }
}

function run(command: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 5000 }, (error, stdout) => resolve(error ? null : String(stdout).trim()));
  });
}

/**
 * Puts the app in the menu and makes it the one that answers `golive://`.
 *
 * `icon` is the PNG inside the package: copied out, because the package is a
 * mount that goes away with the app. Never throws — a read-only home only means
 * the machine stays as it was.
 */
async function installDesktopEntry(icon: string, target: string): Promise<void> {
  try {
    const iconFile = path.join(app.getPath("userData"), "icon.png");
    // Through Node's fs, which can read inside app.asar.
    if (!existsSync(iconFile)) copyFileSync(icon, iconFile);
    const applications = path.join(dataHome(), "applications");
    const changed = writeIfChanged(
      path.join(applications, ENTRY_NAME),
      [
        "[Desktop Entry]",
        "Type=Application",
        "Name=Go Live",
        "Comment=Chamadas em grupo e compartilhamento de tela",
        `Exec=${desktopExecArgument(target)} %u`,
        `Icon=${iconFile}`,
        "Terminal=false",
        "StartupNotify=true",
        "StartupWMClass=sharescreen",
        "Categories=Network;InstantMessaging;",
        `MimeType=${SCHEME_MIME};`,
        ...(listedByAnotherEntry(applications, target) ? ["NoDisplay=true"] : []),
        "",
      ].join("\n")
    );
    if (changed) await run("update-desktop-database", [applications]);
    if ((await run("xdg-mime", ["query", "default", SCHEME_MIME])) !== ENTRY_NAME) {
      await run("xdg-mime", ["default", ENTRY_NAME, SCHEME_MIME]);
    }
  } catch (err) {
    console.error("[linuxDesktop] Could not install the desktop entry:", (err as Error).message);
  }
}

/** Whether the app starts with the session, as the desktop itself would read it. */
export function linuxAutostartEnabled(): boolean {
  return isAutostartEnabled(read(autostartFile()));
}

export function setLinuxAutostart(enabled: boolean, hiddenArg: string, target = appImagePath()): void {
  const file = autostartFile();
  if (!enabled) {
    rmSync(file, { force: true });
    return;
  }
  if (!target) return;
  writeIfChanged(
    file,
    [
      "[Desktop Entry]",
      "Type=Application",
      "Name=Go Live",
      `Exec=${desktopExecArgument(target)} ${hiddenArg}`,
      "Terminal=false",
      "X-GNOME-Autostart-enabled=true",
      "",
    ].join("\n")
  );
}

/**
 * Points both entries at the AppImage, wherever it is now. An existing
 * autostart entry is only ever updated here, never created.
 *
 * Also called with the new path in the middle of an update: the version is in
 * the file's name, so every update renames it, and an update applied on quit
 * would otherwise leave the menu opening a file that no longer exists.
 */
export function refreshLinuxEntries(icon: string, hiddenArg: string, target = appImagePath()): void {
  if (!target) return;
  void installDesktopEntry(icon, target);
  try {
    if (linuxAutostartEnabled()) setLinuxAutostart(true, hiddenArg, target);
  } catch {
    // Left as it was.
  }
}
