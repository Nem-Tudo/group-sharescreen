// A window picked for sharing whose program runs as administrator.
//
// Windows Graphics Capture — what Chromium shares a window with — will not
// capture a window of a program above GoLive's integrity level, so the share
// fails with "Could not start video source". On Windows 10 that is the usual
// reason a game's window cannot be shared: the game, or the launcher that
// started it (Steam, Epic, Riot), runs elevated. The miniature in the picker
// still shows, because it is taken another way, which makes it look like our
// bug.
//
// The monitor that window is on can be captured all the same. So when the
// window covers its whole monitor — a game in full screen or borderless, the
// common case — the shell asks whether to share that monitor instead: the same
// picture. Asked, never swapped silently, because a monitor shows whatever is
// on it after an alt-tab. That offer is experiment "elevated-window-share"
// (lib/elevatedWindowShare.ts), switched on by the page; the report below is
// gathered for everyone, so the page's error message can name the real cause.
//
// What a window is comes from golive-audiocap --window-screen (see
// native/src/audiocap.cpp). A helper from before that flag answers with its
// usage line, and everything here then behaves as it always did.

import { app, desktopCapturer, dialog, screen, type BrowserWindow, type DesktopCapturerSource } from "electron";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const HELPER = "golive-audiocap.exe";
const TIMEOUT_MS = 2000;

/** Mirrors WindowShareReport in lib/desktop.ts. */
export interface WindowShareReport {
  elevated: boolean;
  fills: boolean;
  offered: boolean;
  accepted: boolean;
  name: string;
}

interface WindowInfo {
  elevated: boolean;
  fills: boolean;
  /** The monitor, in physical pixels. */
  monitor: { x: number; y: number; width: number; height: number };
  name: string;
}

function helperPath(): string {
  return app.isPackaged ? path.join(process.resourcesPath, HELPER) : path.join(__dirname, "..", "native", "bin", HELPER);
}

// "window:<hwnd>:0" — the handle is the middle part, in decimal.
function hwndOf(sourceId: string): string | null {
  const match = /^window:(\d+):/.exec(sourceId);
  return match ? match[1] : null;
}

function inspectWindow(sourceId: string): Promise<WindowInfo | null> {
  const hwnd = hwndOf(sourceId);
  const helper = helperPath();
  if (process.platform !== "win32" || !hwnd || !existsSync(helper)) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(helper, ["--window-screen", hwnd], { timeout: TIMEOUT_MS, windowsHide: true }, (err, stdout) => {
      if (err) {
        // Gone, or an older helper without the flag (it exits with its usage).
        resolve(null);
        return;
      }
      const line = String(stdout)
        .split(/\r?\n/)
        .find((row) => row.startsWith("WINDOW\t"));
      const fields = line?.split("\t") ?? [];
      if (fields.length < 9) {
        resolve(null);
        return;
      }
      const [left, top, right, bottom] = fields.slice(4, 8).map((value) => Number.parseInt(value, 10));
      if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) {
        resolve(null);
        return;
      }
      resolve({
        elevated: fields[2] === "1",
        fills: fields[3] === "1",
        monitor: { x: left, y: top, width: right - left, height: bottom - top },
        name: fields.slice(8).join(" ").trim().slice(0, 80),
      });
    });
  });
}

// The Electron screen source for a monitor given in physical pixels.
async function screenSourceFor(monitor: WindowInfo["monitor"]): Promise<DesktopCapturerSource | null> {
  const dip = screen.screenToDipRect(null, monitor);
  const display = screen.getDisplayNearestPoint({
    x: Math.round(dip.x + dip.width / 2),
    y: Math.round(dip.y + dip.height / 2),
  });
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
  return (
    sources.find((source) => source.display_id === String(display.id)) ??
    // One monitor: nothing to get wrong.
    (sources.length === 1 ? sources[0] : null)
  );
}

function words() {
  const lang = app.getLocale().toLowerCase();
  if (lang.startsWith("pt")) {
    return {
      title: "Compartilhar a tela inteira?",
      message: (name: string) =>
        `${name || "Esse programa"} está aberto como administrador, e o Windows não deixa o Go Live capturar só a janela dele.`,
      detail:
        "Como ele está em tela cheia, dá para compartilhar o monitor onde ele está: a imagem é a mesma. Mas tudo que aparecer nesse monitor vai junto — se você sair do jogo, quem assiste vê o que estiver por baixo.",
      share: "Compartilhar a tela inteira",
      cancel: "Cancelar",
    };
  }
  if (lang.startsWith("es")) {
    return {
      title: "¿Compartir la pantalla completa?",
      message: (name: string) =>
        `${name || "Ese programa"} está abierto como administrador, y Windows no deja que Go Live capture solo su ventana.`,
      detail:
        "Como está en pantalla completa, puedes compartir el monitor donde está: la imagen es la misma. Pero todo lo que aparezca en ese monitor también se verá — si sales del juego, quien mira ve lo que haya debajo.",
      share: "Compartir la pantalla completa",
      cancel: "Cancelar",
    };
  }
  return {
    title: "Share the whole screen?",
    message: (name: string) =>
      `${name || "That program"} is running as administrator, and Windows does not let Go Live capture just its window.`,
    detail:
      "Since it is in full screen, you can share the monitor it is on: the picture is the same. But everything that shows on that monitor goes along — if you leave the game, viewers see whatever is underneath.",
    share: "Share the whole screen",
    cancel: "Cancel",
  };
}

async function askToShareMonitor(parent: BrowserWindow | null, name: string): Promise<boolean> {
  const t = words();
  const options: Electron.MessageBoxOptions = {
    type: "question",
    title: t.title,
    message: t.message(name),
    detail: t.detail,
    buttons: [t.share, t.cancel],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  };
  const { response } = parent && !parent.isDestroyed()
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);
  return response === 0;
}

export function createElevatedWindowShare() {
  let offerWanted = false;
  let report: WindowShareReport | null = null;

  return {
    /** The page's half of the experiment: whether the offer may be made. */
    setOfferWanted(on: boolean) {
      offerWanted = on;
    },

    /** Read once by the page after each share settles. */
    takeReport(): WindowShareReport | null {
      const taken = report;
      report = null;
      return taken;
    },

    /**
     * What to answer getDisplayMedia with for a chosen source: the source
     * itself, the monitor in its place, or null when the person called it off
     * at the question. Never throws; anything unexpected keeps the source.
     */
    async resolve(source: DesktopCapturerSource, parent: BrowserWindow | null): Promise<DesktopCapturerSource | null> {
      // A new share: whatever an earlier one left behind no longer applies.
      report = null;
      if (!source.id.startsWith("window:")) return source;
      try {
        const info = await inspectWindow(source.id);
        if (!info) return source;
        report = { elevated: info.elevated, fills: info.fills, offered: false, accepted: false, name: info.name };
        if (!info.elevated || !info.fills || !offerWanted) return source;
        const monitor = await screenSourceFor(info.monitor);
        if (!monitor) return source;
        report.offered = true;
        const yes = await askToShareMonitor(parent, info.name);
        report.accepted = yes;
        return yes ? monitor : null;
      } catch (err) {
        console.error("[golive] Falha ao verificar a janela compartilhada:", err);
        return source;
      }
    },
  };
}
