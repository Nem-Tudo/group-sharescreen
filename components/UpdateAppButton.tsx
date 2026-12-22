"use client";

import { useEffect, useState } from "react";
import { DownloadIcon } from "@/components/icons";
import { Tooltip } from "@/components/Tooltip";
import { getDesktopBridge } from "@/lib/desktop";
import { useSignalingSelector } from "@/lib/useSignalingSelector";
import { selectDesktopUpdateSeq } from "@/lib/signalingSelectors";
import { signalingClient } from "@/lib/signalingClient";
import { trackEvent } from "@/lib/analytics";
import { installDesktopUpdate, reportDesktopUpdateClick } from "@/lib/desktopUpdate";
import { useT } from "@/lib/useI18n";

// "A new version is ready — press when you feel like it."
//
// The desktop shell downloads its own updates in the background and installs
// them on quit no matter what (see electron/updater.ts). This button exists
// only to offer the shortcut: it is the entire replacement for a modal that
// used to interrupt calls to ask the same question. Everything about it is
// shaped by that — it is small, it is a corner, it never blocks anything, and
// ignoring it forever is a perfectly good outcome.
//
// How long a press may take to restart the app. Generous because the shell may
// first download a newer version than the one it had ready.
const INSTALL_GIVE_UP_MS = 30_000;

// Renders nothing at all in a browser: `getDesktopBridge()` is null there, and
// so it is in any desktop build older than the one that added these methods,
// which is why each is called defensively rather than assumed present.
export function UpdateAppButton() {
  const t = useT();
  const [version, setVersion] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  // The admin panel's "lançar atualização" broadcast, counted (see
  // signalingClient's desktopUpdateSeq).
  const desktopUpdateSeq = useSignalingSelector(selectDesktopUpdateSeq);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;

    // The socket is what carries the admin broadcast below, and AnnouncementBanner
    // already opens one on every page — but this component must not depend on
    // that staying true. connect() is a documented no-op when one is already
    // open or on its way.
    signalingClient.connect();

    // Asked *and* subscribed, because either one alone loses the update
    // half the time: the download usually finishes while some other page is
    // mounted (or none is), and a page that outlives the download would
    // never hear about it without the listener.
    let cancelled = false;
    void bridge
      .pendingUpdate?.()
      .then((pending) => {
        if (!cancelled) setVersion(pending);
      })
      .catch(() => {
        // An older shell whose main process has no handler for this channel.
        // No update offer is the correct outcome there.
      });
    const unsubscribe = bridge.onUpdateReady?.((ready) => setVersion(ready));

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  // An admin published a release and pressed the button. All that does is
  // move this machine's next check forward to now — the shell still has to
  // find a real release and finish downloading it before anything appears,
  // and on a machine already running the newest version nothing ever will.
  useEffect(() => {
    // Zero is the initial value, not a broadcast: without this the check
    // would fire once on every page load, which is exactly the six-hourly
    // schedule's job and not this effect's.
    if (desktopUpdateSeq === 0) return;
    getDesktopBridge()?.checkForUpdate?.();
  }, [desktopUpdateSeq]);

  if (!version) return null;

  function handleInstall() {
    const bridge = getDesktopBridge();
    if (!bridge?.installUpdate) return;
    trackEvent("desktop_update_installed", { version });
    // The admin panel's count of how many people took this rollout (see the
    // API's POST /desktop-update/click). Fired and forgotten: the app is
    // about to quit, and a counter must never be the reason an install waits
    // — or fails.
    void reportDesktopUpdateClick(version);
    if (!installDesktopUpdate(bridge)) return;
    // Latched at once: quitAndInstall tears the app down over a second or so,
    // and a button that still looks idle through that reads as "nothing
    // happened" and invites a second press.
    setInstalling(true);
    // Still here after that long, the app did not restart: on a machine that
    // cannot update itself the press opens the download page instead (see
    // electron/updater.ts), and the button has to work a second time.
    setTimeout(() => setInstalling(false), INSTALL_GIVE_UP_MS);
  }

  return (
    <Tooltip
      content={installing ? t("updateAppButton.restarting") : t("updateAppButton.aNewUpdateIsReadyVersion", { version })}
      placement="bottom"
    >
      <button
        type="button"
        onClick={handleInstall}
        disabled={installing}
        aria-label={t("updateAppButton.aNewUpdateIsReady")}
        className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg transition hover:bg-emerald-500 disabled:opacity-70 dark:bg-emerald-500 dark:hover:bg-emerald-400"
      >
        <DownloadIcon className="h-5 w-5" />
      </button>
    </Tooltip>
  );
}
