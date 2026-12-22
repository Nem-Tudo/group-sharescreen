// The permissions macOS asks for on its own, on top of anything the page asks.
//
// Microphone, camera and screen recording each belong to the person, in
// "Privacy & Security", and an app that was refused gets no error worth the
// name: the microphone delivers silence, the camera fails like a missing one,
// and the list of screens comes back empty, which this shell used to treat as
// "they closed the picker". So pressing share did nothing, for ever, with
// nothing on the screen to say why.
//
// Here every refusal says what it is and opens the right pane of the settings.
// Nothing in this file does anything on Windows or Linux.

import { app, dialog, shell, systemPreferences, type BrowserWindow } from "electron";

type MediaKind = "microphone" | "camera";
type Lang = "pt" | "es" | "en";

const SETTINGS_PANE: Record<MediaKind | "screen", string> = {
  microphone: "Privacy_Microphone",
  camera: "Privacy_Camera",
  screen: "Privacy_ScreenCapture",
};

function lang(): Lang {
  const locale = app.getLocale().toLowerCase();
  return locale.startsWith("pt") ? "pt" : locale.startsWith("es") ? "es" : "en";
}

const TEXTS = {
  pt: {
    microphone: "O Mac está bloqueando o microfone do Go Live",
    camera: "O Mac está bloqueando a câmera do Go Live",
    mediaDetail:
      "Abra os Ajustes, ligue o Go Live na lista e volte aqui. O Mac pode pedir para reabrir o app.",
    screen: "O Mac precisa da sua permissão para compartilhar a tela",
    screenDetail:
      "Abra os Ajustes, ligue o Go Live em “Gravação de Tela e do Áudio do Sistema” e reinicie o app.\n\nSe o Go Live já aparece ligado na lista, remova ele com o botão “−” e adicione de novo: depois de uma atualização, o Mac às vezes guarda a permissão da versão antiga.",
    open: "Abrir Ajustes",
    restart: "Reiniciar o Go Live",
    cancel: "Agora não",
  },
  es: {
    microphone: "El Mac está bloqueando el micrófono de Go Live",
    camera: "El Mac está bloqueando la cámara de Go Live",
    mediaDetail:
      "Abre los Ajustes, activa Go Live en la lista y vuelve aquí. El Mac puede pedirte que vuelvas a abrir la app.",
    screen: "El Mac necesita tu permiso para compartir la pantalla",
    screenDetail:
      "Abre los Ajustes, activa Go Live en “Grabación de pantalla y audio del sistema” y reinicia la app.\n\nSi Go Live ya aparece activado en la lista, quítalo con el botón “−” y añádelo de nuevo: después de una actualización, el Mac a veces guarda el permiso de la versión anterior.",
    open: "Abrir Ajustes",
    restart: "Reiniciar Go Live",
    cancel: "Ahora no",
  },
  en: {
    microphone: "Your Mac is blocking Go Live's microphone",
    camera: "Your Mac is blocking Go Live's camera",
    mediaDetail:
      "Open Settings, turn Go Live on in the list and come back. Your Mac may ask to reopen the app.",
    screen: "Your Mac needs your permission to share the screen",
    screenDetail:
      "Open Settings, turn Go Live on under “Screen & System Audio Recording” and restart the app.\n\nIf Go Live is already on in the list, remove it with the “−” button and add it again: after an update, your Mac sometimes keeps the permission of the old version.",
    open: "Open Settings",
    restart: "Restart Go Live",
    cancel: "Not now",
  },
} satisfies Record<Lang, Record<string, string>>;

function openSettings(kind: MediaKind | "screen") {
  void shell
    .openExternal(`x-apple.systempreferences:com.apple.preference.security?${SETTINGS_PANE[kind]}`)
    .catch(() => {});
}

function ask(parent: BrowserWindow | null, options: Electron.MessageBoxOptions) {
  // Attached to a hidden window, a dialog on macOS is a sheet nobody can see.
  return parent && !parent.isDestroyed() && parent.isVisible()
    ? dialog.showMessageBox(parent, options)
    : dialog.showMessageBox(options);
}

// Said once per run for each: the page retries the microphone on its own when
// it fails, and a dialog per retry would be a dialog that cannot be closed.
const explained = new Set<MediaKind>();

function explainMediaBlocked(kind: MediaKind, parent: BrowserWindow | null) {
  if (explained.has(kind)) return;
  explained.add(kind);
  const t = TEXTS[lang()];
  void ask(parent, {
    type: "warning",
    message: t[kind],
    detail: t.mediaDetail,
    buttons: [t.open, t.cancel],
    defaultId: 0,
    cancelId: 1,
  }).then(({ response }) => {
    if (response === 0) openSettings(kind);
  });
}

/**
 * Whether macOS lets this app use what the page is asking for, prompting if it
 * was never asked. Resolves true everywhere that is not a Mac.
 */
export async function ensureMediaAccess(
  mediaTypes: readonly string[] | undefined,
  parent: BrowserWindow | null
): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  let allowed = true;
  for (const type of mediaTypes ?? []) {
    const kind: MediaKind = type === "video" ? "camera" : "microphone";
    try {
      if (systemPreferences.getMediaAccessStatus(kind) === "granted") continue;
      // Shows the system's question the first time, and answers false at once
      // after a refusal: from then on only the settings can change it.
      if (await systemPreferences.askForMediaAccess(kind)) continue;
    } catch {
      // Could not find out: leave it to the capture itself, as before.
      continue;
    }
    allowed = false;
    explainMediaBlocked(kind, parent);
  }
  return allowed;
}

/** False only on a Mac that says it is keeping the screen from us. */
export function screenAccessGranted(): boolean {
  if (process.platform !== "darwin") return true;
  try {
    return systemPreferences.getMediaAccessStatus("screen") === "granted";
  } catch {
    return true;
  }
}

/**
 * Tells the person why nothing can be shared, and offers the two steps out of
 * it. `restart` is there because macOS only hands the screen to an app that was
 * opened after the permission was given.
 */
export async function explainScreenBlocked(parent: BrowserWindow | null, restart: () => void): Promise<void> {
  const t = TEXTS[lang()];
  const { response } = await ask(parent, {
    type: "warning",
    message: t.screen,
    detail: t.screenDetail,
    buttons: [t.open, t.restart, t.cancel],
    defaultId: 0,
    cancelId: 2,
  });
  if (response === 0) openSettings("screen");
  if (response === 1) restart();
}
