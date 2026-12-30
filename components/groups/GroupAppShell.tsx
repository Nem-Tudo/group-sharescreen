"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import useNtPopups from "ntpopups";
import { MdHome } from "react-icons/md";
import { AccountMenu } from "@/components/AccountMenu";
import { CallOutlet } from "@/components/CallOutlet";
import { GroupHeaderMenu } from "@/components/groups/GroupHeaderMenu";
import { RoomProOfferButton } from "@/components/RoomProOffer";
import { ColumnResizeHandle, useColumnWidth, type ColumnWidthSpec } from "@/components/ColumnResize";
import { DmRecentStrip } from "@/components/DmRecentStrip";
import { useBlockNativeContextMenu } from "@/components/ContextMenuHost";
import { AccountModal } from "@/components/AccountModal";
import { NotificationInboxBell } from "@/components/NotificationInboxBell";
import { MIN_CARD_HEIGHT_PX } from "@/components/PartnerCard";
import { RoomAccountCard } from "@/components/RoomAccountCard";
import { Tooltip } from "@/components/Tooltip";
import { UpdateAppButton } from "@/components/UpdateAppButton";
import { GroupNavContext } from "@/components/groups/groupNav";
import { GroupMobileBar, GroupMobilePeek } from "@/components/groups/GroupMobile";
import { MobileSheet } from "@/components/MobileSheet";
import { GroupMembersPanel } from "@/components/groups/GroupMembersPanel";
import { GroupPartnerSlot } from "@/components/groups/GroupPartnerSlot";
import { openGroupProfile } from "@/components/groups/groupProfile";
import { GroupMemberMenuHost, GroupProfileHost } from "@/components/groups/GroupMemberActions";
import { GroupRail } from "@/components/groups/GroupRail";
import { GroupIndex, GroupRoom } from "@/components/groups/GroupPages";
import { GroupsHome } from "@/components/groups/GroupsHome";
import { GroupsExplore, GroupsHubHome } from "@/components/groups/GroupsHub";
import { GroupsMobileList } from "@/components/groups/GroupsMobileList";
import { GroupLink } from "@/components/groups/GroupLink";
import { useGroupsHub } from "@/lib/groupsHub";
import { GroupsRoomsPage } from "@/components/groups/GroupsRoomsView";
import {
  GroupActions,
  GroupRoomsPanel,
  VoiceCallLink,
  VoiceControls,
} from "@/components/groups/GroupSidebar";
import { useAccountToken } from "@/lib/accountApi";
import { setCallChrome, useCallSession } from "@/lib/callSession";
import { trackFeatureEvent, useFeature } from "@/lib/features";
import { useSwipeBack } from "@/lib/useSwipeBack";
import { useSwipeToOpen } from "@/lib/useSwipeToOpen";
import { useAccountCardOnScreen } from "@/lib/settingsHub";
import { useGuestToken } from "@/lib/guestToken";
import { groupPath, groupVoiceHandle, parseGroupsPath, type GroupsRoute } from "@/lib/groupLinks";
import { prefetchChannel } from "@/lib/groupCache";
import { GroupShellContext, registerGroupShell, useGroupNavigation } from "@/lib/groupNavigation";
import { canInChannel } from "@/lib/groupPermissions";
import { rememberVoiceRoute } from "@/lib/lastScreen";
import { setDirectMessagesOutlet } from "@/lib/dmWindow";
import { useDmCallColumnsCollapsed } from "@/lib/dmCallColumns";
import {
  getGroupVoiceSession,
  setGroupVoiceSession,
  useGroupVoiceColumns,
  useGroupVoiceSession,
} from "@/lib/groupVoiceSession";
import { signalingClient } from "@/lib/signalingClient";
import {
  ROOM_SHELL_EVENTS,
  ROOM_SHELL_FEATURE,
  parseWatchPath,
  RoomShellHostContext,
  shellPageOf,
  useRoomShell,
  useRoomShellPageEvents,
  type RoomShellState,
} from "@/lib/roomShell";
import { useSignalingSelector } from "@/lib/useSignalingSelector";
import { selectRoom } from "@/lib/signalingSelectors";
import { onGroupRemoved, refreshGroups, resetGroups, useGroupDetail } from "@/lib/useGroups";
import { LG_BREAKPOINT_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { useHeaderFit } from "@/lib/headerFit";
import { useRoomTheme } from "@/lib/useRoomTheme";
import { useT } from "@/lib/useI18n";
import {
  SWIPE_FOLLOW_EVENTS,
  SWIPE_FOLLOW_FEATURE,
  SWIPE_ROOMS_EVENTS,
  SWIPE_ROOMS_FEATURE,
} from "@/components/groups/GroupMobile";
import { haptic } from "@/lib/nativeApp";

// The rooms column's gap-3, between the rooms and the ad under them.
const ASIDE_GAP_PX = 12;


// The two side columns, each dragged wider or narrower from its inner edge (see
// components/ColumnResize). 300px is the width they always had, and what a
// double-click on the grip restores; neither takes more than 30% of the row,
// which on a 1024px screen is exactly that 300px.
const ROOMS_COLUMN: ColumnWidthSpec = {
  storageKey: "groups:roomsColumnWidth",
  defaultWidth: 300,
  min: 240,
  max: 480,
  maxShare: 0.3,
  side: "left",
};
const MEMBERS_COLUMN: ColumnWidthSpec = {
  storageKey: "groups:membersColumnWidth",
  defaultWidth: 300,
  min: 240,
  max: 480,
  maxShare: 0.3,
  side: "right",
};

// The whole of /groups/*, laid out like a room: a top bar, and columns of cards
// on grey — your groups down the far left (see GroupRail), the group's rooms (with the ad square under them) on the
// left, the conversation or the call in the middle, and the group's members
// (with your own card under them) on the right.
//
// While a call is on screen it brings its own right-hand column (the room's
// chat and your card), so the members column steps aside; and the call's own
// header is folded into this bar — its controls in the middle, its page
// buttons on the right (see WatchRoom's inHeaderSlot) — so there is one bar,
// not two.
//
// The call itself is not this shell's any more: it is mounted at the root of
// the app and merely drawn here, in the middle, while its own room is the page
// on screen (see components/RoomCallHost and lib/callSession). This shell
// lends it the top bar's slots and says when to draw it; leaving /groups
// altogether now carries the call along instead of hanging it up.
//
// And it is what draws the page, too: the view in the middle is picked from
// the address here (GroupsView), not handed down by the route. Moving between
// rooms and groups is a pushState (see lib/groupNavigation), which changes the
// address without a server round trip — the pages under app/(shell)/groups
// render nothing, and exist so that a reload or a shared link resolves.
//
// An ordinary room's page (/watch/:handle) is under this shell as well (see
// app/(shell)/layout.tsx), and there the page *is* the room: it renders the
// room itself (WatchRoomStage), and this shell only frames it — the rail on
// the left, this bar on top with the room's name, controls and buttons
// portalled into it — in the experiment "room-shell" (see lib/roomShell).
// Outside it, or below xl, the shell draws nothing at all around the room,
// which then has its own header and columns exactly as it always had. The
// page stays at the same place in the tree either way, so the frame coming or
// going (a resize, the experiment's answer arriving) never re-mounts it.

export function GroupAppShell({ children }: { children: ReactNode }) {
  const t = useT();
  // Off the path, never useParams: after a shallow navigation the params still
  // describe whichever page the server last rendered.
  const pathname = usePathname();
  const route = parseGroupsPath(pathname);
  // Not a group page: the only other page under this shell is a room's.
  const roomHandle = route ? null : parseWatchPath(pathname);
  // Or one of the site's other pages (phase 2).
  const shellPage = route || roomHandle !== null ? null : shellPageOf(pathname);
  // The exposure is counted here, the one place the frame is drawn.
  const roomShell = useRoomShell(roomHandle, { page: shellPage !== null });
  // Whether this shell draws its frame — the bar, the rail, the columns. On
  // every group page; on a room's page, or another page of the site, only in
  // the experiment (xl up).
  const framed = route !== null || roomShell.on;
  // One of the site's other pages, framed: it scrolls inside the frame, and
  // its own top bar steps aside (see SiteHeader, which reads RoomShellHostContext).
  const hostedPage = shellPage !== null && framed;
  // The same page, unframed: everything this shell wraps around it is
  // `display: contents`, so the page is laid out exactly as it was before it
  // lived under this layout — scrolling the document, its sticky bar sticking.
  // The elements stay in the tree either way, so the frame coming or going
  // never re-mounts the page.
  const plainPage = shellPage !== null && !framed;
  useEffect(() => {
    if (hostedPage && shellPage) {
      trackFeatureEvent(ROOM_SHELL_EVENTS.page, { feature: ROOM_SHELL_FEATURE, tags: { page: shellPage } });
    }
  }, [hostedPage, shellPage]);
  // A framed room keeps an ordinary room's faint blue (see globals.css,
  // data-rr-tint), and the frame around it wears it too, so the rail and the bar
  // do not sit grey around a bluish room.
  const roomTint = roomShell.on;
  // The house in the bar leads to the home inside the layout (see GroupsView).
  const hub = useGroupsHub({ track: false });
  // The expanded private messages are a page of their own: no group behind them.
  const groupId = route && (route.kind === "group" || route.kind === "room") ? route.groupId : null;
  const roomId = route?.kind === "room" ? route.roomId : null;
  const navigation = useGroupNavigation();
  useEffect(() => registerGroupShell(), []);
  // An app, not a document: the right button is ours everywhere on the group
  // pages (see ContextMenuHost's stand-in for the browser's menu), and text
  // only selects where there is something worth copying — the messages, and
  // whatever is typed (see the select-text on those, and globals.css).
  // Not on a room's page, framed or not: the room keeps the browser's menu it
  // has always had.
  useBlockNativeContextMenu(route !== null);
  const { openPopup } = useNtPopups();
  const { detail } = useGroupDetail(groupId);
  // The group's look, painted here once for every page of it: the group's own
  // theme when an admin set one, otherwise each person's own — the room rule,
  // at the scale of the group (the call inside paints nothing of its own; see
  // WatchRoom). Undefined while the group loads, so the viewer's colours do not
  // flash first. On /groups itself there is no group: your own theme.
  // A room's page paints its own (the room's theme, see WatchRoom), framed or
  // not: two painters on one page would fight over it.
  useRoomTheme(groupId ? (detail ? detail.group.theme ?? null : undefined) : null, null, route !== null);
  const session = useGroupVoiceSession();
  // Any call this tab is in — a group's, or an ordinary room's carried in from
  // elsewhere on the site. Both get the same place in this bar.
  const call = useCallSession();
  const isWide = useMediaQuery(LG_BREAKPOINT_QUERY);
  const accountCardOnScreen = useAccountCardOnScreen();
  const [navOpen, setNavOpen] = useState(false);
  // The group's people as a sheet, below lg — see GroupNavContext.openMembers.
  const [membersOpen, setMembersOpen] = useState(false);
  const [accountModal, setAccountModal] = useState<"login" | "create" | null>(null);
  // What the rooms column keeps from the ad under it — see GroupRoomsPanel's
  // onMinHeight. 0 until the rooms have been measured.
  const [roomsMinHeight, setRoomsMinHeight] = useState(0);
  // Where the call's header controls are portalled to — see WatchRoom's
  // headerSlots. State rather than refs, so the room re-renders once they exist.
  // `start` is where an ordinary room's page puts its name and description.
  const [startSlot, setStartSlot] = useState<HTMLDivElement | null>(null);
  // The conversations after it, which slide over as a room's name comes and goes.
  const [dmStrip, setDmStrip] = useState<HTMLDivElement | null>(null);
  useSlideAfterSlot(startSlot, dmStrip);
  const [centerSlot, setCenterSlot] = useState<HTMLDivElement | null>(null);
  const [rightSlot, setRightSlot] = useState<HTMLDivElement | null>(null);
  const [endSlot, setEndSlot] = useState<HTMLDivElement | null>(null);
  // Where a group voice room's music bars are drawn — see CallChrome.musicSlot.
  const [musicSlot, setMusicSlot] = useState<HTMLDivElement | null>(null);
  // The bar's row and the two clusters that grow as a call fills them, for
  // measuring what fits (see lib/headerFit). State, like the slots, so the
  // measuring starts once they exist.
  const [headerRow, setHeaderRow] = useState<HTMLDivElement | null>(null);
  const [headerCenter, setHeaderCenter] = useState<HTMLDivElement | null>(null);
  const [headerRight, setHeaderRight] = useState<HTMLDivElement | null>(null);
  // Where the private messages draw themselves when expanded — beside the
  // groups, in place of the group's own columns (see lib/dmWindow's outlet).
  const [dmSlot, setDmSlot] = useState<HTMLDivElement | null>(null);
  const dmDocked = isWide && route?.kind === "dms";
  useEffect(() => {
    if (!dmSlot) return;
    setDirectMessagesOutlet(dmSlot);
    return () => setDirectMessagesOutlet(null, dmSlot);
  }, [dmSlot]);
  // Leaving that page — a group picked on the rail, the back button — closes
  // them: see DirectMessagesHost, which keeps the window and the address in step.

  // What the call borrows from the group while the group's pages are the ones
  // on screen: this bar's two slots for the room's own controls, and the way
  // to open the rooms drawer on a phone. Published rather than handed down,
  // because the room is no longer mounted below this — it lives at the root of
  // the app now (see components/RoomCallHost). Its presence is also what tells
  // the host not to draw its floating call bar: from lg up this bar already
  // carries one (see GroupSidebar's VoiceCallLink and VoiceControls).
  const openNav = useCallback(() => setNavOpen(true), []);
  // On a phone the group's own page is its list of rooms (see GroupPages'
  // GroupMobileHome), one level above a room. A drag from left to right across
  // a room goes there — what the bar's back arrow does — in the experiment
  // SWIPE_ROOMS_FEATURE. Not over a call: its tiles pan and zoom under the
  // finger, its own panels slide, and it has its own button for the rooms.
  const [middleColumn, setMiddleColumn] = useState<HTMLDivElement | null>(null);
  const swipeAvailable =
    !isWide && Boolean(groupId && roomId) && !(session && session.groupId === groupId && session.channelId === roomId);
  const swipeReady = swipeAvailable && !navOpen && !membersOpen;
  const goToRooms = () => {
    if (!groupId) return;
    haptic("tap");
    trackFeatureEvent(SWIPE_ROOMS_EVENTS.swipe, { feature: SWIPE_ROOMS_FEATURE });
    trackFeatureEvent(SWIPE_FOLLOW_EVENTS.open, { feature: SWIPE_FOLLOW_FEATURE });
    navigation.push(groupPath(groupId));
  };
  // In the experiment SWIPE_FOLLOW_FEATURE the whole of this shell — the bar
  // and the room — follows the finger, over the group's page (GroupMobilePeek).
  const swipeFollows = useFeature(SWIPE_FOLLOW_FEATURE, { track: swipeAvailable }).enabled;
  const [shell, setShell] = useState<HTMLDivElement | null>(null);
  const [peek, setPeek] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
    music: number;
  } | null>(null);
  useSwipeToOpen(middleColumn, swipeReady && !swipeFollows, goToRooms);
  useSwipeBack(middleColumn, shell, swipeReady && swipeFollows && detail !== null, {
    onStart: () => {
      if (!shell) return;
      const { top, left, width, height } = shell.getBoundingClientRect();
      setPeek({ top, left, width, height, music: musicSlot?.offsetHeight ?? 0 });
    },
    onOpen: goToRooms,
    onCancel: () => trackFeatureEvent(SWIPE_FOLLOW_EVENTS.cancel, { feature: SWIPE_FOLLOW_FEATURE }),
    onSettled: () => setPeek(null),
  });
  // Only while the frame is drawn: on an unframed room's page the room has its
  // own header, and lending it this bar's (empty) slots would hide that one.
  useEffect(() => {
    if (!framed) {
      setCallChrome(null);
      return;
    }
    setCallChrome({
      headerSlots: { start: startSlot, center: centerSlot, right: rightSlot, end: endSlot },
      musicSlot,
      onOpenNav: openNav,
    });
    return () => setCallChrome(null);
  }, [framed, startSlot, centerSlot, rightSlot, endSlot, musicSlot, openNav]);

  // A different person — logging in, out, or into another account — is a
  // different set of groups. Skipped on the first render, which is not a change.
  const accountToken = useAccountToken();
  const guestToken = useGuestToken();
  const identity = accountToken ?? guestToken;
  const previousIdentity = useRef(identity);
  // The voice room address last joined from — see the join effect below.
  const joinedRouteRef = useRef<string | null>(null);
  useEffect(() => {
    if (previousIdentity.current === identity) return;
    previousIdentity.current = identity;
    // The new person has joined nothing yet: an open voice room's address
    // should put *them* in it once their groups load, as it always did.
    joinedRouteRef.current = null;
    setGroupVoiceSession(null);
    resetGroups();
    void refreshGroups();
  }, [identity]);

  // Opening a voice room's address is joining it — unless it is locked to this
  // person (no "Conectar", see lib/groupPermissions), in which case the page
  // says so instead (GroupPages' GroupRoom). Also keeps the call's labels
  // current when the room or the group is renamed while connected.
  //
  // Once per arrival at that address, not on every run of this effect. It runs
  // again whenever the group's detail changes, and leaving a voice room is
  // itself such a change (who is in which room). Hanging up clears the session
  // and *then* navigates to the group's page, so when that update landed first
  // the address still named the voice room and this joined it straight back —
  // the "left and it put me back in" bug, which never happened from a text
  // room because there the address named no voice room to rejoin.
  //
  // Recorded only when a join actually happens, so an address opened before
  // the group loaded, or before this person was allowed to connect, still
  // joins the moment it can. Cleared on arriving anywhere else, so coming back
  // to the room joins it again.
  const routeChannel = detail?.channels.find((c) => c.id === roomId) ?? null;
  // A voice room's address joins it, so reopening the app on it would too:
  // it is remembered as the group's page instead (see lib/lastScreen).
  useEffect(() => {
    if (!groupId || routeChannel?.kind !== "voice") return;
    rememberVoiceRoute(`/groups/${groupId}/${routeChannel.id}`, `/groups/${groupId}`);
  }, [groupId, routeChannel?.kind, routeChannel?.id]);
  useEffect(() => {
    if (!detail || !groupId) return;
    const current = getGroupVoiceSession();
    if (routeChannel?.kind === "voice" && canInChannel(detail, routeChannel, "connect")) {
      const routeKey = `${groupId}/${routeChannel.id}`;
      const inThisRoom = current?.groupId === groupId && current.channelId === routeChannel.id;
      if (joinedRouteRef.current !== routeKey || inThisRoom) {
        joinedRouteRef.current = routeKey;
        setGroupVoiceSession({
          groupId,
          channelId: routeChannel.id,
          handle: groupVoiceHandle(routeChannel.id),
          channelName: routeChannel.name,
          groupName: detail.group.name,
        });
      }
      return;
    }
    joinedRouteRef.current = null;
    if (current?.groupId === groupId) {
      const channel = detail.channels.find((c) => c.id === current.channelId);
      if (!channel) setGroupVoiceSession(null);
      else setGroupVoiceSession({ ...current, channelName: channel.name, groupName: detail.group.name });
    }
  }, [detail, groupId, routeChannel]);

  // Moved to another voice room by somebody with "moveMembers": the call has
  // already switched (see the signaling client's "group-moved"); the page
  // follows only when it was showing the room we were taken out of, so
  // somebody reading a text room stays where they are.
  const groupMovedSeq = useSignalingSelector((s) => s.groupMovedSeq);
  const handledMoveSeqRef = useRef(groupMovedSeq);
  useEffect(() => {
    if (handledMoveSeqRef.current === groupMovedSeq) return;
    handledMoveSeqRef.current = groupMovedSeq;
    const moved = signalingClient.getSnapshot().groupMoved;
    if (!moved || moved.groupId !== groupId || !moved.fromChannelId || moved.fromChannelId !== roomId) return;
    joinedRouteRef.current = `${moved.groupId}/${moved.channelId}`;
    navigation.replace(groupPath(moved.groupId, moved.channelId));
  }, [groupMovedSeq, groupId, roomId, navigation]);

  // Taken out of a group: hang up if the call was in it, and leave its pages.
  useEffect(
    () =>
      onGroupRemoved(({ groupId: removedId, reason }) => {
        if (getGroupVoiceSession()?.groupId === removedId) setGroupVoiceSession(null);
        if (removedId !== groupId || reason === "left") return;
        navigation.replace("/groups");
        const message =
          reason === "deleted"
            ? t("groups.groupAppShell.thisGroupWasDeletedByIts")
            : reason === "banned"
              ? t("groups.groupAppShell.youHaveBeenBannedFromThis")
              : t("groups.groupAppShell.youHaveBeenRemovedFromThis");
        void openPopup("generic", { data: { title: t("groups.groupAppShell.youLeftTheGroup"), message } });
      }),
    [groupId, navigation, openPopup, t]
  );

  // Leaving /groups does *not* hang up any more. The room is mounted at the
  // root of the app now (see components/RoomCallHost), so a call carries on
  // while its group's pages are not the ones on screen — the same way it
  // already carried on while a text room of the group was.
  //
  // Every text room of the open group, warmed once the group is known, so the
  // next one clicked opens on its messages instead of on a spinner (see
  // lib/groupCache — a room already fresh costs nothing). After a beat, so the
  // room on screen gets the network first; and only a dozen, for a group that
  // has made a hobby of rooms.
  const textRoomIds =
    detail?.chatAvailable && groupId
      ? detail.channels
          .filter((c) => c.kind === "text")
          .slice(0, 12)
          .map((c) => c.id)
          .join(",")
      : "";
  useEffect(() => {
    if (!groupId || !textRoomIds) return;
    const timer = setTimeout(() => {
      for (const channelId of textRoomIds.split(",")) prefetchChannel(groupId, channelId);
    }, 600);
    return () => clearTimeout(timer);
  }, [groupId, textRoomIds]);

  const voiceVisible = Boolean(session && session.groupId === groupId && session.channelId === roomId);
  // The rail of groups and the rooms column, folded away by the call on screen
  // to give it their width — the group's "ocultar participantes" (see
  // lib/groupVoiceSession's GroupVoiceColumns). Only while that call is the
  // page: every other page of the group has them as always.
  // A direct call is drawn inside the private messages, on the thread of the
  // person it is with (see DirectMessagesModal) — so while that is the page,
  // the call is on screen just as a group's voice room is, and this bar must
  // not offer the way back to a call already in front of you, nor repeat the
  // buttons the room itself is putting in it.
  const dmCallVisible = Boolean(
    route?.kind === "dms" && call?.dm && call.dm.userId === route.withUserId
  );
  // A framed room's page drawing its own call (see WatchRoomStage, which draws
  // it once the session is this room's): the call is the page, as above.
  const roomOnScreen = Boolean(
    roomShell.on && roomHandle && call && !call.group && !call.dm && call.handle === roomHandle
  );
  const callOnScreen = voiceVisible || dmCallVisible || roomOnScreen;
  // Whether the call on screen is putting its own page buttons (Pro, "⋯") in
  // this bar, so the bar's copies step aside. A framed room does only once it
  // is in: until then — joining, an error to explain, a name to pick — it
  // draws a screen of its own with no header at all, and the bar keeps its own.
  const joinedRoom = useSignalingSelector(selectRoom);
  const callButtonsInBar = voiceVisible || dmCallVisible || (roomOnScreen && joinedRoom === roomHandle);
  const voiceColumns = useGroupVoiceColumns();
  const columnsCollapsed = voiceVisible && isWide && Boolean(voiceColumns?.collapsed);
  const collapseColumns = voiceVisible && voiceColumns?.canCollapse ? voiceColumns.toggle : undefined;
  // The same fold, for a direct call: it is drawn inside the private messages,
  // which already have a list column of their own, so what a call there folds
  // away is this rail and that list together (see lib/dmCallColumns, which is
  // also what puts them back when the call ends).
  const dmColumnsCollapsed = useDmCallColumnsCollapsed();
  // And for a framed room's page: its "ocultar participantes" folds its own
  // participant column and this rail together (the room publishes it the way a
  // group's voice room does — see WatchRoom's publishesGroupColumns).
  const roomColumnsCollapsed = roomOnScreen && isWide && Boolean(voiceColumns?.collapsed);
  const railHidden =
    columnsCollapsed || (dmCallVisible && isWide && dmColumnsCollapsed) || roomColumnsCollapsed;
  const { setElement: setRoomsColumn, style: roomsColumnStyle, handle: roomsColumnHandle } =
    useColumnWidth(ROOMS_COLUMN);
  const { setElement: setMembersColumn, style: membersColumnStyle, handle: membersColumnHandle } =
    useColumnWidth(MEMBERS_COLUMN);
  const closeNav = () => setNavOpen(false);
  // Only a call puts controls in the middle of the bar, and only from lg up —
  // anywhere else the bar is what it always was.
  const headerFit = useHeaderFit(headerRow, [headerCenter, headerRight], Boolean(call) && isWide);

  // Below lg the call gets a strip of its own under the bar.
  const callStrip =
    framed && call && !callOnScreen ? (
      <div className="shrink-0 border-b border-black/10 bg-white px-3 py-1.5 lg:hidden dark:border-white/10 dark:bg-zinc-950">
        <VoiceControls className="w-full" />
      </div>
    ) : null;

  return (
    <GroupNavContext.Provider value={{ openNav: () => setNavOpen(true), openMembers: () => setMembersOpen(true) }}>
      {/* Before the shell, so the shell is drawn over it. */}
      {peek && detail && <GroupMobilePeek detail={detail} rect={peek} strip={callStrip} />}
      {/* data-room-page: a group's voice room wears its theme inside this
          shell, and this is the element painting the page behind it.
          Unframed (a room's page outside the experiment) it is a bare box:
          no marks, no colour of its own — the room inside is the page, and
          paints it, wallpapers included. */}
      <div
        ref={setShell}
        data-group-shell={framed ? "" : undefined}
        data-room-page={framed ? "" : undefined}
        data-rr-tint={roomTint ? "" : undefined}
        className={
          plainPage
            ? "contents"
            : `flex min-h-0 flex-1 flex-col ${framed ? "bg-zinc-50 dark:bg-black" : ""} ${
                // A framed room keeps its text selectable, as it always was.
                route ? "select-none" : ""
              }`
        }
      >
        {framed && (
        <header
          data-header-compact={headerFit >= 1 ? "" : undefined}
          className={`shrink-0 border-b border-black/10 bg-white dark:border-white/10 dark:bg-zinc-950 ${
            isWide ? "px-3 py-2 sm:px-4" : "px-2"
          }`}
        >
          {/* A phone's bar is its own thing: a back arrow and where you are,
              a screen per level (see GroupMobile). */}
          {!isWide && (
            <GroupMobileBar
              route={route?.kind === "dms" ? { kind: "home" } : route}
              detail={detail}
              channel={routeChannel}
              setRightSlot={setRightSlot}
              setEndSlot={setEndSlot}
              voiceVisible={callOnScreen}
              setCenterSlot={setCenterSlot}
              onOpenMembers={() => setMembersOpen(true)}
            />
          )}
          {/* The call's controls stay in the middle while there is room for
              them there. The right column never gives up any of its own width
              (max-content) — it used to be able to shrink to nothing, which is
              how its buttons ended up drawn over the controls — and the left,
              where the group's name truncates, gives way first. When even that
              is not enough the bar steps down (see lib/headerFit). */}
          {isWide && (
          <div
            ref={setHeaderRow}
            className={
              headerFit === 2
                ? "flex items-center gap-2 lg:grid lg:grid-cols-[minmax(0,1fr)_max-content] lg:gap-x-3 lg:gap-y-2"
                : "flex items-center gap-2 lg:grid lg:grid-cols-[minmax(10rem,1fr)_auto_minmax(max-content,1fr)] lg:gap-3"
            }
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {/* The house: the home inside this layout (experiment
                  groups-hub) — starting and joining rooms without leaving it —
                  or, outside the experiment, the site's own home. */}
              {hub ? (
                <Tooltip content={t("groups.hub.title")} placement="bottom">
                  <GroupLink
                    href="/groups"
                    aria-label={t("groups.hub.title")}
                    aria-current={route?.kind === "home" ? "page" : undefined}
                    className={`flex shrink-0 items-center justify-center rounded-lg p-1.5 text-lg transition hover:bg-zinc-100 hover:text-zinc-950 dark:hover:bg-zinc-900 dark:hover:text-zinc-50 ${
                      route?.kind === "home"
                        ? "bg-zinc-100 text-zinc-950 dark:bg-zinc-900 dark:text-zinc-50"
                        : "text-zinc-600 dark:text-zinc-400"
                    }`}
                  >
                    <MdHome />
                  </GroupLink>
                </Tooltip>
              ) : (
                <Tooltip content={t("common.backToHome")} placement="bottom">
                  <Link
                    href="/"
                    aria-label={t("common.home")}
                    className="flex shrink-0 items-center justify-center rounded-lg p-1.5 text-lg text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-50"
                  >
                    <MdHome />
                  </Link>
                </Tooltip>
              )}
              <span className="hidden h-6 w-px shrink-0 bg-zinc-200 sm:block dark:bg-zinc-800" />
              {/* An ordinary room's name, code and description, portalled in
                  by the room while its page is the one on screen (see
                  WatchRoom's inHeaderSlot "start") — first, since on a room's
                  page where you are is the first thing the bar says. Empty,
                  and so not there at all, everywhere else. A box rather than
                  `contents`, so its coming and going can be measured (see
                  useSlideAfterSlot). */}
              <div ref={setStartSlot} className="flex min-w-0 items-center gap-2 empty:hidden" />
              {/* The groups are the column down the left (see GroupRail), so
                  the switcher would only repeat it: its place goes to the
                  private conversations. A phone has its own bar (GroupMobile).
                  On a room's page they come after the room's name and
                  description, so fewer faces there. They slide rather than
                  jump when the name arrives or leaves. */}
              <div ref={setDmStrip} className="flex shrink-0 items-center">
                <DmRecentStrip
                  leading
                  compact={headerFit >= 1}
                  maxFaces={roomHandle !== null ? 3 : undefined}
                />
              </div>
            </div>

            {/* The middle: the call's own controls — mic, sound, screen,
                camera, sources, music, hang up — for as long as you are
                connected, portalled in by the room whether or not it is the
                page on screen. Beside them, while it is not, the way back to it. */}
            <div
              ref={setHeaderCenter}
              className={`hidden items-center gap-2 justify-self-center lg:flex ${
                headerFit === 2 ? "lg:col-span-2 lg:row-start-2" : ""
              }`}
            >
              {call && !callOnScreen && <VoiceCallLink />}
              <div ref={setCenterSlot} className="contents" />
            </div>

            <div
              ref={setHeaderRight}
              className={`ml-auto flex shrink-0 items-center justify-end gap-1.5 lg:ml-0 ${
                headerFit === 2 ? "lg:col-start-2 lg:row-start-1" : ""
              }`}
            >
              {/* The call's page buttons (Pro and the like), portalled in by
                  the room while it is on screen. */}
              <div ref={setRightSlot} className="contents" />
              {/* With no voice room on screen, the bar's own copy — the room
                  puts its Pro button in the slot above while it is. */}
              {!callButtonsInBar && <RoomProOfferButton />}
              {detail && <GroupActions detail={detail} />}
              {/* Private conversations, as faces. From lg up they sit on the
                  left instead, where the switcher was. */}
              <NotificationInboxBell />
              {/* While your card is on screen it already says who you are. */}
              {!accountCardOnScreen && <AccountMenu />}
              <UpdateAppButton />
              {/* Last in the bar: "more options", in the corner — the voice
                  room's while it is on screen, the group bar's own otherwise. */}
              <div ref={setEndSlot} className="contents" />
              {!callButtonsInBar && <GroupHeaderMenu />}
            </div>
          </div>
          )}
        </header>
        )}

        {/* The music of the voice room you are in, as one blue strip right
            under the group's bar — the same place whichever of the group's
            rooms is open, so the song never jumps around the page or out of
            view as you move between them. Empty, and so no height at all,
            when nothing is playing. Filled by the room (see WatchRoom).
            An ordinary room keeps its music under its own part of the page,
            framed or not (see WatchRoom's groupMusicSlot). */}
        {framed && <div ref={setMusicSlot} className="flex shrink-0 flex-col" />}

        {callStrip}

        <div className={plainPage ? "contents" : `flex min-h-0 flex-1 ${framed ? "lg:gap-3 lg:p-3" : ""}`}>
          {/* Every group, down the left edge — from lg up; below that the
              switcher in the bar is the way between them. Hidden rather than
              unmounted while a call folds it away, so it comes back as it was
              left, scrolled and all. On a room's page no tile is the lit one:
              the page is not one of the rail's. */}
          {isWide && framed && (
            <div className={railHidden ? "hidden" : "contents"}>
              <GroupRail
                activeGroupId={groupId}
                roomsActive={route?.kind === "rooms"}
                exploreActive={route?.kind === "explore"}
                elsewhere={route === null}
              />
            </div>
          )}
          {/* The expanded messages, beside the groups. Always there from lg
              up — empty and hidden until used — so the window has somewhere
              to go the moment it expands, with no frame drawn over the whole
              screen first. The group's own columns step aside meanwhile but
              stay mounted: the text room keeps its scroll and its draft, and
              a call its picture. */}
          {isWide && framed && (
            <div ref={setDmSlot} className={dmDocked ? "flex min-h-0 min-w-0 flex-1" : "hidden"} />
          )}
          {/* Folded away with the rail by a call on screen: hidden, so the
              rooms keep their scroll and a half-typed new room's name. */}
          {groupId && (
            <aside
              ref={setRoomsColumn}
              style={roomsColumnStyle}
              className={`${dmDocked || columnsCollapsed ? "hidden" : "hidden lg:flex"} relative shrink-0 flex-col gap-3`}
            >
              <ColumnResizeHandle {...roomsColumnHandle} label={t("groups.groupAppShell.dragToResizeColumn")} />
              {/* Never shorter than its first five rooms (see GroupRoomsPanel's
                  onMinHeight): the ad under it gives way instead, and scrolls.
                  Down to the floor an ad keeps in any column (PartnerCard's
                  MIN_CARD_HEIGHT_PX) — a column shorter than that plus five
                  rooms is too short for both, and the rooms scroll too. */}
              <div
                className="flex min-h-0 flex-1 flex-col"
                style={
                  roomsMinHeight
                    ? { minHeight: `min(${roomsMinHeight}px, calc(100% - ${MIN_CARD_HEIGHT_PX + ASIDE_GAP_PX}px))` }
                    : undefined
                }
              >
                {detail ? (
                  <GroupRoomsPanel
                    detail={detail}
                    activeChannelId={roomId}
                    onMinHeight={setRoomsMinHeight}
                    onCollapse={collapseColumns}
                  />
                ) : (
                  <div className="flex h-full flex-col gap-2 rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="h-12 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-900" />
                    ))}
                  </div>
                )}
              </div>
              {/* Always here, call or no call — see GroupPartnerSlot. But
                  unmounted, not merely hidden, with the column folded away: a
                  hidden ad would go on counting impressions, and the call puts
                  it in its grid instead (see WatchRoom's sponsored tile). */}
              {isWide && !columnsCollapsed && !dmDocked && (
                <GroupPartnerSlot reservedAbove={roomsMinHeight ? roomsMinHeight + ASIDE_GAP_PX : undefined} />
              )}
            </aside>
          )}

          <div
            ref={setMiddleColumn}
            className={dmDocked ? "hidden" : plainPage ? "contents" : "flex min-h-0 min-w-0 flex-1 flex-col"}
          >
            <div className={voiceVisible ? "hidden" : plainPage ? "contents" : "flex min-h-0 flex-1 flex-col"}>
              {/* Marked as inside the shell, so what it draws navigates shallowly
                  even from an effect that runs before the shell has registered
                  (see lib/groupNavigation's GroupShellContext). */}
              <GroupShellContext.Provider value={true}>
                {route && <GroupsView route={route} />}
              </GroupShellContext.Provider>
              {/* The route's own page: empty for a group's (see
                  app/(shell)/groups), kept in the tree so anything Next hangs
                  off it still has its place — and the room itself for a
                  room's (see app/(shell)/watch), told whether this shell is
                  framing it. Always right here, framed or not, so the frame
                  coming and going never re-mounts the page. */}
              {/* Another page of the site, framed, scrolls in here — a card
                  like the columns beside it; unframed, this box is not there
                  at all (`contents`), and neither is it on a group's page,
                  whose own page renders nothing beside GroupsView. A room's
                  page fills it, as it filled the column before. */}
              <div
                className={
                  hostedPage
                    ? "flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-zinc-50 lg:rounded-xl lg:border lg:border-zinc-200 dark:bg-black lg:dark:border-zinc-800"
                    : plainPage || route
                      ? "contents"
                      : "flex min-h-0 flex-1 flex-col"
                }
              >
                <RoomShellHostContext.Provider value={roomShell.on}>{children}</RoomShellHostContext.Provider>
              </div>
            </div>
            {/* Where the call is drawn while its own room is the page being
                looked at. The room is mounted at the root of the app and moved
                in here (see components/RoomCallHost); on every other page of
                the group it is simply not drawn, and goes on regardless. */}
            {voiceVisible && <CallOutlet />}
          </div>

          {/* The group's people, like a room's participant column. Not while
              the call is on screen: it brings its own column (chat and your
              card), and the people in it are on its room card already. */}
          {groupId && detail && !voiceVisible && (
            <aside
              ref={setMembersColumn}
              style={membersColumnStyle}
              className={`${dmDocked ? "hidden" : "hidden lg:flex"} relative shrink-0 flex-col gap-3`}
            >
              <ColumnResizeHandle {...membersColumnHandle} label={t("groups.groupAppShell.dragToResizeColumn")} />
              <div className="flex min-h-0 flex-1 flex-col">
                <GroupMembersPanel detail={detail} channel={routeChannel?.kind === "text" ? routeChannel : null} />
              </div>
              <RoomAccountCard
                onCreateAccount={() => setAccountModal("create")}
                // Your own profile in the same dialog as everybody else in the
                // group (see groupProfile), instead of a new tab. Only ever
                // called for an account, whose profile is read by its id.
                onOpenProfile={(id) => openGroupProfile({ id, name: "", avatarUrl: null, guest: false })}
              />
            </aside>
          )}
        </div>

        {/* Below lg the rooms come up as a sheet from the bottom, the way the
            room's own "Mais opções" does on a phone. */}
        {!isWide && groupId && (
          <MobileSheet open={navOpen} onClose={closeNav} title={t("common.rooms")}>
            {detail ? (
              <GroupRoomsPanel bare detail={detail} activeChannelId={roomId} onNavigate={closeNav} />
            ) : (
              <p className="py-4 text-center text-sm text-zinc-500">{t("common.loading")}</p>
            )}
          </MobileSheet>
        )}

        {/* And its people — the column on the right from lg up. Sized rather
            than left to its content: the list inside is windowed, and a
            window needs a height to fill. */}
        {!isWide && detail && (
          <MobileSheet open={membersOpen} onClose={() => setMembersOpen(false)} className="h-[80dvh]" maxHeight="80dvh">
            <div className="flex h-full min-h-0 flex-col pb-2">
              <GroupMembersPanel bare detail={detail} channel={routeChannel?.kind === "text" ? routeChannel : null} />
            </div>
          </MobileSheet>
        )}

        {/* The one profile dialog for everything in the group — see groupProfile.
            Not on an unframed room's page, which has its own (see WatchRoom). */}
        {framed && <GroupProfileHost detail={detail ?? null} />}
        {/* And the one right-click menu on a person — see GroupMemberActions. */}
        {framed && <GroupMemberMenuHost detail={detail ?? null} />}

        {/* For your card's "criar conta" — the call has its own for its own card. */}
        {framed && (
        <AccountModal
          mode={accountModal}
          onModeChange={setAccountModal}
          initialDisplayName={accountModal ? signalingClient.getSnapshot().name ?? "" : ""}
        />
        )}

        <RoomShellPageEvents pathname={pathname} audience={roomShell.audience} />
      </div>
    </GroupNavContext.Provider>
  );
}

