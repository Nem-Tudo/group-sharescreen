"use client";

import { useState } from "react";
import useNtPopups from "ntpopups";
import {
  MdAdd,
  MdArrowBack,
  MdChatBubbleOutline,
  MdContentCopy,
  MdExpandMore,
  MdLink,
  MdMoreVert,
  MdPeopleOutline,
  MdPushPin,
  MdSearch,
  MdPersonAdd,
  MdSettings,
  MdShare,
  MdVolumeUp,
} from "react-icons/md";
import { MobileSheet } from "@/components/MobileSheet";
import { GroupHeaderMenu } from "@/components/groups/GroupHeaderMenu";
import { NotificationInboxBell } from "@/components/NotificationInboxBell";
import { GroupIcon } from "@/components/groups/GroupIcon";
import { GroupName } from "@/components/groups/GroupName";
import { GroupSwitcher } from "@/components/groups/GroupSwitcher";
import { GroupMenu, GroupRoomsPanel } from "@/components/groups/GroupSidebar";
import { useOpenChannelSettings } from "@/components/groups/ChannelSettingsDialog";
import { copyText } from "@/lib/clipboard";
import { GROUPS_EXPLORE_PATH, groupPath, type GroupsRoute } from "@/lib/groupLinks";
import { GlobeIcon } from "@/components/icons";
import { GroupBannerTip, useGroupBannerTip } from "@/components/groups/GroupBannerTip";
import { useOpenGroupSettings } from "@/components/groups/PermissionOverrides";
import { useGroupNavigation } from "@/lib/groupNavigation";
import { canManage } from "@/lib/groupPermissions";
import type { GroupChannel, GroupDetail } from "@/lib/groupsApi";
import { canShareNatively, haptic, shareLink } from "@/lib/nativeApp";
import { useT, useTCount } from "@/lib/useI18n";
import { openMessageFinder } from "@/lib/messageFinder";
import { trackFeatureEvent } from "@/lib/features";

/**
 * The experiment: on a phone, a drag from left to right across a room goes up
 * to the group's rooms, like the back arrow (see GroupAppShell). The arrow is
 * counted too, in both groups, to compare against.
 */
export const SWIPE_ROOMS_FEATURE = "group-swipe-rooms";
export const SWIPE_ROOMS_EVENTS = { swipe: "rooms_open.swipe", button: "rooms_open.button" } as const;

/**
 * The experiment: that same drag with the room following the finger and the
 * rooms showing underneath (see lib/useSwipeBack), instead of nothing moving
 * until the finger lifts. Trips by either gesture and by the arrow count on
 * both sides; `cancel` (let go halfway) only exists where the room follows.
 */
export const SWIPE_FOLLOW_FEATURE = "group-swipe-follow";
export const SWIPE_FOLLOW_EVENTS = {
  open: "swipe_follow_open",
  cancel: "swipe_follow_cancel",
  button: "swipe_follow_button",
} as const;

// The groups on a phone, laid out the way a chat app is: a screen per level.
//
//   /groups            your groups (GroupsHome), with the bottom tabs
//   /groups/:id        the group's rooms, as the page itself (GroupMobileHome)
//   /groups/:id/:room  the room, full screen, with a back arrow to the rooms
//
// On a desktop /groups/:id goes straight on to the room last opened, because
// the rooms are a column beside it there. On a phone that column is this
// page, and jumping past it meant the only way to another room was a drawer
// behind a button.

const barButton =
  "flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-700 transition active:bg-zinc-200 dark:text-zinc-300 dark:active:bg-zinc-800";

/**
 * The group shell's top bar below lg: a back arrow and where you are, and the
 * few things that belong up there. The call's own buttons are portalled into
 * `rightSlot` by the room, as on the desktop bar.
 */
