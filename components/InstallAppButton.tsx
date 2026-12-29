"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { trackEvent } from "@/lib/analytics";
import { APP_REMINDER_FEATURE, trackAppDownload } from "@/lib/appReminder";
import { DownloadIcon } from "@/components/icons";
import { Tooltip } from "@/components/Tooltip";
import { isIosDevice, isStandaloneDisplay } from "@/lib/browserEnv";
import { isAppShell } from "@/lib/desktop";
import { APP_STORE_URL, detectDownloadPlatform, type DownloadPlatform } from "@/lib/downloadTargets";
import { useFeature } from "@/lib/features";
import { useT } from "@/lib/useI18n";
import { translate } from "@/lib/i18n";
import { isTabBarRoute, useSoftKeyboardOpen } from "@/lib/mobileShell";
import { LG_BREAKPOINT_QUERY, useMediaQuery } from "@/lib/useMediaQuery";

// Fired by Chromium browsers (Chrome/Edge on Android, desktop Chrome) when
// the page meets PWA installability criteria (manifest + icons + served
// over https — see app/manifest.ts and layout.tsx's `metadata.manifest`).
// Not a DOM-lib-standard event yet, hence the manual typing.
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

const DISMISSED_STORAGE_KEY = "sharescreen:installPromptDismissed";

const LABEL: Record<DownloadPlatform, string> = {
  get win() { return translate("common.downloadForWindows"); },
  get mac() { return translate("common.downloadForMacos"); },
  get linux() { return translate("common.downloadForLinux"); },
};

