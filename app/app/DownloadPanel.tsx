"use client";

import { useEffect, useState } from "react";
import { FaApple, FaGooglePlay, FaLinux, FaWindows } from "react-icons/fa";
import { MdCheckCircle, MdDownload, MdPhoneAndroid } from "react-icons/md";
import { isDesktopApp } from "@/lib/desktop";
import { APP_STORE_URL, GOOGLE_PLAY_URL, detectDownloadPlatform, type DownloadPlatform } from "@/lib/downloadTargets";
import { trackDownloadClick } from "@/lib/analytics";
import { trackFeatureEvent, useFeature } from "@/lib/features";
import { MS_STORE_EVENTS, MS_STORE_FEATURE, msStoreUrl } from "@/lib/msStore";
import { useT } from "@/lib/useI18n";
import { translate } from "@/lib/i18n";

// The download area of /app.
//
// Unlike components/DownloadAppButton, which renders nothing when it cannot
// offer a build, this one always renders something: the whole page is about
// the app, so a visitor arriving from a phone or already inside the app must
// still be told where they stand instead of finding an empty hero.
//
// Three states, and each is a real answer:
//   - a recognised desktop  → one big button for that machine, the other two
//                             platforms still one click away underneath;
//   - a phone / unknown     → the browser works fine, plus the same three
//                             links for when they are at a computer;
//   - inside the app itself → nothing to download, so say so.
//
// The detection is the same function /download uses, so the label and the
// file this hands over can never disagree about what "seu sistema" means.

const PLATFORMS: {
  id: DownloadPlatform;
  name: string;
  file: string;
  Icon: typeof FaWindows;
}[] = [
  { id: "win", get name() { return translate("common.windows"); }, file: ".exe", Icon: FaWindows },
  { id: "mac", name: "macOS", file: ".dmg", Icon: FaApple },
  { id: "linux", get name() { return translate("common.linux"); }, file: ".AppImage", Icon: FaLinux },
];

// "unknown" is a phone or anything with no build; null is "not resolved yet",
// which is also what the server renders — navigator does not exist there.
type Detected = DownloadPlatform | "unknown" | "in-app" | null;

export function DownloadPanel() {
  const t = useT();
  const [detected, setDetected] = useState<Detected>(null);
  // Exposure only once the panel actually offers downloads (not in the app,
  // not before detection) — that is where the Windows link is shown.
  const offersDownloads = detected !== null && detected !== "in-app";
  const { enabled: msStore } = useFeature(MS_STORE_FEATURE, { track: offersDownloads });

  // Windows goes to the Microsoft Store listing for people in the experiment;
  // everyone else (and the other platforms) keeps the /download route.
  const hrefFor = (id: DownloadPlatform) => (id === "win" && msStore ? msStoreUrl() : `/download?platform=${id}`);
  const fileFor = (id: DownloadPlatform, file: string) => (id === "win" && msStore ? "Microsoft Store" : file);
  const onDownload = (id: DownloadPlatform) => {
    trackDownloadClick("app-page", id);
    if (id === "win") trackFeatureEvent(msStore ? MS_STORE_EVENTS.storeClick : MS_STORE_EVENTS.exeClick, { feature: MS_STORE_FEATURE });
  };

  useEffect(() => {
    // Deferred by a tick rather than set in the effect body — the cascading
    // render React 19 warns about, same gate DownloadAppButton uses.
    const id = setTimeout(() => {
      if (isDesktopApp()) {
        setDetected("in-app");
        return;
      }
      setDetected(detectDownloadPlatform(navigator.userAgent) ?? "unknown");
    }, 0);
    return () => clearTimeout(id);
  }, []);

  if (detected === "in-app") {
    return (
      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
        <p className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
          <MdCheckCircle className="h-5 w-5 shrink-0" />
          {t("app.downloadPanel.youAreAlreadyUsingTheApp")}
        </p>
        <p className="mt-1 text-sm text-emerald-800/80 dark:text-emerald-200/70">
          {t("app.downloadPanel.itUpdatesItselfSoThereIs")}
        </p>
      </div>
    );
  }

  const main = PLATFORMS.find((p) => p.id === detected);

  return (
    <div>
      {main ? (
        <a
          href={hrefFor(main.id)}
          {...(main.id === "win" && msStore ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          onClick={() => onDownload(main.id)}
          className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl bg-zinc-950 px-6 py-4 text-base font-semibold text-white shadow-sm transition hover:bg-zinc-800 sm:w-auto dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
        >
          <main.Icon className="h-5 w-5 shrink-0" />
          {t("app.downloadPanel.downloadFor")} {main.name}
        </a>
      ) : (
        // Reserves the button's height while detection resolves, so the hero
        // does not jump a beat after load. On a phone it stays as the note.
        <div className="min-h-[3.75rem]">
          {detected === "unknown" && (
            <div className="rounded-2xl border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-950">
              <p className="flex items-center gap-2 font-semibold text-zinc-950 dark:text-zinc-50">
                <MdPhoneAndroid className="h-5 w-5 shrink-0" />
                {t("app.downloadPanel.theAppIsForComputers")}
              </p>
              <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
                {t("app.downloadPanel.onMobileGoliveWorksRightIn")}
              </p>
            </div>
          )}
        </div>
      )}

      {/* The other platforms, always listed: it is how someone grabs the Mac
          installer from a Windows machine, and how anyone we detected wrong
          still reaches the right file. */}
      <div className="mt-4 flex flex-wrap gap-2">
        {PLATFORMS.filter((p) => p.id !== detected).map(({ id, name, file, Icon }) => (
          <a
            key={id}
            href={hrefFor(id)}
            {...(id === "win" && msStore ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            onClick={() => onDownload(id)}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 px-3.5 py-2 text-sm font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:bg-zinc-900"
          >
            <Icon className="h-4 w-4 shrink-0" />
            {name}
            <span className="font-mono text-xs text-zinc-400 dark:text-zinc-600">{fileFor(id, file)}</span>
          </a>
        ))}
        <a
          href="https://github.com/Nem-Tudo/group-sharescreen/releases/latest"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium text-zinc-500 underline underline-offset-2 transition hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          <MdDownload className="h-4 w-4 shrink-0" />
          {t("app.downloadPanel.allFiles")}
        </a>
      </div>

      {/* The phone apps, one per store. */}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <a
          href={GOOGLE_PLAY_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackDownloadClick("app-page", "android")}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
        >
          <FaGooglePlay className="h-4 w-4 shrink-0" />
          {t("app.downloadPanel.android")}
          <span className="text-xs font-normal text-emerald-100">Google Play</span>
        </a>
        <a
          href={APP_STORE_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackDownloadClick("app-page", "ios")}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-950 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:opacity-90 dark:bg-zinc-50 dark:text-zinc-950"
        >
          <FaApple className="h-4 w-4 shrink-0" />
          {t("app.downloadPanel.iphone")}
          <span className="text-xs font-normal opacity-70">App Store</span>
        </a>
      </div>
    </div>
  );
}
