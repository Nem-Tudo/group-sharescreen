"use client";

import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type MouseEvent, type ReactNode } from "react";
import useNtPopups from "ntpopups";
import {
  MdAdd,
  MdAutoAwesome,
  MdCallEnd,
  MdChatBubbleOutline,
  MdCheck,
  MdContentCopy,
  MdCreateNewFolder,
  MdDeleteOutline,
  MdDoneAll,
  MdEdit,
  MdSwapVert,
  MdExpandMore,
  MdHeadsetOff,
  MdLink,
  MdLock,
  MdLogout,
  MdMic,
  MdMicOff,
  MdMusicNote,
  MdNotificationsActive,
  MdNotificationsOff,
  MdPalette,
  MdPersonAdd,
  MdSettings,
  MdSmartToy,
  MdUnfoldLess,
  MdUnfoldMore,
  MdVideocam,
  MdVolumeUp,
} from "react-icons/md";
import { LuPanelLeftClose } from "react-icons/lu";
import { Popover, Tooltip } from "@/components/Tooltip";
import { MobileSheet } from "@/components/MobileSheet";
import { UserAvatar } from "@/components/UserAvatar";
import {
  createCategory,
  createChannel,
  deleteCategory,
  deleteChannel,
  leaveGroup,
  renameCategory,
  setCategoryTextFirst,
  setGroupLayout,
  setGroupNotify,
  type GroupCategory,
  type GroupChannel,
  type GroupChannelKind,
  type GroupDetail,
  type GroupNotifyLevel,
  type GroupVoiceParticipant,
} from "@/lib/groupsApi";
import { groupPath, groupVoiceHandle } from "@/lib/groupLinks";
import { useGroupNavigation } from "@/lib/groupNavigation";
import { canInChannel, canManage, managesAnything, roleColorOf } from "@/lib/groupPermissions";
import { prefetchChannel } from "@/lib/groupCache";
import { prefetchUserProfile } from "@/lib/userProfile";
import {
  forgetGroup,
  markChannelAsRead,
  markGroupRead,
  patchGroupDetail,
  refreshGroup,
  setChannelMutedFor,
  useGroupsSlice,
} from "@/lib/useGroups";
import { openContextMenu } from "@/lib/contextMenu";
import { copyText } from "@/lib/clipboard";
import { useCollapsedCategories } from "@/lib/groupCollapse";
import {
  applySections,
  buildSections,
  dropOnChannel,
  moveCategory,
  moveChannel,
  kindsInOrder,
  toPayload,
  type LayoutSection,
} from "@/lib/groupLayout";
import { GroupBannerTip, useGroupBannerTip } from "@/components/groups/GroupBannerTip";
import { GroupLink } from "@/components/groups/GroupLink";
import { GroupName } from "@/components/groups/GroupName";
import { clickPerson, contextPerson } from "@/components/groups/groupProfile";
import { useOpenChannelSettings } from "@/components/groups/ChannelSettingsDialog";
import { useOpenCategorySettings } from "@/components/groups/CategorySettingsDialog";
import {
  requestGroupVoiceFocus,
  setGroupVoiceSession,
  useGroupVoiceControls,
  useGroupVoiceLive,
  useGroupVoiceSession,
  type GroupVoiceLivePerson,
} from "@/lib/groupVoiceSession";
import { useSpeaking } from "@/lib/useSpeaking";
import { VolumeSlider } from "@/components/VolumeSlider";
import { MAX_GAIN } from "@/lib/audioGain";
import { callNameFor, callPathFor, endCall, useCallSession } from "@/lib/callSession";
import { playHangUpSound } from "@/lib/soundEffects";
import { useAuth } from "@/lib/AuthContext";
import { hasFeature } from "@/lib/entitlements";
import { openProModal } from "@/lib/proModal";
import { trackFeatureEvent, useFeature } from "@/lib/features";
import { GROUP_AURA_BADGE, GROUP_AURA_FEATURE } from "@/lib/groupAura";
import { NewBadge } from "@/components/NewBadge";
import { StreamPreviewHover } from "@/components/groups/StreamPreviewHover";
import { STREAM_PREVIEW_EVENTS, STREAM_PREVIEW_FEATURE } from "@/lib/streamPreview";
import { GROUP_MOVE_FEATURE, canMoveTo, mayMoveMember, moveGroupMember } from "@/lib/groupMove";
import { isVoiceRoomFullFor, trackVoiceLimitBlocked, userLimitOf } from "@/lib/groupVoiceLimit";
import { useT } from "@/lib/useI18n";
import { translate } from "@/lib/i18n";
import { avatarShapeClass } from "@/lib/avatarShape";

// The pieces of a group's screen around the conversation itself:
//
//   GroupRoomsPanel — the group's rooms, in a card like the room's participant
//                     list: the rooms without a category, then each category
//                     (folded away or open, remembered per browser). In each,
//                     voice rooms first and as cards of their own, with who
//                     is in each — being in a call together is what GoLive is
//                     for — and the text rooms as a plain list under them.
//                     The owner and admins drag rooms and categories around.
//   GroupMenu       — the group's name atop the rooms, dropping down its
//                     settings, theme, notifications and leaving.
//   GroupActions    — inviting, on the top bar's right-hand side.
//   VoiceControls   — the call, from anywhere in the group, drawn like the
//                     room's own mid-call controls.

const NOTIFY_LABELS: Record<GroupNotifyLevel, string> = {
  get all() { return translate("groups.groupSidebar.allMessages"); },
  get mentions() { return translate("groups.groupSidebar.mentionsAndRepliesOnly"); },
  get none() { return translate("groups.groupSidebar.nothing"); },
};

const menuItemClass =
  "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-zinc-700 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-200 dark:hover:bg-zinc-900";

/**
 * "Explorar bots" for this group (see BotExplorerDialog). Adding one is "manage
 * group" — the same switch the API's POST /groups/:id/bots checks.
 */
function useOpenBotExplorer(detail: GroupDetail) {
  const { openPopup } = useNtPopups();
  return () =>
    void openPopup("bot_explorer", {
      data: {
        groupId: detail.group.id,
        groupName: detail.group.name,
        canAdd: canManage(detail, "manageGroup"),
        canKick: canManage(detail, "kickMembers"),
      },
    });
}

function useOpenSettings(groupId: string) {
  const { openPopup } = useNtPopups();
  return (tab?: string) =>
    void openPopup("group_settings", {
      maxWidth: "min(46rem, calc(100vw - 2rem))",
      width: "min(46rem, calc(100vw - 2rem))",
      maxHeight: "90dvh",
      data: { groupId, tab },
    });
}

// ─── Rooms ───────────────────────────────────────────────────────────────

/**
 * A person in a room you are not in, as the server described them — in the
 * same shape as the call's own (GroupVoiceLivePerson), so one row draws both.
 * Fields an older API does not send read as off; "screen" falls back to
 * "sharing", which is what the row showed before cameras had their own icon.
 */
function fromServerPresence(person: GroupVoiceParticipant): GroupVoiceLivePerson {
  return {
    userId: person.userId,
    name: person.name,
    avatarUrl: person.avatarUrl,
    mic: person.mic && !person.silenced,
    silenced: person.silenced === true,
    deafened: person.deafened ?? false,
    camera: person.camera ?? false,
    screen: person.screen ?? person.sharing,
    micStream: null,
  };
}

/**
 * One person under a voice room: a green ring round their face and their name
 * in green while they are speaking, like the call's own participant list
 * (only ever in the room you are in — nobody else's audio reaches
 * this tab), and what they have on, the way the call's participant list says
 * it. A closed mic and deafened are two icons, side by side when both are true
 * — which is the usual case, since deafening closes the mic.
 */