// Small floating, dismissible control for "get GoLive as an app" — a
// deliberate explicit affordance rather than relying on visitors to notice
// the browser's own (easy to miss) install icon.
//
// What it offers depends on what actually exists for that machine:
//
//   desktop — the real Electron build (see electron/), which is strictly
//             better than a PWA here: a native screen picker, a working
//             OAuth handoff, and room links that open in the app.
//   Android — a PWA install via beforeinstallprompt.
//   iOS     — the App Store app (ios/), for the reason the desktop gets its
//             own: it shares the iPhone's screen and receives notifications,
//             which the PWA could not. It replaced instructions for Safari's
//             manual "Share > Add to Home Screen" (Safari has no install API).
//
// Once installed (running standalone), already inside the desktop app, or
// dismissed, it stays gone — this is a one-time nudge, not a recurring nag.
// The one that does come back is components/AppReminder, which replaces this
// inside the experiment "app-reminder".
export function InstallAppButton() {
  const t = useT();
  const pathname = usePathname();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  // Non-null on desktop, and it is what switches this whole control from
  // "install the PWA" to "download the app".
  const [downloadPlatform, setDownloadPlatform] = useState<DownloadPlatform | null>(null);
  // Starts hidden — both branches below only ever reveal it from an effect
  // (after checking localStorage/standalone/platform), so there's no
  // server/client render mismatch and no flash of a control that's about to
  // disappear anyway.
  const [visible, setVisible] = useState(false);
  const wide = useMediaQuery(LG_BREAKPOINT_QUERY);
  const keyboard = useSoftKeyboardOpen();
  const reminder = useFeature(APP_REMINDER_FEATURE, { track: false });

  useEffect(() => {
    if (isStandaloneDisplay()) return;
    // Inside any of the apps already (desktop, Android, iOS) — offering to
    // install it would be offering something the person is looking at. The
    // iOS one matters most: its web view reads as iPhone Safari, which is
    // exactly who the "Adicionar à Tela de Início" hint is for.
    if (isAppShell()) return;
    try {
      if (window.localStorage.getItem(DISMISSED_STORAGE_KEY) === "true") return;
    } catch {
      // ignored - localStorage may be unavailable (private mode, quota, etc.)
    }

    // Desktop: point at the real app rather than the PWA. Checked before the
    // PWA branches because desktop Chrome fires beforeinstallprompt too, and
    // whichever ran first would win — the native build is the better answer
    // on those machines, so it is the one that gets asked first.
    //
    // Same detection the /download route uses, so this can never advertise a
    // platform that route would then refuse to serve.
    const platform = detectDownloadPlatform(navigator.userAgent);
    if (platform) {
      // Deferred a tick for the same reason the iOS branch below is.
      const id = setTimeout(() => {
        setDownloadPlatform(platform);
        setVisible(true);
      }, 0);
      return () => clearTimeout(id);
    }

    if (isIosDevice()) {
      // Deferred one tick via setTimeout (imperceptible) rather than
      // calling setState synchronously in the effect body — matches
      // AnnouncementBanner.tsx's identical "reveal something after checking
      // an external source once on mount" pattern.
      const id = setTimeout(() => {
        setShowIosHint(true);
        setVisible(true);
      }, 0);
      return () => clearTimeout(id);
    }

    // Android/Chrome/Edge: wait for the browser to actually confirm
    // installability instead of showing a button that might not do
    // anything — preventDefault suppresses the browser's own mini-infobar
    // so this control is the only prompt shown.
    function onBeforeInstallPrompt(e: Event) {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setVisible(true);
    }
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  }, []);

  function dismiss() {
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISSED_STORAGE_KEY, "true");
    } catch {
      // ignored - localStorage may be unavailable (private mode, quota, etc.)
    }
  }

  async function handleInstallClick() {
    if (!deferredPrompt) return;
    trackEvent("install_app_prompt_shown");
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    trackEvent("install_app_prompt_result", { outcome: choice.outcome });
    // Either way there's nothing left to prompt — a real browser install
    // prompt can only be triggered once per deferred event.
    dismiss();
  }

  if (!visible || !reminder.ready || reminder.enabled) return null;
  // On /app the desktop branch's button would point at the page it is
  // floating over, and the page below already makes the same offer with room
  // to explain it. The PWA branch stays: "adicionar à tela de início" is a
  // different thing from the download, and /app only mentions it in passing.
  if (downloadPlatform && pathname === "/app") return null;
  if (pathname?.startsWith("/stream") || pathname?.startsWith("/obs") || pathname?.startsWith("/cam")) return null;
  // On a phone the card stands on the tab bar, and only where there is one.
  // In a room, a text channel or a call the bottom of the screen belongs to
  // that screen's own controls — the call bar, the composer — and the card
  // was sitting right on top of them. Same while typing: the keyboard takes
  // the tab bar away, and the card would drop onto the field being typed in.
  if (!wide && (!isTabBarRoute(pathname) || keyboard)) return null;

  return (
    <div className="fixed inset-x-4 bottom-[calc(var(--app-tabbar-h)+1rem)] z-40 mx-auto flex max-w-sm items-center gap-3 rounded-xl border border-black/10 bg-white p-3 shadow-lg dark:border-white/10 dark:bg-zinc-900 sm:inset-x-auto sm:right-4">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-zinc-950 text-white dark:bg-zinc-50 dark:text-zinc-950">
        <DownloadIcon className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
          {downloadPlatform || showIosHint ? t("installAppButton.downloadTheGoliveApp") : t("installAppButton.installGolive")}
        </p>
        {downloadPlatform ? (
          <p className="mt-0.5 text-xs text-zinc-600 dark:text-zinc-400">
            {t("installAppButton.removeTheEchoFromBroadcastsGet")}
          </p>
        ) : showIosHint ? (
          <p className="mt-0.5 text-xs text-zinc-600 dark:text-zinc-400">{t("installAppButton.iosApp")}</p>
        ) : (
          <p className="mt-0.5 text-xs text-zinc-600 dark:text-zinc-400">{t("installAppButton.quickAccessStraightFromTheHome")}</p>
        )}
      </div>
      {downloadPlatform ? (
        // Lands on /app rather than starting the download: this prompt
        // interrupts someone who did not ask for it, so the honest next step
        // is a page explaining what the app is, not an installer appearing
        // in their downloads folder. Dismissed on click all the same — the
        // offer has been taken, and leaving it floating over the page
        // afterwards is just clutter.
        <Link
          href="/app"
          target="_blank"
          onClick={() => {
            trackAppDownload("install-prompt", downloadPlatform);
            dismiss();
          }}
          title={LABEL[downloadPlatform]}
          className="shrink-0 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 dark:bg-zinc-50 dark:text-zinc-950"
        >
          {t("installAppButton.download")}
        </Link>
      ) : showIosHint ? (
        // Straight to the store, unlike the desktop's: the App Store opens on
        // the app's own page, which explains it better than a page of ours.
        <a
          href={APP_STORE_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => {
            trackAppDownload("install-prompt", "ios");
            dismiss();
          }}
          className="shrink-0 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 dark:bg-zinc-50 dark:text-zinc-950"
        >
          {t("installAppButton.download")}
        </a>
      ) : (
        <button
          type="button"
          onClick={handleInstallClick}
          className="shrink-0 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 dark:bg-zinc-50 dark:text-zinc-950"
        >
          {t("installAppButton.install")}
        </button>
      )}
      <Tooltip content={t("common.close")}>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t("common.close")}
          // A finger-sized target around the small ×, without moving it.
          className="-m-2 flex h-9 w-9 shrink-0 items-center justify-center text-lg leading-none text-zinc-400 transition hover:text-zinc-700 dark:hover:text-zinc-200"
        >
          ×
        </button>
      </Tooltip>
    </div>
  );
}
