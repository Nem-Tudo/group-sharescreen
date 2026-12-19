"use client";

import { useState } from "react";
import { MdOutlineSettings } from "react-icons/md";
import { MoreIcon } from "@/components/icons";
import { MobileSheet } from "@/components/MobileSheet";
import { NewBadge } from "@/components/NewBadge";
import { useRoomProOffer } from "@/components/RoomProOffer";
import {
  DoubleClickFocusToggle,
  OpenRoomsInAppToggle,
  ProfileSongToggle,
  RoomThemeToggle,
  SoundEffectsToggle,
} from "@/components/SitePreferenceToggles";
import { ThemeSegmented } from "@/components/ThemeToggle";
import { Popover } from "@/components/Tooltip";
import { trackEvent } from "@/lib/analytics";
import { useFeature } from "@/lib/features";
import { openSettings, SETTINGS_HUB_BADGE, SETTINGS_HUB_FEATURE } from "@/lib/settingsHub";
import { SM_BREAKPOINT_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { useT } from "@/lib/useI18n";

// The room's "Mais opções", for the group's bar while no voice room is on
// screen to put its own there (see WatchRoom's inHeaderSlot, which portals the
// room's into the same corner while it is). The Pro button beside it is
// components/RoomProOffer's, placed by the bar.
//
// The menu carries the settings that are about this browser rather than about
// a call — the look of the site, its sounds, how focusing and profiles behave.
// The call's own (noise suppression, joining broadcasts, direct connections,
// quality) stay in the room's menu: they change a call that is running, which
// a menu drawn with no call in reach cannot do.
//
// In the settings-hub experiment those all live in the "Configurações" dialog,
// and this keeps only what a phone's bar has no room for and the way there.

export function GroupHeaderMenu() {
  const t = useT();
  const isDesktopLayout = useMediaQuery(SM_BREAKPOINT_QUERY);
  const offer = useRoomProOffer();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  const settingsHub = useFeature(SETTINGS_HUB_FEATURE).enabled;

  const items = (
    <>
      {/* The premium offer, which a phone's bar has no room for. */}
      {!isDesktopLayout && (
        <button
          type="button"
          // Hidden in the iOS app, which sells nothing (lib/storePolicy.ts).
          data-sells=""
          onClick={() => {
            close();
            trackEvent("pro_button_clicked", { offer: offer.label });
            offer.onPress("group_menu");
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          <offer.Icon className={`h-4 w-4 shrink-0 ${offer.iconClassName}`} />
          {offer.label}
        </button>
      )}

      <a
        href="https://discord.gg/nemtudo"
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-lg px-2 py-2 text-sm font-medium text-red-600 transition hover:bg-red-50 dark:text-red-500 dark:hover:bg-red-950/40"
      >
        {t("watch.watchRoom.reportABug")}
      </a>

      {settingsHub ? (
        <button
          type="button"
          onClick={() => {
            close();
            openSettings("group", "general");
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          <MdOutlineSettings className="h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" />
          <span className="flex-1">{t("settingsHub.title")}</span>
          <NewBadge id={SETTINGS_HUB_BADGE} />
        </button>
      ) : (
        <>
          <div className="my-2 border-t border-zinc-200 dark:border-zinc-800" />

          <div className="mb-1 px-1">
            <p className="mb-1.5 text-xs font-semibold text-zinc-500 dark:text-zinc-400">{t("common.theme")}</p>
            <ThemeSegmented />
          </div>
          <RoomThemeToggle />

          <div className="my-2 border-t border-zinc-200 dark:border-zinc-800" />

          <DoubleClickFocusToggle />
          <ProfileSongToggle />
          <SoundEffectsToggle />
          <OpenRoomsInAppToggle />
        </>
      )}
    </>
  );

  return (
    <>
      <Popover
        open={isDesktopLayout && open}
        onClose={close}
        placement="bottom-end"
        tooltip={t("watch.watchRoom.moreOptions")}
        content={
          <div className="flex max-h-[80dvh] w-80 flex-col gap-1 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-3 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
            {items}
          </div>
        }
      >
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={t("watch.watchRoom.moreOptions")}
          className={`shrink-0 rounded-lg border p-2 transition ${open
            ? "border-zinc-400 bg-zinc-100 text-zinc-900 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"
            : "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
            }`}
        >
          <MoreIcon className="h-5 w-5" />
        </button>
      </Popover>
      {!isDesktopLayout && (
        <MobileSheet open={open} onClose={close} title={t("watch.watchRoom.moreOptions")}>
          <div className="flex flex-col gap-1 pb-2">{items}</div>
        </MobileSheet>
      )}
    </>
  );
}
