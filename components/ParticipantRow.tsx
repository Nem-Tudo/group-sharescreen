"use client";

import Link from "next/link";
import { memo, type ReactNode } from "react";
import { useSpeaking } from "@/lib/useSpeaking";
import {
  MicIcon,
  MicOffIcon,
  ScreenIcon,
  CameraIcon,
  PhoneCameraIcon,
  HeadphonesOffIcon,
  SpeakerIcon,
  SpeakerMuteIcon,
} from "./icons";
import {
  MdOutlineOndemandVideo,
  MdBackHand,
  MdHandyman,
  MdSyncProblem,
} from "react-icons/md";
import { FaAndroid, FaApple, FaCrown, FaWindows } from "react-icons/fa";
import { DisplayUserName } from "./DisplayUserName";
import type { VerifiedTone } from "@/lib/entitlements";
import { UserAvatar } from "./UserAvatar";
import type { PresenceInfo } from "@/lib/signalingClient";
import { Tooltip, Popover } from "./Tooltip";
import { useT } from "@/lib/useI18n";

// Memoised: the room re-renders on anything in the call, and a list of tens of
// people redrew every row each time. The room hands this stable callbacks that
// take the peer's id (see WatchRoom's participant handlers), and `presence` is
// compared by what it says rather than by the object carrying it.
export const ParticipantRow = memo(function ParticipantRow({
  peerId,
  name,
  isSelf = false,
  isGuest = false,
  userId,
  onOpenProfile,
  micOn,
  silenced = false,
  micsMuted = false,
  sharing,
  screen,
  camera,
  phoneCamera = false,
  sharingVideo = false,
  micStream,
  muted = false,
  onToggleMute,
  volume = 1,
  connectionLost = false,
  audioMissing = false,
  onRetryAudio,
  verified = false,
  flags,
  bot = false,
  nameColor,
  avatarUrl,
  isOwner = false,
  isAdmin = false,
  isApp = false,
  isMobileApp = false,
  mobileAppOS = null,
  desktopAppOS = null,
  isLiteApp = false,
  isNativeApp = false,
  handRaised = false,
  tools,
  presence = { state: "online" },
  menuOpen = false,
  menuContent = null,
  onMenuOpenChange,
  onContextMenu,
}: {
  /** The peer this row is — what the callbacks below are called with. Absent on your own row. */
  peerId?: string;
  name: string;
  isSelf?: boolean;
  isGuest?: boolean;
  // Where this person is right now (see PeerInfo.presence) — the dot on the
  // avatar. Read from the room rather than looked up per account, which is
  // what gives a guest one too: being in this list *is* being connected, so
  // "online" is the right default for anything that does not say.
  presence?: PresenceInfo;
  // Account id (see server/signaling.ts's peerSummary) — only ever a real,
  // viewable profile when the peer isn't a guest. Undefined for a peer sent
  // by an older server version that doesn't include it yet, same as isGuest.
  userId?: string;
  // Open this person's profile without leaving the page. Given by the room,
  // which renders it as a dialog over everything (see UserProfileDialog);
  // where it is absent — the admin console, or any caller that has nowhere to
  // put a dialog — the name stays the ordinary link to /user/[id] it was.
  onOpenProfile?: (userId: string) => void;
  micOn: boolean;
  // A room manager turned their mic off (see the server's "room-silence") —
  // the mic-off icon goes red, so everybody can tell it wasn't their choice.
  silenced?: boolean;
  // They silenced everyone else's mic for themselves ("silenciar microfones").
  // Nothing about what they transmit — see PeerInfo.micsMuted.
  micsMuted?: boolean;
  sharing: boolean;
  // Which of the two channels `sharing` is made of (see PeerInfo.screen in
  // lib/signalingClient.ts). null/undefined means the peer's client never
  // said — that falls back to the single screen icon this row has always
  // shown, rather than guessing a channel and labelling it wrong.
  screen?: boolean | null;
  camera?: boolean | null;
  // Their camera is a phone's ("Celular como câmera") — drawn with the phone
  // camera icon instead of the plain one.
  phoneCamera?: boolean;
  // Whether this person has a room video source on screen (see
  // components/VideoSourceTile) — a different thing from `sharing`, which is
  // about transmitting their own screen or camera. Shown with its own icon
  // because it also says who is allowed to play/pause it.
  sharingVideo?: boolean;
  micStream?: MediaStream | null;
  muted?: boolean;
  onToggleMute?: (peerId: string) => void;
  volume?: number;
  // This peer's audio peer connection is down (failed/disconnected) while we
  // still expect one — see useRoomMedia's recvConnectionStates.
  connectionLost?: boolean;
  // Their mic is on and, for a while now, their audio has not been reaching us
  // (experiment "mic-link-status", see lib/micReliability's useMicReceiveLinks).
  // The mic icon becomes a warning that asks them for a fresh connection.
  audioMissing?: boolean;
  onRetryAudio?: (peerId: string) => void;
  // Forwarded straight to DisplayUserName — see its `verified` prop.
  verified?: VerifiedTone | boolean;
  // Account flags — the badges drawn after the name in the call (experiment
  // "name-badges", see DisplayUserName's inCall).
  flags?: readonly string[] | null;
  // Forwarded to DisplayUserName too — see its `bot` prop (the BOT tag).
  bot?: boolean;
  // Cosmetics-store name color (see PeerInfo.nameColor) — undefined/null for
  // none equipped.
  nameColor?: string | null;
  // Profile picture (see PeerInfo.avatarUrl). Null/undefined falls back to
  // the first default avatar — see UserAvatar.
  avatarUrl?: string | null;
  // Owns this room (see server/roomStore.ts's RoomRecord.ownerId) — gets a
  // gold crown right after the name. Exactly one person in a room has this
  // at a time; ownership moves on when they leave.
  isOwner?: boolean;
  // Promoted by the owner to help run the room (RoomRecord.admins) — the
  // same crown, in a muted color, so the two read as the same kind of thing
  // without looking like two owners.
  isAdmin?: boolean;
  // Connected through the GoLive desktop app instead of a browser (see
  // PeerInfo.app in lib/signalingClient.ts) — gets the same app icon the
  // download/"abrir no aplicativo" surfaces use, so the two read as the same
  // thing. False for anyone on the web, and for a peer sent by a server that
  // predates the field.
  isApp?: boolean;
  // On the Android app. Mutually exclusive with isApp in practice (the server
  // derives both from one platform value), but written as one branch so a
  // client that somehow received both shows one icon rather than two.
  isMobileApp?: boolean;
  /** Which phone app, for the icon and the words; null draws the plain phone (an older server). */
  mobileAppOS?: "ios" | "android" | null;
  /** Which system the desktop app runs on; null draws the plain computer. */
  desktopAppOS?: "windows" | "macos" | "linux" | null;
  /** No Go Live - Lite (cliente nativo): o mesmo computador do app, com um raio. */
  isLiteApp?: boolean;
  /** On the Rust desktop rewrite: the same icon, in green. */
  isNativeApp?: boolean;
  // A raised hand (see components/roomTools/HandRaise) — shown by the name.
  handRaised?: boolean;
  // The room tools this person opened that are still open (see
  // components/roomTools) — an icon by the name, the tools in its tooltip.
  tools?: readonly string[];
  // Right click opens the room's actions for this person (see
  // MemberActionsModal). Omitted where there are none to offer — for yourself,
  // and for anyone when this viewer does not run the room — so the browser's
  // own context menu is left alone rather than replaced with an empty one.
  //
  // Two shapes, and the caller picks by which one it passes.
  // `onMenuOpenChange` opens the panel right beside this row, which is where a
  // menu about somebody belongs; `onContextMenu` just reports the click and
  // lets the caller open whatever it likes, which is what a phone gets — a
  // panel hanging off a row in a 360px column has nowhere to hang.
  // The panel's open state lives with the caller, which draws `menuContent`
  // only for the one row whose menu is open — so that row alone redraws while
  // it is, and the content is never older than the room around it.
  menuOpen?: boolean;
  menuContent?: ReactNode;
  onMenuOpenChange?: (peerId: string, open: boolean) => void;
  onContextMenu?: (peerId: string) => void;
}) {
  const t = useT();
  const speaking = useSpeaking(micOn ? micStream : null);
  const hasMenu = Boolean(peerId && (onMenuOpenChange || onContextMenu));
  // Whether the screen/camera split is actually known for this peer — see
  // the `screen`/`camera` props.
  const knowsChannels = screen != null || camera != null;
  // A guest now has a profile of its own — a small one saying there is no
  // account behind the name (see GuestProfileCard) — so the name is clickable
  // for everybody the server identified. An older server that doesn't send
  // userId yet still leaves the peer inert rather than opening a card about
  // nobody.
  const canOpenDialog = Boolean(userId) && Boolean(onOpenProfile);
  // Navigation is still account-only: /user/[id] is addressed by account and a
  // guest id there is a 404, so a guest's name is a button or nothing at all.
  const canOpenPage = !isGuest && Boolean(userId);
  // Where there is a menu, the name opens *that* rather than jumping straight
  // to the profile — "Ver perfil" lives inside it, alongside sending a
  // message, this listener's volume for them, and (for whoever runs the room)
  // promoting, kicking or banning. One click, one place, same as a group's.
  function openNameMenu() {
    if (!peerId) return;
    if (onMenuOpenChange) onMenuOpenChange(peerId, !menuOpen);
    else onContextMenu?.(peerId);
  }
  const nameElement = (
    <DisplayUserName
      name={name}
      isGuest={isGuest}
      verified={verified}
      flags={flags}
      inCall
      bot={bot}
      // The speaking indicator (name turns green while this person's mic is
      // audibly active) has to win over a custom name color, not just sit
      // under it — DisplayUserName's color is an inline style on the name
      // text itself, which would otherwise mask the outer span's Tailwind
      // color the moment someone equips one. Suppressing the prop while
      // speaking lets that text inherit the outer span's color instead.
      color={speaking ? undefined : nameColor}
      connectionLost={connectionLost}
      className={`truncate font-medium transition-colors ${
        speaking
          ? "text-emerald-600 dark:text-emerald-400"
          : isSelf
            ? "text-zinc-900 dark:text-zinc-100"
            : ""
      }`}
    />
  );

  const row = (
    <li
      onContextMenu={
        hasMenu
          ? (e) => {
              e.preventDefault();
              openNameMenu();
            }
          : undefined
      }
      // The whole row reacts when there is something behind it, rather than
      // leaving a click to be discovered. A pointer cursor and a hover
      // on the *container* — not just on the name — because the row is the
      // target: the actions are about the person, not about the word.
      title={hasMenu ? t("common.clickToSeeTheActions") : undefined}
      className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm ${
        isSelf ? "bg-zinc-100 dark:bg-zinc-900" : "text-zinc-700 dark:text-zinc-300"
      } ${
        hasMenu ? "cursor-pointer transition hover:bg-zinc-200/70 dark:hover:bg-zinc-800" : ""
      }`}
    >
      {/* items-center, not items-baseline. Everything in this row is either a
          circle or an icon, none of which has a baseline to sit on — under
          baseline alignment they get placed against the name's, which reads as
          the avatar sitting low. The name is the only text here, so there is
          no baseline relationship left to preserve. */}
      <span className="flex min-w-0 items-center gap-1">
        <UserAvatar
          src={avatarUrl}
          name={name}
          size={22}
          presence={presence}
          // The row's own background, not the page's — your own row is
          // tinted, and a white outline on it would read as a hole.
          presenceSurface={isSelf ? "raised" : "page"}
        />
        {hasMenu ? (
          // A button, not a styled link: this goes nowhere, and marking it up
          // as navigation would promise a middle-click and a "copy link
          // address" that do not exist. The link below is still the right
          // element for the case that really is navigation.
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openNameMenu();
            }}
            className="min-w-0 cursor-pointer text-left hover:underline"
          >
            {nameElement}
          </button>
        ) : canOpenDialog && onOpenProfile ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenProfile(userId as string);
            }}
            className="min-w-0 cursor-pointer text-left hover:underline"
          >
            {nameElement}
          </button>
        ) : canOpenPage ? (
          <Link href={`/user/${userId}`} target="_blank" className="min-w-0 hover:underline">
            {nameElement}
          </Link>
        ) : (
          nameElement
        )}
        {isOwner ? (
          <Tooltip content={t("participantRow.nameIsTheRoomSOwner", { name })}>
            <span className="flex shrink-0 items-center self-center">
              <FaCrown className="h-3.5 w-3.5 text-amber-500" />
            </span>
          </Tooltip>
        ) : (
          isAdmin && (
            <Tooltip content={t("participantRow.nameIsAnAdministratorOfThe", { name })}>
              <span className="flex shrink-0 items-center self-center">
                <FaCrown className="h-3 w-3 text-zinc-400 dark:text-zinc-500" />
              </span>
            </Tooltip>
          )
        )}
        {tools && tools.length > 0 && (
          <Tooltip
            content={t("roomTools.usingTools", {
              name,
              tools: tools.map((kind) => t(`roomTools.kind.${kind}`)).join(", "),
            })}
          >
            <span className="flex shrink-0 items-center self-center">
              <MdHandyman className="h-3.5 w-3.5 text-emerald-500" />
            </span>
          </Tooltip>
        )}
        {handRaised && (
          <Tooltip content={t("roomTools.hands.raisedBy", { name })}>
            <span className="flex shrink-0 items-center self-center">
              <MdBackHand className="h-3.5 w-3.5 text-amber-500" />
            </span>
          </Tooltip>
        )}
        {isApp ? (
          <Tooltip
            content={isLiteApp ? t("participantRow.nameIsUsingGoLiveLite", { name }) : t(
              desktopAppOS === "windows"
                ? "participantRow.nameIsUsingTheGoliveWindows"
                : desktopAppOS === "macos"
                  ? "participantRow.nameIsUsingTheGoliveMac"
                  : desktopAppOS === "linux"
                    ? "participantRow.nameIsUsingTheGoliveLinux"
                    : "participantRow.nameIsUsingTheGoliveApp",
              { name }
            )}
          >
            <span className="flex shrink-0 items-center self-center">
              <AppDeviceIcon device={isLiteApp ? "lite" : "pc"} os={desktopAppOS} native={isNativeApp} />
            </span>
          </Tooltip>
        ) : (
          isMobileApp && (
            <Tooltip
              content={t(
                mobileAppOS === "ios"
                  ? "participantRow.nameIsUsingTheGoliveIos"
                  : mobileAppOS === "android"
                    ? "participantRow.nameIsUsingTheGoliveAndroid"
                    : "participantRow.nameIsUsingTheGoliveApp2",
                { name }
              )}
            >
              <span className="flex shrink-0 items-center self-center">
                <AppDeviceIcon device="phone" os={mobileAppOS} />
              </span>
            </Tooltip>
          )
        )}
        {isSelf && <span className="shrink-0 text-xs font-normal text-zinc-500">{t("participantRow.you")}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-zinc-400 dark:text-zinc-500">
        {silenced ? (
          <Tooltip content={t("participantRow.mutedByAdmin", { name })}>
            <span className="flex shrink-0 items-center">
              <MicOffIcon className="h-4 w-4 text-red-500" />
            </span>
          </Tooltip>
        ) : micOn && audioMissing && peerId && onRetryAudio ? (
          // In place of the mic icon rather than beside it: "mic on" is
          // exactly the claim that is not true for this listener right now.
          <Tooltip content={t("participantRow.audioNotArriving", { name })}>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onRetryAudio(peerId);
              }}
              aria-label={t("participantRow.audioNotArrivingRetry", { name })}
              className="flex shrink-0 items-center rounded p-0.5 text-amber-500 transition hover:text-amber-600 dark:hover:text-amber-400"
            >
              <MdSyncProblem className="h-4 w-4" />
            </button>
          </Tooltip>
        ) : micOn ? (
          <MicIcon className="h-4 w-4 text-sky-500" />
        ) : (
          <MicOffIcon className="h-4 w-4 text-zinc-400 dark:text-zinc-600" />
        )}
        {/* Beside the mic and not instead of it: the two say different things
            — whether they are talking, and whether they can hear — and
            somebody with the mic on who silenced everyone is exactly the case
            worth being able to see at a glance. Red rather than the muted grey
            the mic-off icon uses, because this one is the surprising state. */}
        {micsMuted && (
          <Tooltip content={t("participantRow.nameHasMutedTheMicrophonesAnd", { name })}>
            <span className="flex shrink-0 items-center">
              <HeadphonesOffIcon className="h-4 w-4 text-zinc-500" />
            </span>
          </Tooltip>
        )}
        {knowsChannels ? (
          <>
            {screen && (
              <Tooltip content={t("participantRow.nameIsBroadcastingTheirScreen", { name })}>
                <span className="flex shrink-0 items-center">
                  <ScreenIcon className="h-4 w-4 text-emerald-500" />
                </span>
              </Tooltip>
            )}
            {camera &&
              (phoneCamera ? (
                <Tooltip content={t("participantRow.nameIsBroadcastingTheirPhoneCamera", { name })}>
                  <span className="flex shrink-0 items-center">
                    <PhoneCameraIcon className="h-4 w-4 text-violet-500" />
                  </span>
                </Tooltip>
              ) : (
                <Tooltip content={t("participantRow.nameIsBroadcastingTheirCamera", { name })}>
                  <span className="flex shrink-0 items-center">
                    <CameraIcon className="h-4 w-4 text-violet-500" />
                  </span>
                </Tooltip>
              ))}
          </>
        ) : (
          sharing && <ScreenIcon className="h-4 w-4 text-emerald-500" />
        )}
        {sharingVideo && (
          <Tooltip content={t("participantRow.nameAddedOneOrMoreVideo", { name })}>
            <span className="flex shrink-0 items-center">
              <MdOutlineOndemandVideo className="h-4 w-4 text-red-500" />
            </span>
          </Tooltip>
        )}
        {/* Just mute/unmute here — the volume slider itself lives in the
            right-click menu, so hovering this button doesn't pop a control
            over the rest of the list. */}
        {!isSelf && onToggleMute && (
          <Tooltip content={muted ? t("volumeSlider.unmuteAudio") : t("volumeSlider.muteAudio")}>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                if (peerId) onToggleMute(peerId);
              }}
              aria-label={muted ? t("volumeSlider.unmuteAudio") : t("volumeSlider.muteAudio")}
              className="flex shrink-0 items-center rounded p-1 transition hover:text-zinc-700 dark:hover:text-zinc-200"
            >
              {muted || volume === 0 ? (
                <SpeakerMuteIcon className="h-4 w-4 text-red-500" />
              ) : (
                <SpeakerIcon className="h-4 w-4" />
              )}
            </button>
          </Tooltip>
        )}
      </span>
    </li>
  );

  if (!onMenuOpenChange || !peerId) return row;

  // The panel points at this row, so what it is about needs no explaining.
  // "right-start" on a sidebar list puts it beside the name and lets Tippy
  // flip it to the other side when the column is against the window edge.
  return (
    <Popover
      open={menuOpen}
      onClose={() => onMenuOpenChange(peerId, false)}
      placement="right-start"
      content={menuOpen ? menuContent : null}
    >
      {row}
    </Popover>
  );
}, (a, b) => {
  const keys = Object.keys(a) as (keyof typeof a)[];
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (key === "presence") {
      if (a.presence?.state !== b.presence?.state || a.presence?.device !== b.presence?.device) return false;
    } else if (!Object.is(a[key], b[key])) {
      return false;
    }
  }
  return true;
});

/**
 * The app badge: the device — a phone or a computer, drawn here as outlines
 * with an empty screen — and the logo of its system inside that screen. The
 * stock icons both had something on their screens already (a window, a
 * button), and a logo on top of that read as a smudge at 16 px. The phone and
 * the computer are the same fact about a person, so they share size and
 * colour; without a known system it is the bare device, as before.
 */
function AppDeviceIcon({
  device,
  os,
  native = false,
}: {
  device: "phone" | "pc" | "lite";
  os: "ios" | "android" | "windows" | "macos" | "linux" | null;
  native?: boolean;
}) {
  const Logo =
    os === "ios" || os === "macos" ? FaApple : os === "android" ? FaAndroid : os === "windows" ? FaWindows : null;
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={`h-4 w-4 shrink-0 ${native ? "text-emerald-500 dark:text-emerald-400" : "text-indigo-500 dark:text-indigo-400"}`}>
      {device === "phone" ? (
        <>
          <rect x="3.4" y="0.9" width="9.2" height="14.2" rx="2.1" stroke="currentColor" strokeWidth="1.4" />
          {Logo && <Logo x={4.9} y={4.9} size={6.2} />}
        </>
      ) : (
        <>
          <rect x="0.9" y="1.7" width="14.2" height="9.6" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
          <path d="M8 11.3v2.4M4.8 14.3h6.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          {device === "lite" ? (
            // Go Live - Lite: o raio do logo dele no lugar do logo do sistema.
            <path d="M8.9 2.9 5.6 7.2h2.3l-.8 3.2 3.4-4.5H8.2l.7-3Z" fill="#f59e0b" />
          ) : (
            Logo && <Logo x={5.1} y={3.6} size={5.8} />
          )}
          {/* Linux: a terminal prompt rather than Tux, whose outline drawing
              turns into a smudge at this size. */}
          {os === "linux" && (
            <path
              d="M4.4 4.6l2.3 1.9-2.3 1.9M7.9 8.5h3.6"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </>
      )}
    </svg>
  );
}