const SLIDE_MS = 320;
const SLIDE_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const FADE_IN_MS = 220;

/**
 * Slides `mover` from where it was to where it now is whenever `slot`'s
 * content changes — a room's name arriving in the bar or leaving it — instead
 * of letting it jump (FLIP: the new place is laid out, and the element is
 * animated in from the old one with a transform). The name fades in as it
 * arrives.
 *
 * Watched with a MutationObserver because the content is portalled in by the
 * room, whose commits are not this component's: its callback runs after the
 * DOM changed and before the frame is painted, so the old position is still
 * the one remembered and nothing is drawn at the new one first. A
 * ResizeObserver only keeps that remembered position up to date as the name
 * truncates with the window, without animating anything.
 */
function useSlideAfterSlot(slot: HTMLElement | null, mover: HTMLElement | null): void {
  useEffect(() => {
    if (!slot || !mover || typeof MutationObserver === "undefined") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    // offsetLeft is the laid-out place, untouched by the animation's transform.
    let last = mover.offsetLeft;
    let wasEmpty = slot.childElementCount === 0;
    let running: Animation | null = null;

    const mutations = new MutationObserver(() => {
      const next = mover.offsetLeft;
      const empty = slot.childElementCount === 0;
      if (!reduced && next !== last && typeof mover.animate === "function") {
        // From wherever it is on screen right now — mid-slide included, so a
        // quick back-and-forth turns around instead of snapping.
        let from = last - next;
        if (running) {
          const transform = getComputedStyle(mover).transform;
          if (transform && transform !== "none") from += new DOMMatrixReadOnly(transform).m41;
          running.cancel();
        }
        const animation = mover.animate(
          [{ transform: `translateX(${from}px)` }, { transform: "translateX(0)" }],
          { duration: SLIDE_MS, easing: SLIDE_EASING }
        );
        running = animation;
        const done = () => {
          if (running === animation) running = null;
        };
        animation.onfinish = done;
        animation.oncancel = done;
      }
      if (!reduced && wasEmpty && !empty && typeof slot.animate === "function") {
        slot.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_IN_MS, easing: "ease-out" });
      }
      wasEmpty = empty;
      last = next;
    });
    mutations.observe(slot, { childList: true, subtree: true, characterData: true });

    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            last = mover.offsetLeft;
          });
    resize?.observe(slot);

    return () => {
      mutations.disconnect();
      resize?.disconnect();
      running?.cancel();
    };
  }, [slot, mover]);
}

