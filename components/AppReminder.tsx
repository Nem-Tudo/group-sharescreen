"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FaApple, FaGooglePlay, FaLinux, FaWindows } from "react-icons/fa";
import { MdClose, MdOutlineDesktopWindows } from "react-icons/md";
import { AppReminderArt } from "@/components/AppReminderArt";
import { requestAppHandoff } from "@/lib/appHandoff";
import {
  isPhoneOs,
  storeUrl,
  useAppOs,
  useAppReminder,
  useInCall,
  useReportFirstOpen,
  type AppReminder as Reminder,
} from "@/lib/appReminder";
import type { AppOs } from "@/lib/appReminderPlan";
import { parseGroupsPath } from "@/lib/groupLinks";
import { isTabBarRoute, useSoftKeyboardOpen } from "@/lib/mobileShell";
import { isNewcomer } from "@/lib/newcomer";
import { useHydrated } from "@/lib/useHydrated";
import { useT } from "@/lib/useI18n";
import { LG_BREAKPOINT_QUERY, useMediaQuery } from "@/lib/useMediaQuery";

// "The app exists, and this is what it does better", one advantage at a time.
// When it comes back and which advantage it is: lib/appReminderPlan. Here is
// only where it may appear and how it looks.

/** A beat after the page: somebody arriving came for something else. */
const CARD_DELAY_MS = 6000;
const STRIP_DELAY_MS = 1500;

/**
 * Where the card never appears: rooms (they have the strip), the app's own
 * page, sign-in, anything about paying, and the pages OBS or another window
 * shows.
 */
const EXCLUDED = [
  "/watch", "/app", "/download", "/desktop", "/login", "/reset-password", "/oauth", "/oauth2", "/pro", "/gift",
  "/redeem", "/partner", "/obs", "/stream", "/cam", "/ad", "/admin", "/3-meses",
];

const DOWNLOAD: Record<AppOs, { labelKey: string; Icon: typeof FaWindows }> = {
  win: { labelKey: "common.downloadForWindows", Icon: FaWindows },
  mac: { labelKey: "common.downloadForMacos", Icon: FaApple },
  linux: { labelKey: "common.downloadForLinux", Icon: FaLinux },
  android: { labelKey: "mobileScreenShareModal.downloadOnGooglePlay", Icon: FaGooglePlay },
  ios: { labelKey: "mobileScreenShareModal.downloadOnAppStore", Icon: FaApple },
};

const primaryClass =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-950 font-semibold text-white transition hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200";
const quietClass =
  "rounded-lg font-medium text-zinc-500 transition hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100";

/** To the phone's store, or to /app, which explains the program before a big file starts coming down. */
function DownloadLink({ os, onClick, className }: { os: AppOs; onClick: () => void; className: string }) {
  const t = useT();
  const { labelKey, Icon } = DOWNLOAD[os];
  const inner = (
    <>
      <Icon className="h-4 w-4 shrink-0" />
      {t(labelKey)}
    </>
  );
  return isPhoneOs(os) ? (
    <a href={storeUrl(os)} target="_blank" rel="noopener noreferrer" onClick={onClick} className={className}>
      {inner}
    </a>
  ) : (
    <Link href="/app" target="_blank" onClick={onClick} className={className}>
      {inner}
    </Link>
  );
}

function textKeys({ kind, topic }: Reminder, place: "card" | "room") {
  const key = kind === "open" ? `open.${place}` : topic;
  return { title: `appReminder.${key}.title`, body: `appReminder.${key}.body` };
}