export function GroupMobileBar({
  route,
  detail,
  channel,
  setRightSlot,
  setEndSlot,
  setCenterSlot,
  onOpenMembers,
  voiceVisible,
}: {
  /** Whether a voice room is the page — it brings its own "more options" then. */
  voiceVisible: boolean;
  route: GroupsRoute | null;
  detail: GroupDetail | null;
  channel: GroupChannel | null;
  setRightSlot: (el: HTMLDivElement | null) => void;
  setEndSlot: (el: HTMLDivElement | null) => void;
  setCenterSlot: (el: HTMLDivElement | null) => void;
  onOpenMembers: () => void;
}) {
  const t = useT();
  const navigation = useGroupNavigation();
  const { openPopup } = useNtPopups();
  const [roomMenu, setRoomMenu] = useState(false);
  const kind = route?.kind ?? "home";
  const groupId = route && (route.kind === "group" || route.kind === "room") ? route.groupId : null;

  const back = () => {
    haptic("tap");
    if (kind === "room" && groupId) {
      // A voice room has no swipe (see GroupAppShell), so it is no comparison.
      if (!voiceVisible) {
        trackFeatureEvent(SWIPE_ROOMS_EVENTS.button, { feature: SWIPE_ROOMS_FEATURE });
        trackFeatureEvent(SWIPE_FOLLOW_EVENTS.button, { feature: SWIPE_FOLLOW_FEATURE });
      }
      navigation.push(groupPath(groupId));
    }
    else navigation.push("/groups");
  };

  return (
    <div className="flex h-12 items-center gap-1">
      {kind !== "home" && (
        <button type="button" onClick={back} aria-label={t("common.back")} className={`${barButton} -ml-1.5`}>
          <MdArrowBack className="h-6 w-6" />
        </button>
      )}

      <div className="flex min-w-0 flex-1 items-center gap-2">
        {kind === "home" || kind === "rooms" || kind === "explore" ? (
          <h1 className="truncate px-1 text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            {kind === "rooms"
              ? t("groups.roomsTab.title")
              : kind === "explore"
                ? t("groups.groupDialogs.exploreGroups")
                : t("common.groups")}
          </h1>
        ) : kind === "group" ? (
          <GroupSwitcher
            activeGroupId={groupId}
            fallbackName={detail?.group.name}
            fallbackIconUrl={detail?.group.iconUrl}
            fallbackFlags={detail?.group.flags}
            visibility={detail?.group.visibility}
            auraLevel={detail?.group.aura?.level}
          />
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            {channel?.kind === "voice" ? (
              <MdVolumeUp className="h-5 w-5 shrink-0 text-emerald-600" />
            ) : (
              <MdChatBubbleOutline className="h-5 w-5 shrink-0 text-zinc-500" />
            )}
            <div className="min-w-0">
              <p className="truncate text-[15px] font-semibold leading-tight text-zinc-950 dark:text-zinc-50">
                {channel?.name ?? t("common.room")}
              </p>
              {detail && (
                <p className="truncate text-xs leading-tight text-zinc-500 dark:text-zinc-400">{detail.group.name}</p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Kept for the room to portal into, as on the desktop bar; the
          controls themselves are the bottom bar on a phone (see WatchRoom). */}
      <div ref={setCenterSlot} className="hidden" />

      <div className="flex shrink-0 items-center gap-0.5">
        <div ref={setRightSlot} className="contents" />
        {kind === "room" && channel?.kind === "text" && detail && (
          <>
            <button type="button" onClick={onOpenMembers} aria-label={t("common.members")} className={barButton}>
              <MdPeopleOutline className="h-6 w-6" />
            </button>
            <button
              type="button"
              onClick={() => setRoomMenu(true)}
              aria-label={t("mobile.roomOptions")}
              className={barButton}
            >
              <MdMoreVert className="h-6 w-6" />
            </button>
            <RoomOptionsSheet
              open={roomMenu}
              onClose={() => setRoomMenu(false)}
              detail={detail}
              channel={channel}
              onOpenMembers={onOpenMembers}
            />
          </>
        )}
        {/* The list of groups (see GroupsMobileList): the ways to more of
            them, where a chat app puts "new chat". */}
        {kind === "home" && (
          <>
            <button
              type="button"
              onClick={() => {
                haptic("tap");
                navigation.push(GROUPS_EXPLORE_PATH);
              }}
              aria-label={t("groups.groupDialogs.exploreGroups")}
              className={barButton}
            >
              <GlobeIcon className="h-6 w-6" />
            </button>
            <button
              type="button"
              onClick={() => {
                haptic("tap");
                void openPopup("add_group", { data: {} });
              }}
              aria-label={t("groups.homeGroupsPanel.addGroup")}
              className={barButton}
            >
              <MdAdd className="h-6 w-6" />
            </button>
          </>
        )}
        {kind !== "room" && <NotificationInboxBell />}
        {/* The voice room's "more options", last — see CallChrome.headerSlots.end. */}
        <div ref={setEndSlot} className="contents" />
        {/* The bar's own copy while no voice room is on screen. Not in a text
            room, whose ⋮ above is already its menu — two of them side by side
            would be a guessing game. */}
        {!voiceVisible && !(kind === "room" && channel?.kind === "text") && <GroupHeaderMenu />}
      </div>
    </div>
  );
}

const noSlot = () => {};

/**
 * The group's own page, drawn under a room being dragged away (see
 * lib/useSwipeBack): the same bar and the same rooms the drag lands on, in the
 * place the shell occupies, so the page that takes over is already there.
 * Only to be looked at — it is inert, and gone once the drag is over.
 */
export function GroupMobilePeek({
  detail,
  rect,
  strip,
}: {
  detail: GroupDetail;
  /** Where the shell is on screen, and how tall the music bars in it are. */
  rect: { top: number; left: number; width: number; height: number; music: number };
  /** The call's strip under the bar, when there is one. */
  strip: React.ReactNode;
}) {
  return (
    <div
      aria-hidden
      inert
      data-room-page=""
      style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
      className="fixed flex flex-col overflow-hidden bg-zinc-50 select-none dark:bg-black"
    >
      <div className="shrink-0 border-b border-black/10 bg-white px-2 dark:border-white/10 dark:bg-zinc-950">
        <GroupMobileBar
          route={{ kind: "group", groupId: detail.group.id }}
          detail={detail}
          channel={null}
          setRightSlot={noSlot}
          setEndSlot={noSlot}
          setCenterSlot={noSlot}
          onOpenMembers={noSlot}
          voiceVisible={false}
        />
      </div>
      {rect.music > 0 && <div className="shrink-0" style={{ height: rect.music }} />}
      {strip}
      <GroupMobileHome detail={detail} onOpenMembers={noSlot} />
      {/* Cleared by lib/useSwipeBack as the drag goes on. */}
      <div data-swipe-shade="" className="pointer-events-none absolute inset-0 bg-[#000] opacity-35" />
    </div>
  );
}

/** A text room's own menu — what right-clicking its title does on a desktop. */
function RoomOptionsSheet({
  open,
  onClose,
  detail,
  channel,
  onOpenMembers,
}: {
  open: boolean;
  onClose: () => void;
  detail: GroupDetail;
  channel: GroupChannel;
  onOpenMembers: () => void;
}) {
  const t = useT();
  const openChannelSettings = useOpenChannelSettings();
  const groupId = detail.group.id;
  const link = typeof window === "undefined" ? "" : `${window.location.origin}/groups/${groupId}/${channel.id}`;
  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <MobileSheet open={open} onClose={onClose} title={channel.name}>
      <div className="flex flex-col pb-1">
        {canShareNatively() && (
          <SheetRow
            icon={MdShare}
            label={t("mobile.share")}
            onClick={act(() => void shareLink({ title: channel.name, url: link }))}
          />
        )}
        <SheetRow icon={MdLink} label={t("groups.groupRail.copyLink")} onClick={act(() => void copyText(link))} />
        <SheetRow icon={MdContentCopy} label={t("groups.memberMenu.copyId")} onClick={act(() => void copyText(channel.id))} />
        <SheetRow icon={MdPeopleOutline} label={t("groups.textChannelView.groupMembers")} onClick={act(onOpenMembers)} />
        {/* The room's own panel, opened from here because a phone's title bar
            belongs to this shell rather than to the room (see
            lib/messageFinder's note on the request store). */}
        <>
          <SheetRow
            icon={MdPushPin}
            label={t("messageFinder.pinned")}
            onClick={act(() => openMessageFinder(channel.id, "pins"))}
          />
          <SheetRow
            icon={MdSearch}
            label={t("messageFinder.search")}
            onClick={act(() => openMessageFinder(channel.id, "search"))}
          />
        </>
        {canManage(detail, "manageChannels") && (
          <SheetRow
            icon={MdSettings}
            label={t("groups.groupSidebar.roomSettings")}
            onClick={act(() => openChannelSettings(groupId, channel.id))}
          />
        )}
      </div>
    </MobileSheet>
  );
}

function SheetRow({
  icon: Icon,
  label,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-medium text-zinc-800 transition active:bg-zinc-100 dark:text-zinc-200 dark:active:bg-zinc-900"
    >
      <Icon className="h-5 w-5 shrink-0 opacity-75" />
      {label}
    </button>
  );
}

/**
 * /groups/:id on a phone: the group, and its rooms as the page. Tapping a room
 * opens it full screen; the back arrow there returns here.
 */
export function GroupMobileHome({ detail, onOpenMembers }: { detail: GroupDetail; onOpenMembers: () => void }) {
  const t = useT();
  const tc = useTCount();
  const { openPopup } = useNtPopups();
  const { group } = detail;
  const canInvite = canManage(detail, "createInvites");
  // "Novo: banner do grupo", under the name.
  const bannerTip = useGroupBannerTip(detail);
  const openGroupSettings = useOpenGroupSettings();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="flex flex-col gap-3 p-3">
        {/* The group's banner, edge to edge of the card under it (see
            GroupInfo.bannerUrl) — the first thing a phone shows of the group,
            the way a Discord server's page does. */}
        {group.bannerUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- a CDN picture of any shape
          <img
            src={group.bannerUrl}
            alt=""
            draggable={false}
            className="-mb-6 aspect-video w-full rounded-2xl object-cover"
          />
        )}
        <section className="relative flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-950">
          <GroupIcon name={group.name} iconUrl={group.iconUrl} seed={group.id} size={52} className="rounded-2xl" />
          <div className="min-w-0 flex-1">
            {/* The group's options drop down from its name, as atop the rooms on a desktop. */}
            <span
              className="relative flex max-w-full"
              onClickCapture={() => {
                if (bannerTip.show) bannerTip.clicked();
              }}
            >
              <GroupMenu
                detail={detail}
                className={`-mx-1 flex max-w-full items-center gap-0.5 rounded-lg px-1 text-base font-semibold text-zinc-950 transition active:bg-zinc-100 dark:text-zinc-50 dark:active:bg-zinc-900 ${
                  bannerTip.show ? "ring-2 ring-blue-500" : ""
                }`}
              >
                <GroupName name={group.name} flags={group.flags} />
                <MdExpandMore className="h-5 w-5 shrink-0 text-zinc-500" />
              </GroupMenu>
            </span>
            {bannerTip.show && (
              <span className="relative block">
                <GroupBannerTip
                  groupName={group.name}
                  className="left-0 top-2"
                  onDismiss={bannerTip.dismiss}
                  onOpen={() => {
                    bannerTip.clicked();
                    openGroupSettings(group.id, "overview");
                  }}
                />
              </span>
            )}
            {group.description && (
              <p className="line-clamp-2 text-sm text-zinc-600 dark:text-zinc-400">{group.description}</p>
            )}
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{tc("mobile.memberCount", group.memberCount)}</p>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-2">
          {canInvite && (
            <button
              type="button"
              onClick={() => void openPopup("group_invite", { data: { groupId: group.id, groupName: group.name } })}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white transition active:scale-[0.98]"
            >
              <MdPersonAdd className="h-5 w-5" />
              {t("groups.groupSidebar.invite")}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenMembers}
            className={`flex items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm font-semibold text-zinc-800 transition active:scale-[0.98] dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 ${
              canInvite ? "" : "col-span-2"
            }`}
          >
            <MdPeopleOutline className="h-5 w-5" />
            {t("common.members")}
          </button>
        </div>

        <section className="rounded-2xl border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-950">
          <GroupRoomsPanel bare detail={detail} activeChannelId={null} />
        </section>
      </div>
    </div>
  );
}