const VoicePersonRow = memo(function VoicePersonRow({
  person,
  color = null,
  groupId,
  channelId = null,
  onNavigate,
  dragProps,
  dimmed = false,
}: {
  person: GroupVoiceLivePerson;
  /**
   * Makes them something to pick up and drop on another voice room — for
   * whoever may move them (see lib/groupMove). Absent for everybody else.
   */
  dragProps?: {
    draggable: true;
    onDragStart: (e: DragEvent<HTMLLIElement>) => void;
    onDragEnd: () => void;
  };
  /** They are the one being dragged. */
  dimmed?: boolean;
  color?: string | null;
  groupId: string;
  /**
   * The room they are in, when this viewer may go in — what makes their
   * "ao vivo" badge a way to watch them. Null in a room without "Conectar",
   * where the badge only says so.
   */
  channelId?: string | null;
  onNavigate?: () => void;
}) {
  const t = useT();
  const navigation = useGroupNavigation();
  const speaking = useSpeaking(person.micStream);
  // Only for somebody else in the room you are in (see
  // GroupVoiceLivePerson.audio) — and only once the call has published how to
  // change it.
  const controls = useGroupVoiceControls();
  const audio = controls ? person.audio : undefined;
  const target = {
    id: person.userId,
    name: person.name,
    avatarUrl: person.avatarUrl,
    guest: person.userId.startsWith("guest:"),
  };
  return (
    // The profile link and the volume sit side by side rather than one inside
    // the other: the slider has buttons of its own, and a button inside a
    // button is not something a browser will build.
    <li className={`flex items-center gap-0.5 ${dimmed ? "opacity-40" : ""}`} {...dragProps}>
      <button
        type="button"
        onClick={(e) => clickPerson(e, target)}
        onContextMenu={(e) => contextPerson(e, target)}
        onMouseEnter={() => prefetchUserProfile(person.userId)}
        title={t("groups.people.profileHint")}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
      >
        <span
          className={`flex shrink-0 ${avatarShapeClass(person.avatarUrl)} transition-shadow duration-150 ${
            speaking ? "ring-2 ring-emerald-500" : "ring-0 ring-transparent"
          }`}
        >
          <UserAvatar src={person.avatarUrl} name={person.name} size={18} />
        </span>
        <span
          className={`min-w-0 flex-1 truncate transition-colors duration-150 ${
            speaking ? "font-medium text-emerald-600 dark:text-emerald-500" : ""
          }`}
          // Their highest coloured role's colour — green wins while they speak.
          style={!speaking && color ? { color } : undefined}
        >
          {person.name}
        </span>
        {person.screen && !channelId && (
          <span className="shrink-0 rounded bg-red-600 px-1 py-px text-[9px] font-bold uppercase text-white">
            {t("groups.groupSidebar.live")}
          </span>
        )}
        {person.camera && (
          <MdVideocam className="h-3.5 w-3.5 shrink-0 opacity-70" title={t("groups.groupSidebar.cameraOn")} aria-label={t("groups.groupSidebar.cameraOn")} />
        )}
        {person.silenced ? (
          <MdMicOff
            className="h-3.5 w-3.5 shrink-0 text-red-500"
            title={t("participantRow.mutedByAdmin", { name: person.name })}
            aria-label={t("participantRow.mutedByAdmin", { name: person.name })}
          />
        ) : (
          !person.mic && (
            <MdMicOff
              className="h-3.5 w-3.5 shrink-0 opacity-60"
              title={t("groups.groupSidebar.microphoneOff")}
              aria-label={t("groups.groupSidebar.microphoneOff")}
            />
          )
        )}
        {person.deafened && (
          <MdHeadsetOff className="h-3.5 w-3.5 shrink-0 opacity-60" title={t("groups.groupSidebar.deafened")} aria-label={t("groups.groupSidebar.deafened")} />
        )}
      </button>
      {/* Its own button beside the profile one, not inside it (a button in a
          button is not something a browser will build): opens their room with
          their transmission on the stage — the room decides which tile that
          is, see WatchRoom's focusRequest. The request goes in before the
          navigation, so a room that mounts on arrival already finds it. */}
      {person.screen && channelId && (
        <button
          type="button"
          onClick={() => {
            requestGroupVoiceFocus(groupVoiceHandle(channelId), person.userId);
            onNavigate?.();
            navigation.push(groupPath(groupId, channelId));
          }}
          title={t("groups.groupSidebar.watchLive", { name: person.name })}
          aria-label={t("groups.groupSidebar.watchLive", { name: person.name })}
          className="shrink-0 cursor-pointer rounded bg-red-600 px-1 py-px text-[9px] font-bold uppercase text-white transition hover:bg-red-700"
        >
          {t("groups.groupSidebar.live")}
        </button>
      )}
      {/* This listener's own dial for them — the same control, and the same
          saved value, as the participant list's (see ParticipantRow). */}
      {audio && controls && (
        <VolumeSlider
          value={audio.volume}
          label={t("common.nameSAudioVolume", { name: person.name })}
          onChange={(volume) => controls.setPersonVolume(person.userId, volume)}
          muted={audio.muted}
          onToggleMute={() => controls.togglePersonMute(person.peerId ?? person.userId)}
          collapseOnIdle
          max={MAX_GAIN}
          className="shrink-0 text-zinc-400 dark:text-zinc-500"
        />
      )}
    </li>
  );
});

/** What is being dragged in the rooms list, and where it would land. */
type RoomDrag =
  | { type: "channel"; id: string }
  | { type: "category"; id: string }
  // Somebody in a call, on their way to another voice room — see lib/groupMove.
  | { type: "person"; userId: string; fromChannelId: string };
type DropHint =
  | { type: "before" | "after"; channelId: string }
  | { type: "into"; categoryId: string | null }
  | { type: "category-before" | "category-after"; categoryId: string }
  | { type: "categories-top" };

// The line a drop would land on — drawn at the top or bottom edge of a row.
const dropLine = "pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-emerald-500";

// How many rooms the card always has room for, however much the ad under it
// would like — see onMinHeight.
const MIN_VISIBLE_ROOMS = 5;
/** The banner over the rooms column, at most this tall… */
const BANNER_MAX_PX = 150;
/** …and, folded by scrolling, never shorter than the header drawn on it. */
const BANNER_MIN_PX = 48;