/** The floating card, mounted once in app/layout.tsx. */
export function AppReminder() {
  const t = useT();
  const pathname = usePathname();
  const hydrated = useHydrated();
  const wide = useMediaQuery(LG_BREAKPOINT_QUERY);
  const keyboard = useSoftKeyboardOpen();
  const inCall = useInCall();
  useReportFirstOpen();

  const allowed =
    hydrated &&
    pathname !== null &&
    !inCall &&
    !EXCLUDED.some((p) => pathname === p || pathname.startsWith(`${p}/`)) &&
    // On a phone only over the tab bar: elsewhere the bottom of the screen is
    // that screen's own controls.
    (wide || (isTabBarRoute(pathname) && !keyboard));
  const { reminder, download, later, have, openInApp } = useAppReminder("card", allowed, CARD_DELAY_MS);
  if (!reminder || !allowed) return null;

  const { os, kind, topic } = reminder;
  const phone = isPhoneOs(os);
  const open = kind === "open";
  const text = textKeys(reminder, "card");
  // A text channel writes at the bottom of the screen; there it hangs from the top.
  const route = parseGroupsPath(pathname);
  const top = wide && (route?.kind === "room" || route?.kind === "dms");

  return (
    <section
      aria-label={t(text.title)}
      data-app-reminder={open ? "open" : topic}
      className={`event-promo-in fixed inset-x-4 z-40 mx-auto max-w-sm rounded-2xl border border-black/10 bg-white shadow-xl dark:border-white/10 dark:bg-zinc-900 sm:inset-x-auto sm:right-4 sm:w-[22rem] ${
        top ? "top-16" : "bottom-[calc(var(--app-tabbar-h)+1rem)]"
      }`}
    >
      {!phone && <AppReminderArt topic={topic} open={open} phone={false} />}
      <button
        type="button"
        onClick={later}
        aria-label={t("common.close")}
        className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 transition hover:text-zinc-900 dark:hover:text-zinc-100"
      >
        <MdClose className="h-5 w-5" />
      </button>
      <div className="flex gap-3.5 p-4">
        {phone && <AppReminderArt topic={topic} open={false} phone />}
        <div className="min-w-0 flex-1">
          <p className={`text-[15px] font-semibold leading-snug text-zinc-950 dark:text-zinc-50 ${phone ? "pr-7" : ""}`}>
            {t(text.title)}
          </p>
          <p className="mt-1 text-sm leading-snug text-zinc-600 dark:text-zinc-400">{t(text.body)}</p>
          {!open && <p className="mt-1.5 text-xs text-zinc-500">{t("appReminder.free")}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-1.5">
            {open ? (
              <button type="button" onClick={openInApp} className={`${primaryClass} px-3 py-2 text-sm`}>
                {t("appReminder.open.card.button")}
              </button>
            ) : (
              <DownloadLink os={os} onClick={download} className={`${primaryClass} px-3 py-2 text-sm`} />
            )}
            {/* Under the button on a phone, where its edge should line up. */}
            <button type="button" onClick={open ? later : have} className={`${quietClass} py-2 text-sm ${phone ? "" : "px-2"}`}>
              {t(open ? "common.notNow" : "appReminder.have")}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The same reminder above a room, in the page's own flow (components/OpenInAppBanner). */
export function AppReminderStrip() {
  const t = useT();
  const os = useAppOs();
  // A phone that has just arrived by a room's link gets the room, not an offer.
  const allowed = os !== null && !(isPhoneOs(os) && isNewcomer());
  const { reminder, download, later, openInApp } = useAppReminder("room", allowed, STRIP_DELAY_MS);
  if (!reminder) return null;

  const phone = isPhoneOs(reminder.os);
  const open = reminder.kind === "open";
  const text = textKeys(reminder, "room");
  const small = "px-3 py-1.5 text-xs";
  const handOff = (
    <button
      type="button"
      onClick={() => {
        openInApp();
        // The gate owns the rest: leaving the room here is half of it.
        requestAppHandoff();
      }}
      className={
        open
          ? `${primaryClass} ${small}`
          : `rounded-lg border border-zinc-300 font-medium text-zinc-700 transition hover:bg-zinc-200 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 ${small}`
      }
    >
      {t("common.openInTheApp")}
    </button>
  );

  return (
    <div
      data-app-reminder={open ? "open" : reminder.topic}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-black/10 bg-zinc-100 px-3 py-2 text-sm dark:border-white/10 dark:bg-zinc-900 sm:px-4"
    >
      <MdOutlineDesktopWindows className="hidden h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400 sm:block" />
      <p className="min-w-0 basis-full text-zinc-700 dark:text-zinc-300 sm:flex-1 sm:basis-0">
        <strong className="font-semibold text-zinc-950 dark:text-zinc-50">{t(text.title)}.</strong> {t(text.body)}
      </p>
      <span className="flex items-center gap-2 sm:ml-auto">
        {!open && <DownloadLink os={reminder.os} onClick={download} className={`${primaryClass} ${small}`} />}
        {!phone && handOff}
        <button type="button" onClick={later} className={`${quietClass} px-2 py-1.5 text-xs`}>
          {t("common.notNow")}
        </button>
      </span>
    </div>
  );
}