/**
 * The experiment "room-shell"'s page events (see lib/roomShell), on both of
 * its sides. A component of its own so that what it listens to — the private
 * messages opening and closing — redraws nothing but this.
 */
function RoomShellPageEvents({ pathname, audience }: { pathname: string; audience: RoomShellState["audience"] }) {
  useRoomShellPageEvents(pathname, audience);
  return null;
}

/**
 * The middle of the screen, for whatever the address names. Keyed by the room,
 * so each one starts fresh — the text room's own state (scroll, the reply
 * being written) belongs to that room.
 */
function GroupsView({ route }: { route: GroupsRoute | null }) {
  const isWide = useMediaQuery(LG_BREAKPOINT_QUERY);
  // Exposure is the rail's (desktop) and the list's (phone), where they show.
  const hub = useGroupsHub({ track: false });
  if (!route || route.kind === "home" || route.kind === "dms") {
    // A phone's /groups is the list of groups — the rail's job there — drawn
    // the chat-app way once either experiment has something to put in it.
    if (!isWide) return <GroupsMobileList />;
    // A desktop's is the home inside the layout (experiment groups-hub).
    if (isWide && hub) return <GroupsHubHome />;
    return <GroupsHome />;
  }
  if (route.kind === "explore") return <GroupsExplore />;
  if (route.kind === "rooms") return <GroupsRoomsPage />;
  if (route.kind === "group") return <GroupIndex key={route.groupId} groupId={route.groupId} />;
  return <GroupRoom key={`${route.groupId}/${route.roomId}`} groupId={route.groupId} roomId={route.roomId} />;
}

// The call's own pieces — the room, the sound of getting in, and hanging up
// when the room throws somebody out — moved to components/RoomCallHost, which
// is where the room lives now.