export function GroupRoomsPanel({
  detail,
  activeChannelId,
  onNavigate,
  onMinHeight,
  onCollapse,
  bare = false,
}: {
  detail: GroupDetail;
  activeChannelId: string | null;
  onNavigate?: () => void;
  /**
   * Folds this column and the rail of groups away, for the call on screen —
   * see the shell's columnsCollapsed. Absent whenever that is not on offer.
   */
  onCollapse?: () => void;
  /**
   * How tall the card has to be to show its first MIN_VISIBLE_ROOMS rooms (all
   * of them, when there are fewer), told again whenever that changes — for the
   * shell, which keeps the ad under the card from taking that space.
   */
  onMinHeight?: (px: number) => void;
  /** Without the card around it — for the phone's sheet, which is already one. */
  bare?: boolean;
}) {
  const t = useT();
  const navigation = useGroupNavigation();
  const { openPopup } = useNtPopups();
  const session = useGroupVoiceSession();
  const live = useGroupVoiceLive();
  const openChannelSettings = useOpenChannelSettings();
  const openCategorySettings = useOpenCategorySettings();
  const openBotExplorer = useOpenBotExplorer(detail);
  const [addOpen, setAddOpen] = useState(false);
  // What the inline form is making, and where: a room of a kind in a
  // category (null for none), or a category.
  const [creating, setCreating] = useState<{ kind: GroupChannelKind | "category"; categoryId: string | null } | null>(
    null
  );
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A category's "+" menu, its options menu, and the one being renamed.
  const [categoryAddOpen, setCategoryAddOpen] = useState<string | null>(null);
  const [categoryMenuOpen, setCategoryMenuOpen] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const [drag, setDrag] = useState<RoomDrag | null>(null);
  const [hint, setHint] = useState<DropHint | null>(null);
  // The voice room a person being dragged would be moved to.
  const [moveOver, setMoveOver] = useState<string | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);

  const { group, channels, voice, voiceRooms: voiceRoomStates } = detail;
  // Creating, renaming, moving and configuring rooms — "Gerenciar salas".
  const isManager = canManage(detail, "manageChannels");
  // A room's settings also hold its webhooks, so whoever manages webhooks
  // (without managing rooms) gets the gear too — and sees only that tab.
  const canOpenRoomSettings = isManager || canManage(detail, "manageWebhooks");
  // Dragging somebody in a call onto another voice room moves them, the same
  // as the member menu's "Mover para" (see lib/groupMove). Exposure is counted
  // by that menu, not here.
  const moveFeature = useFeature(GROUP_MOVE_FEATURE, { group: group.id, track: false });
  const canDragMembers = moveFeature.enabled && canManage(detail, "moveMembers");
  // Hovering a voice room where somebody is transmitting shows a still of it
  // (see lib/streamPreview). Exposure is counted by the card when it opens.
  const streamPreviewOn = useFeature(STREAM_PREVIEW_FEATURE, { group: group.id, track: false }).enabled;
  const { collapsed, toggle: toggleCollapsed } = useCollapsedCategories(group.id);
  const sections = useMemo(() => buildSections(channels, detail.categories ?? []), [channels, detail.categories]);
  const hasCategories = sections.length > 1;

  // What onMinHeight reports: down to the bottom of the fifth room's own row —
  // its name, not the people under it, though the people in the rooms above
  // it do count — plus the card's header, padding and border. Read in the
  // list's own coordinates (the scroll added back), so neither scrolling nor
  // the height the card ends up with moves it. Rooms folded away in a
  // category are not drawn, and so are not counted.
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // The banner (see GroupInfo.bannerUrl): 16:9 of the column, up to
  // BANNER_MAX_PX, and folding away as the rooms scroll — down to the height
  // of the header on it, which always keeps a picture behind it. Set on the
  // element directly: a re-render of the whole list per scrolled pixel is
  // what this must not cost.
  const bannerUrl = detail.group.bannerUrl ?? null;
  const bannerRef = useRef<HTMLDivElement | null>(null);
  // "Novo: banner do grupo" (experiment group-banner-tip), on the name.
  const bannerTip = useGroupBannerTip(detail);
  useEffect(() => {
    const scroller = scrollRef.current;
    const banner = bannerRef.current;
    if (!scroller || !banner || !bannerUrl) return;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const full = Math.min(BANNER_MAX_PX, Math.round((banner.offsetWidth * 9) / 16));
      const height = Math.max(BANNER_MIN_PX, full - scroller.scrollTop);
      const value = `${height}px`;
      if (banner.style.height !== value) banner.style.height = value;
      // Folded, the picture steps back behind the header on it: blurred and
      // faded, in proportion to how far it has folded. Scaled up a touch as
      // it blurs, so the blur never pulls a dark edge in from outside.
      const folded = full > BANNER_MIN_PX ? (full - height) / (full - BANNER_MIN_PX) : 0;
      const image = banner.querySelector<HTMLImageElement>("img");
      if (image) {
        image.style.filter = folded > 0 ? `blur(${(folded * 6).toFixed(2)}px)` : "";
        image.style.opacity = folded > 0 ? (1 - folded * 0.55).toFixed(3) : "";
        image.style.transform = folded > 0 ? `scale(${(1 + folded * 0.08).toFixed(3)})` : "";
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    apply();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // The column can be dragged wider or narrower (see ColumnResize).
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onScroll);
    observer?.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [bannerUrl]);
  useEffect(() => {
    const scroller = scrollRef.current;
    const card = scroller?.parentElement;
    const list = scroller?.firstElementChild;
    if (!onMinHeight || !scroller || !card || !list) return;
    const measure = () => {
      const rows = list.querySelectorAll("[data-room-head]");
      const last = rows[Math.min(rows.length, MIN_VISIBLE_ROOMS) - 1];
      if (!last) {
        onMinHeight(0);
        return;
      }
      const rowBottom = last.getBoundingClientRect().bottom - card.getBoundingClientRect().top + scroller.scrollTop;
      // The card's top border standing in for its bottom one: the same line.
      const below = parseFloat(getComputedStyle(scroller).paddingBottom) + card.clientTop;
      onMinHeight(Math.ceil(rowBottom + below));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => {
      observer.disconnect();
      onMinHeight(0);
    };
  }, [onMinHeight]);

  function startCreating(kind: GroupChannelKind | "category", categoryId: string | null = null) {
    setAddOpen(false);
    setCategoryAddOpen(null);
    setCreating({ kind, categoryId });
    setNewName("");
    setCreateError(null);
    // Making a room in a folded category unfolds it, so the room is seen landing.
    if (categoryId && collapsed.includes(categoryId)) toggleCollapsed(categoryId);
  }

  async function submitNew(e: FormEvent) {
    e.preventDefault();
    if (!creating || !newName.trim() || busy) return;
    setBusy(true);
    if (creating.kind === "category") {
      const result = await createCategory(group.id, newName.trim());
      setBusy(false);
      if (!result.ok) {
        setCreateError(result.error);
        return;
      }
      setCreating(null);
      setNewName("");
      await refreshGroup(group.id);
      return;
    }
    const result = await createChannel(group.id, creating.kind, newName.trim(), creating.categoryId);
    setBusy(false);
    if (!result.ok) {
      setCreateError(result.error);
      return;
    }
    setCreating(null);
    setNewName("");
    setCreateError(null);
    await refreshGroup(group.id);
    // A new text room opens. A new voice room only appears in the list:
    // opening a voice room is joining its call, and making one is not a
    // request to be in it.
    if (result.channel.kind !== "text") return;
    onNavigate?.();
    navigation.push(groupPath(group.id, result.channel.id));
  }

  async function submitRename(e: FormEvent) {
    e.preventDefault();
    if (!renaming || !renaming.draft.trim()) return;
    const { id, draft } = renaming;
    setRenaming(null);
    const result = await renameCategory(group.id, id, draft.trim());
    if (!result.ok) setLayoutError(result.error);
    await refreshGroup(group.id);
  }

  /**
   * Text rooms above the voice rooms in this category, or back the way it was
   * (GroupCategory.textFirst). Drawn at once, then saved; the group is read
   * again either way, so a refusal puts back what the server holds.
   */
  async function toggleTextFirst(category: GroupCategory) {
    const textFirst = !category.textFirst;
    patchGroupDetail(group.id, {
      categories: (detail.categories ?? []).map((c) => (c.id === category.id ? { ...c, textFirst } : c)),
    });
    const result = await setCategoryTextFirst(group.id, category.id, textFirst);
    if (!result.ok) setLayoutError(result.error);
    await refreshGroup(group.id);
  }

  function confirmDeleteCategory(category: GroupCategory) {
    setCategoryMenuOpen(null);
    void openPopup("confirm", {
      data: {
        title: t("groups.groupSidebar.deleteTheNameCategory", { name: category.name }),
        message: t("groups.groupSidebar.itsRoomsAreNotDeletedThey"),
        cancelLabel: t("common.cancel"),
        confirmLabel: t("common.deleteCategory"),
        confirmStyle: t("common.danger"),
        onChoose: async (confirmed: boolean) => {
          if (!confirmed) return;
          const result = await deleteCategory(group.id, category.id);
          if (!result.ok) setLayoutError(result.error);
          await refreshGroup(group.id);
        },
      },
    });
  }

  // ── Right button ───────────────────────────────────────────────────────
  //
  // Every room, every category and the list itself has a menu (see
  // lib/contextMenu) with what can be done to it from here — the same things
  // the gears and "+" offer, plus the ones that had nowhere to live: marking a
  // room read, copying its link, folding every category at once.

  const canInvite = canManage(detail, "createInvites");
  // For the list's own menu (see panelMenu) — the same settings the group's
  // name opens, one right-click away from the rooms they are about.
  const openGroupSettings = useOpenSettings(group.id);
  const linkTo = (channelId?: string) => `${window.location.origin}${groupPath(group.id, channelId)}`;

  function confirmDeleteChannel(channel: GroupChannel) {
    void openPopup("confirm", {
      data: {
        title: t("groups.contextMenu.deleteRoomTitle", { name: channel.name }),
        message: t("groups.contextMenu.deleteRoomMessage"),
        cancelLabel: t("common.cancel"),
        confirmLabel: t("groups.contextMenu.deleteRoom"),
        confirmStyle: t("common.danger"),
        onChoose: async (confirmed: boolean) => {
          if (!confirmed) return;
          const result = await deleteChannel(group.id, channel.id);
          if (!result.ok) {
            setLayoutError(result.error);
            return;
          }
          await refreshGroup(group.id);
          // Standing in it? The group's page picks the next room.
          if (window.location.pathname.endsWith(`/${channel.id}`)) navigation.replace(groupPath(group.id));
        },
      },
    });
  }

  function setAllCollapsed(fold: boolean) {
    for (const section of sections) {
      const id = section.category?.id;
      if (id && collapsed.includes(id) !== fold) toggleCollapsed(id);
    }
  }

  function roomMenu(e: MouseEvent, channel: GroupChannel) {
    const connected = session?.groupId === group.id && session.channelId === channel.id;
    const locked =
      channel.kind === "voice" &&
      !connected &&
      (!canInChannel(detail, channel, "connect") ||
        isVoiceRoomFullFor(detail, channel, (voice[channel.id] ?? []).length));
    const open = () => {
      onNavigate?.();
      navigation.push(groupPath(group.id, channel.id));
    };
    openContextMenu(e, {
      title: channel.name,
      entries: [
        channel.kind === "text" && {
          label: t("groups.contextMenu.openRoom"),
          icon: <MdChatBubbleOutline className="h-4 w-4" />,
          onSelect: open,
        },
        channel.kind === "voice" &&
          !locked && {
            label: connected ? t("common.backToTheCall") : t("common.joinTheRoom"),
            icon: <MdVolumeUp className="h-4 w-4" />,
            onSelect: open,
          },
        connected && {
          label: t("groups.contextMenu.leaveCall"),
          icon: <MdCallEnd className="h-4 w-4" />,
          danger: true,
          onSelect: () => {
            playHangUpSound();
            endCall();
          },
        },
        channel.kind === "text" && {
          label: t("groups.groupRail.markAsRead"),
          icon: <MdDoneAll className="h-4 w-4" />,
          disabled: !channel.unread && channel.mentions === 0,
          onSelect: () => markChannelAsRead(group.id, channel.id),
        },
        // Saved on the account (see the API's mutedChannels): the room keeps
        // its own dot, but stops lighting the group's and stops notifying.
        channel.kind === "text" && {
          label: channel.muted ? t("groups.contextMenu.unmuteRoom") : t("groups.contextMenu.muteRoom"),
          icon: channel.muted ? (
            <MdNotificationsActive className="h-4 w-4" />
          ) : (
            <MdNotificationsOff className="h-4 w-4" />
          ),
          onSelect: () => void setChannelMutedFor(group.id, channel.id, !channel.muted),
        },
        { type: "divider" },
        { label: t("groups.groupRail.copyLink"), icon: <MdLink className="h-4 w-4" />, onSelect: () => void copyText(linkTo(channel.id)) },
        { label: t("groups.memberMenu.copyId"), icon: <MdContentCopy className="h-4 w-4" />, onSelect: () => void copyText(channel.id) },
        canOpenRoomSettings && { type: "divider" },
        canOpenRoomSettings && {
          label: t("groups.groupSidebar.roomSettings"),
          icon: <MdSettings className="h-4 w-4" />,
          onSelect: () => {
            onNavigate?.();
            openChannelSettings(group.id, channel.id);
          },
        },
        isManager && {
          label: t("groups.contextMenu.deleteRoom"),
          icon: <MdDeleteOutline className="h-4 w-4" />,
          danger: true,
          onSelect: () => confirmDeleteChannel(channel),
        },
      ],
    });
  }

  function categoryMenu(e: MouseEvent, category: GroupCategory, isCollapsed: boolean) {
    openContextMenu(e, {
      title: category.name,
      entries: [
        {
          label: isCollapsed ? t("groups.contextMenu.expandCategory") : t("groups.contextMenu.collapseCategory"),
          icon: <MdExpandMore className={`h-4 w-4 ${isCollapsed ? "-rotate-90" : ""}`} />,
          onSelect: () => toggleCollapsed(category.id),
        },
        { label: t("groups.contextMenu.collapseAll"), icon: <MdUnfoldLess className="h-4 w-4" />, onSelect: () => setAllCollapsed(true) },
        { label: t("groups.contextMenu.expandAll"), icon: <MdUnfoldMore className="h-4 w-4" />, onSelect: () => setAllCollapsed(false) },
        isManager && { type: "divider" },
        isManager && {
          label: t("groups.groupSidebar.newTextRoom"),
          icon: <MdChatBubbleOutline className="h-4 w-4" />,
          onSelect: () => startCreating("text", category.id),
        },
        isManager && {
          label: t("groups.groupSidebar.newVoiceRoom"),
          icon: <MdVolumeUp className="h-4 w-4" />,
          onSelect: () => startCreating("voice", category.id),
        },
        isManager && { type: "divider" },
        isManager && {
          label: t("common.rename"),
          icon: <MdEdit className="h-4 w-4" />,
          onSelect: () => setRenaming({ id: category.id, draft: category.name }),
        },
        isManager && {
          label: category.textFirst ? t("groups.groupSidebar.voiceFirst") : t("groups.groupSidebar.textFirst"),
          icon: <MdSwapVert className="h-4 w-4" />,
          onSelect: () => void toggleTextFirst(category),
        },
        isManager && {
          // Where the permissions every room under this heading inherits are
          // set — see CategorySettingsDialog.
          label: t("groups.categorySettings.menuEntry"),
          icon: <MdSettings className="h-4 w-4" />,
          onSelect: () => openCategorySettings(group.id, category.id, "permissions"),
        },
        isManager && {
          label: t("common.deleteCategory"),
          icon: <MdDeleteOutline className="h-4 w-4" />,
          danger: true,
          onSelect: () => confirmDeleteCategory(category),
        },
        { type: "divider" },
        { label: t("groups.memberMenu.copyId"), icon: <MdContentCopy className="h-4 w-4" />, onSelect: () => void copyText(category.id) },
      ],
    });
  }

  /** The list itself, away from any room: making things, and the group as a whole. */
  function panelMenu(e: MouseEvent) {
    openContextMenu(e, {
      title: group.name,
      entries: [
        isManager && {
          label: t("groups.groupSidebar.newTextRoom"),
          icon: <MdChatBubbleOutline className="h-4 w-4" />,
          onSelect: () => startCreating("text"),
        },
        isManager && {
          label: t("groups.groupSidebar.newVoiceRoom"),
          icon: <MdVolumeUp className="h-4 w-4" />,
          onSelect: () => startCreating("voice"),
        },
        isManager && {
          label: t("groups.groupSidebar.newCategory"),
          icon: <MdCreateNewFolder className="h-4 w-4" />,
          onSelect: () => startCreating("category"),
        },
        { type: "divider" },
        hasCategories && { label: t("groups.contextMenu.collapseAll"), icon: <MdUnfoldLess className="h-4 w-4" />, onSelect: () => setAllCollapsed(true) },
        hasCategories && { label: t("groups.contextMenu.expandAll"), icon: <MdUnfoldMore className="h-4 w-4" />, onSelect: () => setAllCollapsed(false) },
        {
          label: t("groups.groupRail.markAsRead"),
          icon: <MdDoneAll className="h-4 w-4" />,
          disabled: !channels.some((c) => c.unread || c.mentions > 0),
          onSelect: () => void markGroupRead(group.id),
        },
        { type: "divider" },
        canInvite && {
          label: t("common.invitePeople"),
          icon: <MdPersonAdd className="h-4 w-4" />,
          onSelect: () => void openPopup("group_invite", { data: { groupId: group.id, groupName: group.name } }),
        },
        { label: t("botDirectory.title"), icon: <MdSmartToy className="h-4 w-4" />, onSelect: openBotExplorer },
        { label: t("groups.groupRail.copyLink"), icon: <MdLink className="h-4 w-4" />, onSelect: () => void copyText(linkTo()) },
        { label: t("groups.memberMenu.copyId"), icon: <MdContentCopy className="h-4 w-4" />, onSelect: () => void copyText(group.id) },
        isManager && { type: "divider" as const },
        isManager && {
          label: t("groups.groupSidebar.settings"),
          icon: <MdSettings className="h-4 w-4" />,
          onSelect: () => openGroupSettings(),
        },
      ],
    });
  }

  // ── Dragging (owner and admins) ────────────────────────────────────────
  //
  // The browser's own drag and drop: a room or a category is picked up, the
  // list shows where it would land, and letting go rearranges the list here at
  // once and tells the server the whole new arrangement (see lib/groupLayout).

  function showHint(next: DropHint) {
    setHint((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  }

  function endDrag() {
    setDrag(null);
    setHint(null);
    setMoveOver(null);
  }

  function commitLayout(next: LayoutSection[]) {
    endDrag();
    const applied = applySections(next);
    patchGroupDetail(group.id, applied);
    setLayoutError(null);
    void setGroupLayout(group.id, toPayload(next)).then((result) => {
      if (result.ok) return;
      setLayoutError(result.error);
      void refreshGroup(group.id);
    });
  }

  function dropChannel(targetCategoryId: string | null, beforeId: string | null) {
    if (drag?.type !== "channel") return;
    commitLayout(moveChannel(sections, drag.id, targetCategoryId, beforeId));
  }

  function dropCategory(beforeId: string | null) {
    if (drag?.type !== "category") return;
    commitLayout(moveCategory(sections, drag.id, beforeId));
  }

  /** What makes a room a thing to pick up and to drop another room on. */
  function channelDragProps(channel: GroupChannel) {
    if (!isManager) return {};
    return {
      draggable: true,
      onDragStart: (e: DragEvent<HTMLLIElement>) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        // Firefox starts no drag without some data on it.
        e.dataTransfer.setData("text/plain", channel.id);
        setDrag({ type: "channel", id: channel.id });
      },
      onDragEnd: endDrag,
      onDragOver: (e: DragEvent<HTMLLIElement>) => {
        // A category being dragged is the section's business, not the row's.
        if (drag?.type !== "channel") return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        const rect = e.currentTarget.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        showHint({ type: after ? "after" : "before", channelId: channel.id });
      },
      onDrop: (e: DragEvent<HTMLLIElement>) => {
        if (drag?.type !== "channel") return;
        e.preventDefault();
        e.stopPropagation();
        const dragged = channels.find((c) => c.id === drag.id);
        if (!dragged || dragged.id === channel.id) {
          endDrag();
          return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        const target = dropOnChannel(sections, dragged, channel, after);
        dropChannel(target.categoryId, target.beforeId);
      },
    };
  }

  /** What makes a section a place to drop a room into, or a category beside. */
  function sectionDropProps(category: GroupCategory | null) {
    if (!isManager) return {};
    const categoryId = category?.id ?? null;
    const categoryPlace = (e: DragEvent<HTMLElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      return e.clientY > rect.top + rect.height / 2 ? "after" : "before";
    };
    return {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!drag || drag.type === "person") return;
        if (drag.type === "category" && category?.id === drag.id) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (drag.type === "channel") showHint({ type: "into", categoryId });
        else if (!category) showHint({ type: "categories-top" });
        else showHint({ type: categoryPlace(e) === "after" ? "category-after" : "category-before", categoryId: category.id });
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!drag || drag.type === "person") return;
        e.preventDefault();
        if (drag.type === "channel") {
          dropChannel(categoryId, null);
          return;
        }
        if (!category) {
          // Dropped on the uncategorised rooms: the top of the categories.
          dropCategory(sections[1]?.category?.id ?? null);
          return;
        }
        if (category.id === drag.id) return endDrag();
        const index = sections.findIndex((s) => s.category?.id === category.id);
        const beforeId =
          categoryPlace(e) === "after" ? sections[index + 1]?.category?.id ?? null : category.id;
        dropCategory(beforeId);
      },
    };
  }

  /**
   * A voice room's drag handlers: a room being reordered (channelDragProps),
   * and a person being moved into it — dropped anywhere on the room, its
   * people included.
   */
  function voiceRoomDragProps(channel: GroupChannel) {
    const base = channelDragProps(channel) as Partial<ReturnType<typeof channelDragProps> & {
      onDragOver: (e: DragEvent<HTMLLIElement>) => void;
      onDrop: (e: DragEvent<HTMLLIElement>) => void;
    }>;
    if (!canDragMembers) return base;
    const accepts = () =>
      drag?.type === "person" && canMoveTo(detail, drag.userId, channel, drag.fromChannelId);
    return {
      ...base,
      onDragOver: (e: DragEvent<HTMLLIElement>) => {
        if (drag?.type !== "person") return base.onDragOver?.(e);
        if (!accepts()) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        if (moveOver !== channel.id) setMoveOver(channel.id);
      },
      onDragLeave: (e: DragEvent<HTMLLIElement>) => {
        // Leaving for one of its own children is not leaving the room.
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setMoveOver((current) => (current === channel.id ? null : current));
      },
      onDrop: (e: DragEvent<HTMLLIElement>) => {
        if (drag?.type !== "person") return base.onDrop?.(e);
        e.preventDefault();
        e.stopPropagation();
        if (accepts()) moveGroupMember(group.id, drag.userId, channel.id, "drag");
        endDrag();
      },
    };
  }

  /** What makes somebody in a call something to drag onto another voice room. */
  function personDragProps(person: GroupVoiceLivePerson, fromChannelId: string) {
    if (!canDragMembers || !mayMoveMember(detail, person.userId)) return undefined;
    return {
      draggable: true as const,
      onDragStart: (e: DragEvent<HTMLLIElement>) => {
        // Not the room it sits in, which is draggable too for a manager.
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", person.userId);
        setDrag({ type: "person", userId: person.userId, fromChannelId });
      },
      onDragEnd: endDrag,
    };
  }

  // The room's own settings — name, permissions, deleting it (see
  // ChannelSettingsDialog). Inside the room's link, so it stops the click
  // from also opening (or joining) the room.
  const editButton = (channelId: string) => (
    <span
      role="button"
      tabIndex={0}
      aria-label={t("groups.groupSidebar.roomSettings")}
      title={t("groups.groupSidebar.roomSettings")}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onNavigate?.();
        openChannelSettings(group.id, channelId);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        e.stopPropagation();
        openChannelSettings(group.id, channelId);
      }}
      // No hover on a touch screen to reveal it — and invisible it was still
      // there to be hit, so a tap at the end of the row opened the room's
      // settings instead of the room. Always shown there, finger-sized, like
      // the category's button below.
      className="shrink-0 rounded p-0.5 text-zinc-400 opacity-0 transition hover:text-zinc-800 focus-visible:opacity-100 group-hover/room:opacity-100 pointer-coarse:-my-2 pointer-coarse:p-2 pointer-coarse:opacity-100 dark:hover:text-zinc-200"
    >
      <MdSettings className="h-3.5 w-3.5" />
    </span>
  );

  const edgeLine = (channelId: string) =>
    hint && (hint.type === "before" || hint.type === "after") && hint.channelId === channelId ? (
      <span className={`${dropLine} ${hint.type === "before" ? "-top-1" : "-bottom-1"}`} />
    ) : null;

  function renderVoiceRoom(channel: GroupChannel) {
    const active = channel.id === activeChannelId;
    const connected = session?.groupId === group.id && session.channelId === channel.id;
    // The room you are in is drawn from the call itself (see
    // lib/groupVoiceSession's GroupVoiceLive) — every change shows
    // the moment it happens, and it is the only room whose speakers
    // can be seen. Every other room, from the server's update.
    const liveRoom = connected && live && live.handle === session?.handle ? live : null;
    const people = liveRoom ? liveRoom.people : (voice[channel.id] ?? []).map(fromServerPresence);
    const music = liveRoom ? liveRoom.music : voiceRoomStates?.[channel.id]?.music ?? null;
    // Without "Conectar" the room is still listed, with who is in it,
    // but its header is not a way in (see lib/groupPermissions). The
    // server refuses the join regardless; this only doesn't offer it.
    // Somebody already in the call keeps their way back to it.
    const locked = !connected && !canInChannel(detail, channel, "connect");
    // Its "Limite de participantes" reached (see lib/groupVoiceLimit): listed
    // like a locked room, minus the lock — it opens up as soon as somebody
    // leaves. The server refuses the join regardless.
    const limit = userLimitOf(channel);
    const full = !connected && !locked && isVoiceRoomFullFor(detail, channel, people.length);
    // Who the hover card shows a still of — see StreamPreviewHover.
    const previewSharers = streamPreviewOn && !locked && !full ? people.filter((person) => person.screen) : [];
    // The same row a text room is (see renderTextRoom): its padding, its
    // colours, and the room on screen marked by a fill rather than a frame.
    // A voice room used to be a bordered card with its people inside, which
    // set it apart from the text rooms around it for no reason the list needed.
    const rowTone = locked || full
      ? "cursor-not-allowed text-zinc-500 dark:text-zinc-400"
      : active
        ? "bg-zinc-100 font-medium text-zinc-950 dark:bg-zinc-900 dark:text-zinc-50"
        : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100";
    const headerContent = (
      <>
        {locked ? (
          <MdLock className="h-4 w-4 shrink-0 opacity-60" aria-label={t("groups.groupSidebar.locked")} />
        ) : (
          // Green while you are in it — the one thing a text room has no
          // equivalent of — and otherwise the same faded icon a text room has.
          <MdVolumeUp className={`h-4 w-4 shrink-0 ${connected ? "text-emerald-600" : "opacity-60"}`} />
        )}
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <span className="truncate">{channel.name}</span>
          {music && (
            <MdMusicNote
              className={`h-3.5 w-3.5 shrink-0 ${music.playing ? "text-emerald-600" : "text-zinc-400"}`}
              title={music.playing ? t("groups.groupSidebar.musicPlaying") : t("groups.groupSidebar.musicPaused")}
              aria-label={music.playing ? t("groups.groupSidebar.musicPlaying") : t("groups.groupSidebar.musicPaused")}
            />
          )}
        </span>
        {connected ? (
          <span className="shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white">
            {t("groups.groupSidebar.youAreHere")}
          </span>
        ) : limit > 0 ? (
          <span
            title={full ? t("groups.channelUserLimit.full") : t("groups.channelUserLimit.people", { count: limit })}
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
              people.length >= limit
                ? "bg-red-500/15 text-red-600 dark:text-red-400"
                : "bg-zinc-200/70 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
            }`}
          >
            {people.length}/{limit}
          </span>
        ) : people.length === 0 ? (
          <span className="shrink-0 text-xs text-zinc-400 dark:text-zinc-500">vazia</span>
        ) : null}
        {canOpenRoomSettings && editButton(channel.id)}
      </>
    );
    return (
      <li
        key={channel.id}
        className={`relative rounded-lg ${drag?.type === "channel" && drag.id === channel.id ? "opacity-40" : ""} ${
          moveOver === channel.id ? "bg-blue-500/10 ring-2 ring-blue-500" : ""
        }`}
        {...voiceRoomDragProps(channel)}
      >
        {edgeLine(channel.id)}
        {/* Only the room's own row joins it. The people under it are their
            own targets — a click on somebody is a question about them, not a
            request to walk into their call. */}
        <StreamPreviewHover
          groupId={group.id}
          channelId={channel.id}
          sharers={previewSharers}
          onWatch={
            locked || full
              ? null
              : (person) => {
                  trackFeatureEvent(STREAM_PREVIEW_EVENTS.click, { group: group.id, feature: STREAM_PREVIEW_FEATURE });
                  requestGroupVoiceFocus(groupVoiceHandle(channel.id), person.userId);
                  onNavigate?.();
                  navigation.push(groupPath(group.id, channel.id));
                }
          }
        >
        {locked || full ? (
          <div
            title={full ? t("groups.channelUserLimit.full") : t("groups.groupSidebar.youDoNotHavePermissionTo")}
            onClick={full ? () => trackVoiceLimitBlocked(group.id) : undefined}
            onContextMenu={(e) => roomMenu(e, channel)}
            data-room-head
            className={`group/room flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm ${rowTone}`}
          >
            {headerContent}
          </div>
        ) : (
          <GroupLink
            href={groupPath(group.id, channel.id)}
            onClick={onNavigate}
            // The row is what is dragged, not the link inside it.
            draggable={isManager ? false : undefined}
            aria-current={active ? "page" : undefined}
            // The hover card says it instead, where there is one.
            title={previewSharers.length > 0 ? undefined : connected ? t("common.backToTheCall") : t("common.joinTheRoom")}
            onContextMenu={(e) => roomMenu(e, channel)}
            data-room-head
            className={`group/room flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition ${rowTone}`}
          >
            {headerContent}
          </GroupLink>
        )}
        </StreamPreviewHover>
        {/* Indented under the room's name, with no frame or rule around them:
            they belong to the room by where they sit, the way a voice
            channel's people do in the list they were modelled on. */}
        {people.length > 0 && (
          <ul className="flex flex-col gap-0.5 pb-1 pl-5">
            {people.map((person) => (
              <VoicePersonRow
                key={person.key ?? person.userId}
                person={person}
                color={roleColorOf(detail, { id: person.userId })}
                groupId={group.id}
                channelId={locked || full ? null : channel.id}
                onNavigate={onNavigate}
                dragProps={personDragProps(person, channel.id)}
                dimmed={drag?.type === "person" && drag.userId === person.userId}
              />
            ))}
          </ul>
        )}
      </li>
    );
  }

  function renderTextRoom(channel: GroupChannel) {
    const active = channel.id === activeChannelId;
    return (
      <li
        key={channel.id}
        className={`relative ${drag?.type === "channel" && drag.id === channel.id ? "opacity-40" : ""}`}
        {...channelDragProps(channel)}
      >
        {edgeLine(channel.id)}
        <GroupLink
          href={groupPath(group.id, channel.id)}
          onClick={onNavigate}
          draggable={isManager ? false : undefined}
          aria-current={active ? "page" : undefined}
          // Warms the room's messages on the way to the click, so it
          // usually opens already filled in (see lib/groupCache).
          onMouseEnter={() => prefetchChannel(group.id, channel.id)}
          onFocus={() => prefetchChannel(group.id, channel.id)}
          onContextMenu={(e) => roomMenu(e, channel)}
          data-room-head
          className={`group/room flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition ${
            active
              ? "bg-zinc-100 font-medium text-zinc-950 dark:bg-zinc-900 dark:text-zinc-50"
              : channel.muted
                ? // Silenced: faded and never bold, so it does not call for
                  // attention — its dot and mentions still say what is there.
                  "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-600 dark:hover:bg-zinc-900 dark:hover:text-zinc-300"
                : channel.unread
                  ? "font-semibold text-zinc-950 hover:bg-zinc-100 dark:text-zinc-50 dark:hover:bg-zinc-900"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
          }`}
        >
          <MdChatBubbleOutline className="h-4 w-4 shrink-0 opacity-60" />
          <span className="min-w-0 flex-1 truncate">{channel.name}</span>
          {channel.muted && (
            <MdNotificationsOff
              className="h-3.5 w-3.5 shrink-0 opacity-60"
              title={t("groups.groupSidebar.roomMuted")}
              aria-label={t("groups.groupSidebar.roomMuted")}
            />
          )}
          {!active && channel.mentions > 0 ? (
            <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
              {channel.mentions}
            </span>
          ) : !active && channel.unread ? (
            <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-950 dark:bg-zinc-50" aria-label={t("common.newMessages")} />
          ) : null}
          {canOpenRoomSettings && editButton(channel.id)}
        </GroupLink>
      </li>
    );
  }

  const creationForm = creating && (
    <form
      onSubmit={submitNew}
      className="mb-1.5 flex flex-col gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 p-2 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
        {creating.kind === "category"
          ? t("groups.groupSidebar.newCategory")
          : creating.kind === "voice"
            ? t("groups.groupSidebar.newVoiceRoom")
            : t("groups.groupSidebar.newTextRoom")}
      </p>
      <div className="flex gap-1.5">
        <input
          autoFocus
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setCreating(null);
          }}
          maxLength={32}
          enterKeyHint="done"
          aria-label={
            creating.kind === "category"
              ? t("groups.groupSidebar.newCategory")
              : creating.kind === "voice"
                ? t("groups.groupSidebar.newVoiceRoom")
                : t("groups.groupSidebar.newTextRoom")
          }
          placeholder={creating.kind === "category" ? t("groups.groupSidebar.exGames") : creating.kind === "voice" ? t("groups.groupSidebar.exGameNight") : t("groups.groupSidebar.exMemes")}
          // 16px and 44px on a phone: under 16px iOS zooms the page in on focus.
          className={`min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-950 outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50 ${
            bare ? "min-h-11 text-base" : "text-sm"
          }`}
        />
        <button
          type="submit"
          disabled={!newName.trim() || busy}
          className={`shrink-0 cursor-pointer rounded-lg bg-zinc-950 px-3 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-50 dark:text-zinc-950 ${
            bare ? "min-h-11 px-4" : ""
          }`}
        >
          {t("groups.groupSidebar.create")}
        </button>
      </div>
      {createError && (
        <p role="alert" className="text-xs text-red-500">
          {createError}
        </p>
      )}
      <button
        type="button"
        onClick={() => setCreating(null)}
        className={`self-start text-zinc-500 underline-offset-2 hover:underline ${bare ? "min-h-11 px-1 text-sm" : "text-xs"}`}
      >
        {t("common.cancel")}
      </button>
    </form>
  );

  /** The heading of a category: fold it, and — for managers — add a room to it or change it. */
  function categoryHeader(category: GroupCategory, isCollapsed: boolean) {
    const intoHere = hint?.type === "into" && hint.categoryId === category.id;
    return (
      <div
        className={`group/cat flex items-center gap-1 rounded-md px-1 py-1 transition ${
          intoHere ? "bg-emerald-50 ring-1 ring-emerald-500/60 dark:bg-emerald-950/40" : ""
        }`}
        draggable={isManager && renaming?.id !== category.id}
        onContextMenu={(e) => categoryMenu(e, category, isCollapsed)}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", category.id);
          setDrag({ type: "category", id: category.id });
        }}
        onDragEnd={endDrag}
      >
        {renaming?.id === category.id ? (
          <form onSubmit={submitRename} className="flex min-w-0 flex-1 gap-1">
            <input
              autoFocus
              value={renaming.draft}
              onChange={(e) => setRenaming({ id: category.id, draft: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Escape") setRenaming(null);
              }}
              onBlur={() => setRenaming(null)}
              maxLength={32}
              className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2 py-0.5 text-xs text-zinc-950 outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => toggleCollapsed(category.id)}
            aria-expanded={!isCollapsed}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-0.5 text-left text-[11px] font-semibold uppercase tracking-wide text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
          >
            <MdExpandMore className={`h-3.5 w-3.5 shrink-0 transition-transform ${isCollapsed ? "-rotate-90" : ""}`} />
            <span className="truncate">{category.name}</span>
          </button>
        )}
        {isManager && renaming?.id !== category.id && (
          <>
            <Popover
              open={categoryMenuOpen === category.id}
              onClose={() => setCategoryMenuOpen(null)}
              placement="bottom-end"
              tooltip={t("groups.groupSidebar.editCategory")}
              content={
                <div className="flex w-48 flex-col gap-0.5 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryMenuOpen(null);
                      setRenaming({ id: category.id, draft: category.name });
                    }}
                    className={menuItemClass}
                  >
                    <MdEdit className="h-4 w-4 opacity-70" />
                    {t("common.rename")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryMenuOpen(null);
                      void toggleTextFirst(category);
                    }}
                    className={menuItemClass}
                  >
                    <MdSwapVert className="h-4 w-4 opacity-70" />
                    {category.textFirst ? t("groups.groupSidebar.voiceFirst") : t("groups.groupSidebar.textFirst")}
                  </button>
                  <button
                    type="button"
                    onClick={() => confirmDeleteCategory(category)}
                    className={`${menuItemClass} text-red-600 dark:text-red-400`}
                  >
                    <MdDeleteOutline className="h-4 w-4" />
                    {t("common.deleteCategory")}
                  </button>
                </div>
              }
            >
              <button
                type="button"
                onClick={() => setCategoryMenuOpen((open) => (open === category.id ? null : category.id))}
                aria-label={t("groups.groupSidebar.editCategory")}
                // No hover on a touch screen to reveal it: always there, and
                // big enough for a finger.
                className="shrink-0 cursor-pointer rounded p-0.5 text-zinc-400 opacity-0 transition hover:text-zinc-800 focus-visible:opacity-100 group-hover/cat:opacity-100 pointer-coarse:p-2.5 pointer-coarse:opacity-100 dark:hover:text-zinc-200"
              >
                <MdSettings className="h-3.5 w-3.5" />
              </button>
            </Popover>
            <Popover
              open={categoryAddOpen === category.id}
              onClose={() => setCategoryAddOpen(null)}
              placement="bottom-end"
              tooltip={t("groups.groupSidebar.createARoomInThisCategory")}
              content={
                <div className="flex w-48 flex-col gap-0.5 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
                  <button type="button" onClick={() => startCreating("voice", category.id)} className={menuItemClass}>
                    <MdVolumeUp className="h-4 w-4 opacity-70" />
                    {t("common.voiceRoom")}
                  </button>
                  <button type="button" onClick={() => startCreating("text", category.id)} className={menuItemClass}>
                    <MdChatBubbleOutline className="h-4 w-4 opacity-70" />
                    {t("common.textRoom")}
                  </button>
                </div>
              }
            >
              <button
                type="button"
                onClick={() => setCategoryAddOpen((open) => (open === category.id ? null : category.id))}
                aria-label={t("groups.groupSidebar.createARoomInName", { name: category.name })}
                className="shrink-0 cursor-pointer rounded p-0.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-800 pointer-coarse:p-2 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <MdAdd className="h-4 w-4" />
              </button>
            </Popover>
          </>
        )}
      </div>
    );
  }

  function renderSection(section: LayoutSection) {
    const category = section.category;
    const isCollapsed = Boolean(category && collapsed.includes(category.id));
    // A folded category still shows the room on screen and the call you are
    // in, the way Discord keeps them — folding tidies the list, it does not
    // hide where you are.
    const isConnected = (c: GroupChannel) => session?.groupId === group.id && session.channelId === c.id;
    const voiceShown = isCollapsed
      ? section.voice.filter((c) => c.id === activeChannelId || isConnected(c))
      : section.voice;
    const textShown = isCollapsed ? section.text.filter((c) => c.id === activeChannelId) : section.text;
    const empty = section.voice.length === 0 && section.text.length === 0;
    const creatingHere = creating && creating.kind !== "category" && creating.categoryId === (category?.id ?? null);
    // Nothing to draw for the uncategorised rooms when there are none — except
    // somewhere to drop a room while one is being dragged out of a category.
    if (!category && empty && !creatingHere && drag?.type !== "channel") return null;
    const categoryEdge =
      hint &&
      (hint.type === "category-before" || hint.type === "category-after") &&
      category &&
      hint.categoryId === category.id
        ? hint.type
        : null;
    const intoRoot = !category && hint?.type === "into" && hint.categoryId === null;
    return (
      <section
        key={category?.id ?? "root"}
        className={`relative ${drag?.type === "category" && drag.id === category?.id ? "opacity-40" : ""}`}
        {...sectionDropProps(category)}
      >
        {categoryEdge && <span className={`${dropLine} ${categoryEdge === "category-before" ? "-top-1" : "-bottom-1"}`} />}
        {!category && hint?.type === "categories-top" && <span className={`${dropLine} -bottom-2`} />}
        {category && categoryHeader(category, isCollapsed)}
        {creatingHere && creationForm}
        {/* Voice rooms then text rooms, or the other way round for a
            category set that way (see lib/groupLayout's kindsInOrder). */}
        {kindsInOrder(section).map((kind, index) => {
          const shown = kind === "voice" ? voiceShown : textShown;
          const before = index === 1 && (kind === "voice" ? textShown : voiceShown).length > 0;
          if (shown.length === 0) return null;
          return (
            <ul key={kind} className={`flex flex-col gap-0.5 ${before ? "mt-0.5" : ""}`}>
              {kind === "voice" ? shown.map(renderVoiceRoom) : shown.map(renderTextRoom)}
            </ul>
          );
        })}
        {/* Somewhere to drop a room when there is nothing to drop it beside:
            an empty category, or the top of the list while every room is
            in a category. Only while dragging, or for an empty category
            that could use a hint. */}
        {isManager && empty && !isCollapsed && (category || drag?.type === "channel") && (
          <p
            className={`rounded-md border border-dashed px-2 py-1.5 text-center text-[11px] ${
              (category && hint?.type === "into" && hint.categoryId === category.id) || intoRoot
                ? "border-emerald-500 text-emerald-600 dark:text-emerald-400"
                : "border-zinc-300 text-zinc-400 dark:border-zinc-700 dark:text-zinc-500"
            }`}
          >
            {category ? t("groups.groupSidebar.dragRoomsHere") : t("groups.groupSidebar.dropHereToTakeItOut")}
          </p>
        )}
      </section>
    );
  }

  // On a phone (bare) there is no card header, and with it went the "+" that
  // makes a room outside any category, or a category — only each category's
  // own "+" was left, so a group without one could not get a room at all.
  // The list's own heading carries it instead, with what it makes in a sheet.
  const addSheet = isManager && bare && (
    <MobileSheet open={addOpen} onClose={() => setAddOpen(false)} title={t("groups.groupSidebar.createARoomOrCategory")}>
      <div className="flex flex-col pb-1">
        {(
          [
            ["voice", MdVolumeUp, t("common.voiceRoom")],
            ["text", MdChatBubbleOutline, t("common.textRoom")],
            ["category", MdCreateNewFolder, t("common.category")],
          ] as const
        ).map(([kind, Icon, label]) => (
          <button
            key={kind}
            type="button"
            onClick={() => startCreating(kind)}
            className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-medium text-zinc-800 transition active:bg-zinc-100 dark:text-zinc-200 dark:active:bg-zinc-900"
          >
            <Icon className="h-5 w-5 shrink-0 opacity-75" aria-hidden />
            {label}
          </button>
        ))}
      </div>
    </MobileSheet>
  );

  const content = (
    <div className="flex flex-col gap-3" onContextMenu={panelMenu}>
      {isManager && bare && (
        <div className="-mb-1 flex items-center gap-2 pl-1">
          <h2 className="min-w-0 flex-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            {t("common.rooms")}
          </h2>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            aria-haspopup="dialog"
            className="flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-full px-3 text-sm font-medium text-zinc-700 transition active:bg-zinc-100 dark:text-zinc-300 dark:active:bg-zinc-900"
          >
            <MdAdd className="h-5 w-5" aria-hidden />
            {t("groups.groupSidebar.create")}
          </button>
          {addSheet}
        </div>
      )}
      {creating?.kind === "category" && creationForm}
      {layoutError && (
        <p className="rounded-md bg-red-50 px-2 py-1 text-xs text-red-600 dark:bg-red-950/40 dark:text-red-400">
          {layoutError}
        </p>
      )}
      {sections.map(renderSection)}
      {!hasCategories && channels.length === 0 && (
        <p className="px-1 text-xs text-zinc-400 dark:text-zinc-500">{t("groups.groupSidebar.noRoom")}</p>
      )}
    </div>
  );

  if (bare) return content;

  // With a banner the header sits on it, in white over a shade, the way a
  // Discord server's does; its buttons follow.
  const onBanner = Boolean(bannerUrl);
  const headerButton = onBanner
    ? "cursor-pointer rounded-lg p-1 text-white/90 transition hover:bg-white/15 hover:text-white"
    : "cursor-pointer rounded-lg p-1 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
      <div className="relative shrink-0">
      {bannerUrl && (
        <div
          ref={bannerRef}
          aria-hidden
          className="relative overflow-hidden border-b border-zinc-200 dark:border-zinc-800"
          style={{ height: BANNER_MAX_PX }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a CDN picture of any shape */}
          <img src={bannerUrl} alt="" draggable={false} className="h-full w-full object-cover" />
          <span className="absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/65 to-transparent" />
        </div>
      )}
      <div
        onContextMenu={panelMenu}
        className={`flex items-center justify-between gap-2 px-3 py-2 ${
          onBanner ? "absolute inset-x-0 top-0" : "border-b border-zinc-200 dark:border-zinc-800"
        }`}
      >
        <span
          className="relative flex min-w-0"
          // Opening the group's menu while the tip points at it is following it.
          onClickCapture={() => {
            if (bannerTip.show) bannerTip.clicked();
          }}
        >
        <GroupMenu
          detail={detail}
          onContextMenu={panelMenu}
          className={`-mx-1.5 flex min-w-0 items-center gap-1 rounded-lg px-1.5 py-1 text-sm font-semibold transition ${
            onBanner
              ? "text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.6)] hover:bg-white/15"
              : bannerTip.show
                ? "text-zinc-800 ring-2 ring-blue-500 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900"
                : "text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900"
          }`}
        >
          <GroupName
            name={group.name}
            flags={group.flags}
            visibility={group.visibility}
            groupId={group.id}
            auraLevel={group.aura?.level}
            badgeClassName="h-4 w-4"
          />
          <MdExpandMore className={`h-4 w-4 shrink-0 ${onBanner ? "text-white/90" : "text-zinc-500"}`} />
        </GroupMenu>
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {isManager && (
            <Popover
              open={addOpen}
              onClose={() => setAddOpen(false)}
              placement="bottom-end"
              tooltip={t("groups.groupSidebar.createARoomOrCategory")}
              content={
                <div className="flex w-48 flex-col gap-0.5 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
                  <button type="button" onClick={() => startCreating("voice")} className={menuItemClass}>
                    <MdVolumeUp className="h-4 w-4 opacity-70" />
                    {t("common.voiceRoom")}
                  </button>
                  <button type="button" onClick={() => startCreating("text")} className={menuItemClass}>
                    <MdChatBubbleOutline className="h-4 w-4 opacity-70" />
                    {t("common.textRoom")}
                  </button>
                  <div className="my-0.5 border-t border-zinc-200 dark:border-zinc-800" />
                  <button type="button" onClick={() => startCreating("category")} className={menuItemClass}>
                    <MdCreateNewFolder className="h-4 w-4 opacity-70" />
                    {t("common.category")}
                  </button>
                </div>
              }
            >
              <button
                type="button"
                onClick={() => setAddOpen((o) => !o)}
                aria-label={t("groups.groupSidebar.createARoomOrCategory")}
                className={headerButton}
              >
                <MdAdd className="h-4 w-4" />
              </button>
            </Popover>
          )}
          {/* The same button, in the same corner, as a room's "ocultar
              participantes" — and the call brings them back the same way. */}
          {onCollapse && (
            <Tooltip content={t("groups.groupSidebar.hideGroupsAndRooms")}>
              <button
                type="button"
                onClick={onCollapse}
                aria-label={t("groups.groupSidebar.hideGroupsAndRooms")}
                className={headerButton}
              >
                <LuPanelLeftClose className="h-4 w-4" />
              </button>
            </Tooltip>
          )}
        </div>
      </div>
      </div>
      {/* Over the top of the rooms, under the name it points at — inside the
          card, which clips anything that would hang out of it. */}
      {bannerTip.show && (
        <div className="relative">
          <GroupBannerTip
            groupName={group.name}
            className="left-2 top-2"
            onDismiss={bannerTip.dismiss}
            onOpen={() => {
              bannerTip.clicked();
              openGroupSettings("overview");
            }}
          />
        </div>
      )}
      <div ref={scrollRef} onContextMenu={panelMenu} className="min-h-0 flex-1 overflow-y-auto p-2">
        {content}
      </div>
    </div>
  );
}

// ─── Group actions (top bar) ─────────────────────────────────────────────

/** Inviting, beside the rest of the top bar; the group's own options are its name's menu (GroupMenu). */
export function GroupActions({ detail }: { detail: GroupDetail }) {
  const t = useT();
  const { openPopup } = useNtPopups();
  const { group } = detail;
  if (!canManage(detail, "createInvites")) return null;
  return (
    <button
      type="button"
      onClick={() => void openPopup("group_invite", { data: { groupId: group.id, groupName: group.name } })}
      className="hidden shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-300 px-2.5 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 sm:flex dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
    >
      <MdPersonAdd className="h-4 w-4" />
      <span data-header-label className="hidden lg:inline">{t("groups.groupSidebar.invite")}</span>
    </button>
  );
}

/**
 * The group's name, as the way to its options — a menu that drops down from
 * it: the settings and the theme for whoever may change them, notifications,
 * and leaving for everybody but the owner. `children` is what the name looks
 * like where it sits; the menu is the same everywhere.
 */
export function GroupMenu({
  detail,
  children,
  className = "",
  onContextMenu,
}: {
  detail: GroupDetail;
  children: ReactNode;
  className?: string;
  /**
   * The right button, when whoever renders this has a better menu for it —
   * the rooms list hands over its own (see panelMenu), so right-clicking the
   * group's name offers making a room, a category and the rest of the direct
   * things, exactly as right-clicking the list below it does. Without one,
   * the menu below stands in.
   */
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void;
}) {
  const t = useT();
  const navigation = useGroupNavigation();
  const { openPopup } = useNtPopups();
  const session = useGroupVoiceSession();
  const openSettings = useOpenSettings(detail.group.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const { group, me } = detail;
  const { account } = useAuth();
  // The same plan gate as a room's theme — see WatchRoom's hasThemePlan.
  const hasThemePlan = hasFeature("room_theme_set", account?.features ?? []);
  // The settings open on whatever part of the group this person runs; the
  // theme is "Gerenciar grupo"'s.
  const isManager = managesAnything(detail);
  const canTheme = canManage(detail, "manageGroup");
  const canInvite = canManage(detail, "createInvites");
  const openInvite = () => void openPopup("group_invite", { data: { groupId: group.id, groupName: group.name } });
  const openBotExplorer = useOpenBotExplorer(detail);
  // Aura (Discord's server boost) — the way into it is here, so this is where
  // the exposure counts. The settings tab itself asks with track: false.
  const aura = useFeature(GROUP_AURA_FEATURE, { group: group.id, track: true });
  const auraLevel = group.aura?.level ?? 0;

  async function changeNotify(level: GroupNotifyLevel) {
    setMenuOpen(false);
    const result = await setGroupNotify(group.id, level);
    if (result.ok) void refreshGroup(group.id);
  }

  function confirmLeave() {
    setMenuOpen(false);
    void openPopup("confirm", {
      data: {
        title: t("groups.groupSidebar.leaveName", { name: group.name }),
        message: t("groups.groupSidebar.toComeBackYouWillNeed"),
        cancelLabel: t("common.cancel"),
        confirmLabel: t("common.leaveTheGroup"),
        confirmStyle: t("common.danger"),
        onChoose: async (confirmed: boolean) => {
          if (!confirmed) return;
          const result = await leaveGroup(group.id);
          if (!result.ok) {
            void openPopup("generic", { data: { title: t("common.didnTWork"), message: result.error } });
            return;
          }
          if (session?.groupId === group.id) setGroupVoiceSession(null);
          forgetGroup(group.id);
          navigation.push("/groups");
        },
      },
    });
  }

  function groupMenu(event: MouseEvent<HTMLElement>) {
    openContextMenu(event, {
      title: group.name,
      entries: [
        canInvite && {
          label: t("common.invitePeople"),
          icon: <MdPersonAdd className="h-4 w-4" />,
          onSelect: openInvite,
        },
        isManager && {
          label: t("groups.groupSidebar.settings"),
          icon: <MdSettings className="h-4 w-4" />,
          onSelect: () => openSettings(),
        },
        canTheme && {
          label: t("common.groupTheme"),
          icon: <MdPalette className="h-4 w-4" />,
          // Without the plan it is a way *to* the plan, exactly as in the panel.
          hint: hasThemePlan ? undefined : t("groups.groupSidebar.proMax"),
          onSelect: () => {
            if (!hasThemePlan) {
              openProModal("group_theme", "premium_max");
              return;
            }
            void openPopup("room_theme", {
              data: { currentThemeId: group.theme, groupId: group.id },
            });
          },
        },
        {
          label: t("botDirectory.title"),
          icon: <MdSmartToy className="h-4 w-4" />,
          onSelect: () => openBotExplorer(),
        },
        aura.enabled && {
          label: t("groups.aura.menuItem"),
          icon: <MdAutoAwesome className="h-4 w-4 text-violet-500" />,
          hint: auraLevel > 0 ? t("groups.aura.levelShort", { level: auraLevel }) : undefined,
          onSelect: () => openSettings("aura"),
        },
        { type: "divider" },
        { type: "label", label: t("common.notifications") },
        ...(Object.keys(NOTIFY_LABELS) as GroupNotifyLevel[]).map((level) => ({
          label: NOTIFY_LABELS[level],
          checked: me.notify === level,
          disabled: me.guest,
          onSelect: () => void changeNotify(level),
        })),
        me.role !== "owner" && { type: "divider" as const },
        me.role !== "owner" && {
          label: t("common.leaveTheGroup"),
          icon: <MdLogout className="h-4 w-4" />,
          danger: true,
          onSelect: () => confirmLeave(),
        },
        { type: "divider" },
        {
          label: t("groups.memberMenu.copyId"),
          icon: <MdContentCopy className="h-4 w-4" />,
          onSelect: () => void copyText(group.id),
        },
      ],
    });
  }

  return (
    <Popover
      open={menuOpen}
      onClose={() => setMenuOpen(false)}
      placement="bottom-start"
      offset={[0, 6]}
      content={
        <div className="flex w-60 flex-col gap-0.5 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
          {canInvite && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                openInvite();
              }}
              className={menuItemClass}
            >
              <MdPersonAdd className="h-4 w-4 opacity-70" />
              {t("common.invitePeople")}
            </button>
          )}
          {isManager && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                openSettings();
              }}
              className={menuItemClass}
            >
              <MdSettings className="h-4 w-4 opacity-70" />
              {t("groups.groupSidebar.settings")}
            </button>
          )}
          {canTheme && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                // Without the plan it is a way *to* the plan, as in a room.
                if (!hasThemePlan) {
                  openProModal("group_theme", "premium_max");
                  return;
                }
                void openPopup("room_theme", {
                  data: { currentThemeId: group.theme, groupId: group.id },
                });
              }}
              className={menuItemClass}
            >
              <MdPalette className="h-4 w-4 opacity-70" />
              <span className="flex-1">{t("common.groupTheme")}</span>
              {!hasThemePlan && (
                <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">{t("groups.groupSidebar.proMax")}</span>
              )}
            </button>
          )}
          {/* For everybody: finding a bot is not running the group — adding
              one is, and the directory offers that only to whoever may. */}
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              openBotExplorer();
            }}
            className={menuItemClass}
          >
            <MdSmartToy className="h-4 w-4 opacity-70" />
            {t("botDirectory.title")}
          </button>
          {aura.enabled && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                openSettings("aura");
              }}
              className={menuItemClass}
            >
              <MdAutoAwesome className="h-4 w-4 text-violet-500" />
              <span className="flex-1">{t("groups.aura.menuItem")}</span>
              {auraLevel > 0 && (
                <span className="text-[10px] font-semibold text-violet-600 dark:text-violet-400">
                  {t("groups.aura.levelShort", { level: auraLevel })}
                </span>
              )}
              <NewBadge id={GROUP_AURA_BADGE} />
            </button>
          )}
          <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
          <p className="px-2 pb-0.5 pt-1 text-xs font-semibold text-zinc-500 dark:text-zinc-400">{t("common.notifications")}</p>
          {(Object.keys(NOTIFY_LABELS) as GroupNotifyLevel[]).map((level) => (
            <button
              key={level}
              type="button"
              onClick={() => void changeNotify(level)}
              disabled={me.guest}
              className={menuItemClass}
            >
              <span className="flex h-4 w-4 items-center justify-center">
                {me.notify === level && <MdCheck className="h-4 w-4 text-emerald-600" />}
              </span>
              {NOTIFY_LABELS[level]}
            </button>
          ))}
          {me.guest && (
            <p className="px-2 pb-1 text-xs text-zinc-500 dark:text-zinc-400">
              {t("groups.groupSidebar.mobileNotificationsNeedAnAccount")}
            </p>
          )}
          {me.role !== "owner" && (
            <>
              <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
              <button type="button" onClick={confirmLeave} className={`${menuItemClass} text-red-600 dark:text-red-500`}>
                <MdLogout className="h-4 w-4" />
                {t("common.leaveTheGroup")}
              </button>
            </>
          )}
        </div>
      }
    >
      <button
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        // The right button: the same things the panel offers, as the site's
        // own context menu at the pointer, with "Copiar ID" at the end — the
        // id is what a bot or a support message asks for, and the one thing
        // that does not earn a line in the panel everybody opens all day.
        onContextMenu={onContextMenu ?? groupMenu}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title={t("groups.groupSidebar.groupOptions")}
        className={`cursor-pointer text-left ${className}`}
      >
        {children}
      </button>
    </Popover>
  );
}

// ─── The call (top bar) ──────────────────────────────────────────────────

/**
 * The call, from anywhere in the group: which room it is in (click to go back
 * to it), the microphone, and hanging up. The same grey tray and red button as
 * the room's own mid-call controls. Renders nothing while not connected.
 *
 * Any call, not only a group's: one carried into /groups from an ordinary room
 * is shown the same way (see lib/callSession), just without a group to name.
 */
export function VoiceControls({ className = "" }: { className?: string }) {
  const t = useT();
  const navigation = useGroupNavigation();
  const call = useCallSession();
  const controls = useGroupVoiceControls();
  // The group's flags, for its badge — the session carries only the name.
  const callGroupId = call?.group?.groupId ?? null;
  const sessionFlags = useGroupsSlice(
    (s) => (callGroupId ? s.details[callGroupId]?.group.flags : undefined),
    undefined
  );
  if (!call) return null;
  const callGroup = call.group;
  return (
    <div
      className={`flex items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-100 p-1 dark:border-zinc-800 dark:bg-zinc-900 ${className}`}
    >
      <GroupLink
        href={callPathFor(call)}
        title={t("common.backToTheCall")}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition hover:bg-white dark:hover:bg-zinc-800"
      >
        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
        <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">{callNameFor(call)}</span>
        {callGroup && (
          <span className="hidden min-w-0 items-center gap-1 text-zinc-500 xl:inline-flex dark:text-zinc-400">
            <span className="shrink-0">·</span>
            <GroupName name={callGroup.groupName} flags={sessionFlags} badgeClassName="h-3.5 w-3.5" />
          </span>
        )}
      </GroupLink>
      {controls && (
        <Tooltip content={controls.isMicOn ? t("groups.groupSidebar.turnMicrophoneOff") : t("groups.groupSidebar.turnMicrophoneOn")}>
          <button
            type="button"
            onClick={controls.toggleMic}
            aria-label={controls.isMicOn ? t("groups.groupSidebar.turnMicrophoneOff") : t("groups.groupSidebar.turnMicrophoneOn")}
            className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition ${
              controls.isMicOn
                ? "bg-white text-zinc-700 hover:bg-zinc-50 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                : "bg-red-600/10 text-red-600 hover:bg-red-600/20 dark:text-red-500"
            }`}
          >
            {controls.isMicOn ? <MdMic className="h-5 w-5" /> : <MdMicOff className="h-5 w-5" />}
          </button>
        </Tooltip>
      )}
      <Tooltip content={t("common.leaveTheCall")}>
        <button
          type="button"
          onClick={() => {
            playHangUpSound();
            const wasOnCall =
              typeof window !== "undefined" && window.location.pathname === callPathFor(call);
            endCall();
            // A direct call's page is the conversation it was made in, which
            // is still worth looking at once the call is over — nobody is
            // moved off it (see RoomCallHost's own hangUp, which this mirrors).
            if (wasOnCall && !callGroup && !call.dm) navigation.push("/");
            else if (wasOnCall && callGroup) navigation.push(groupPath(callGroup.groupId));
          }}
          aria-label={t("common.leaveTheCall")}
          className="flex h-8 shrink-0 cursor-pointer items-center rounded-lg bg-red-600 px-2.5 text-white transition hover:bg-red-700"
        >
          <MdCallEnd className="h-5 w-5" />
        </button>
      </Tooltip>
    </div>
  );
}

/**
 * Which room the call is in, as the way back to it — beside the call's own
 * controls in the top bar while something else in the group is on screen (the
 * controls themselves are the room's, portalled in; see WatchRoom's
 * inHeaderSlot). Renders nothing while not connected.
 */
export function VoiceCallLink() {
  const t = useT();
  // Any call — see VoiceControls.
  const call = useCallSession();
  if (!call) return null;
  const name = callNameFor(call);
  return (
    <Tooltip
      content={call.group ? t("groups.groupSidebar.backToTheCallGroupname", { groupName: call.group.groupName }) : t("common.backToTheCall")}
      placement="bottom"
    >
      <GroupLink
        href={callPathFor(call)}
        aria-label={t("groups.groupSidebar.backToTheCallInName", { name })}
        className="flex max-w-[12rem] shrink-0 items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-100 px-3 py-2 text-sm transition hover:bg-white dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800"
      >
        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
        <MdVolumeUp className="h-4 w-4 shrink-0 text-emerald-600" />
        <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">{name}</span>
      </GroupLink>
    </Tooltip>
  );
}
