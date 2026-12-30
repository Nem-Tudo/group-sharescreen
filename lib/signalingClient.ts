"use client";

import { trackEvent } from "./analytics";
import type { VideoSource, VideoSourceKind } from "./videoSource";
import type { MusicControlMode, MusicSource, MusicSourceKind } from "./musicSource";
import type { Announcement } from "./announcement";
import { readEmbeds, type MessageEmbed } from "./messageEmbeds";
import type { Partner } from "./partner";
import type { Supporter } from "./supporter";
import type { EventPromo } from "./eventPromo";
import { getAccountToken, isAccountSessionToken } from "./accountApi";
import {
  getCaptchaToken,
  isCaptchaScriptUnavailable,
  resetCaptchaScriptCache,
} from "./turnstile";
import {
  FAST_JOIN_CHECK_FEATURE,
  clearCaptchaPass,
  readCaptchaPass,
  syncCaptchaPassOwner,
  writeCaptchaPass,
} from "./captchaPass";
import { getBrowserFingerprint } from "./fingerprint";
import { BUILD_VERSION } from "./buildVersion";
import { currentAnnouncementDevice, getStoredPersistentAnnouncement } from "./announcement";
import { getStoredGuestToken, setStoredGuestToken } from "./guestToken";
import { getInstallId } from "./installId";
import { getDeviceId } from "./deviceId";
import { isUserMentionedInMessage, containsBroadcastMention } from "./chatMentions";
import { showNotification } from "./notifications";
import { isObsClient } from "./browserEnv";
import { getSignalingWsUrl } from "./roomsApi";
import {
  connectedTo,
  patienceMs,
  pickRivalUrl,
  pickSocketUrl,
  roomToCome,
  socketDropped,
  socketUrlAt,
} from "./signalingHosts";
import { withLocaleParam } from "./apiLocale";
import {
  drawSwapAge,
  duringSwap,
  EARLY_SWAP_EVENTS,
  EARLY_SWAP_FEATURE,
  lateFromOldSocket,
  SWAP_CHECK_MS,
  SWAP_DRAIN_MS,
  SWAP_HELD_MAX,
  SWAP_LATE_MS,
  SWAP_REJOIN_TIMEOUT_MS,
  SWAP_RETRY_MS,
  SWAP_TIMEOUT_MS,
} from "./earlySwap";
import { getGroupVoiceSession, setGroupVoiceSession } from "./groupVoiceSession";
import { groupVoiceHandle } from "./groupLinks";
import { refreshIceServers } from "./iceServers";
import { translate } from "@/lib/i18n";
import { attachmentsPreview, parseAttachments, type ChatAttachment } from "./chatAttachments";

// `role: "moderator"` marks a moderator silently watching for moderation
// (see server/signaling.ts's "admin-join") — present in the peer list so
// this client's own useRoomMedia still opens a WebRTC connection to it like
// any other peer, but the UI (WatchRoom) filters it out of what's shown.
// One local file a peer is playing, as announced in "sharing" and echoed back
// by the server (see its ClientInfo.sharingFiles).
export type SharedFile = {
  // The broadcast channel carrying it — "file1".."file3". Also what a control
  // request is addressed to (see useRoomMedia's file-control signal).
  channel: string;
  name: string;
  // Which picker it came from. "music" is the room's soundtrack and belongs in
  // the bar under the header next to a YouTube one (see MusicBar); "video" is
  // something to watch and takes a tile. The channel carrying it is the same
  // either way — this is what says how to present what arrives on it.
  mode: "video" | "music";
  // "owner": only the person playing it may drive it. "anyone": everybody in
  // the room may, by asking that person's client to do it.
  controlMode: "owner" | "anyone";
  playing: boolean;
  positionSeconds: number;
  duration: number;
  index: number;
  count: number;
  // The announcing client's clock, for the position arithmetic. Stamped by the
  // server on arrival, so everyone extrapolates from one clock rather than
  // from the announcer's.
  updatedAt: number;
};

// Somebody a room banned. Mirrors the server's RoomBan (see roomStore.ts).
export type RoomBan = {
  id: string;
  name: string;
  bannedAt: number;
};

export type PeerInfo = {
  id: string;
  name: string;
  // Which of this person's devices in the room this connection is, 1..3 (see
  // the server's ClientInfo.deviceNo). Undefined from a server that predates
  // it, and — importantly — never rendered on its own: the "(2)" only appears
  // while `userId` has more than one device present, so somebody alone in the
  // room is never labelled. See lib/displayName.ts.
  device?: number;
  sharing: boolean;
  // Which of the two video channels the peer is broadcasting — `sharing` is
  // just the two OR-ed together. null when the peer's client never reported
  // the breakdown (older client), which is not the same as false: the admin
  // UI shows a generic "transmitindo" for null instead of guessing a
  // channel. Undefined only from a server that predates the fields.
  screen?: boolean | null;
  camera?: boolean | null;
  // Their camera is a phone's ("Celular como câmera", lib/phoneCamera).
  // Undefined from a server that predates it, read as false.
  phoneCamera?: boolean;
  // The name of the local file this peer is playing into the room, when their
  // screen channel is carrying one rather than a screen (see
  // lib/localMediaSource.ts and the server's ClientInfo.sharingFile). Null
  // otherwise, and undefined from a server that predates it — both mean "an
  // ordinary transmission", which is how every reader treats them.
  //
  // What it is for: a local file arrives through the same channel as a screen
  // share and would otherwise be captioned as one. This is what lets its tile
  // be labelled as the video source it actually is.
  // Every local file this peer is currently playing into the room, one per
  // broadcast channel (see lib/localMediaSource.ts). Empty — or undefined from
  // a server that predates it — when they are playing none.
  //
  // Carries what a viewer's tile needs and nothing else: which file, who may
  // drive it, and the discrete playback facts everyone extrapolates a position
  // from (see localFilePosition). The picture itself arrives as live video on
  // the channel this names.
  files?: SharedFile[];
  // Their transmissions are still up, but blanked while they watch an ad or
  // buy Pro (see lib/broadcastAdGate.ts). Not the same as `sharing: false`
  // and deliberately so: the tile stays, the connection stays, and what
  // changes is that it is painted black with a line saying why. Undefined
  // from a server that predates it, read as false — which is the old
  // behaviour, an ordinary tile.
  adPaused?: boolean;
  mic: boolean;
  // Whether they have silenced everyone else's mic for themselves
  // ("silenciar microfones"). Their own listening setting — nothing about
  // what they transmit — shown in the participant list because talking to
  // somebody who cannot hear you is the one thing that list can save you
  // from. Undefined from a server that predates it, read as false.
  micsMuted?: boolean;
  // How this peer wants their own transmissions turned/flipped for the whole
  // room ("girar/inverter" — see lib/tileOrientation.ts), one entry per
  // broadcast channel ("screen", "camera", "screen2", "file1", ...). Absent
  // from an older server, and empty for anyone who never touched it — both
  // read as "the picture as it comes". A viewer's own turn of the same tile
  // overrides this for them alone and is never announced.
  orientations?: Record<string, { rotation?: number; flipX?: boolean; flipY?: boolean }>;
  role?: "moderator" | "obs";
  obsTarget?: string;
  // Set when this connection is the iPhone app's screen broadcast (ios/App/
  // Broadcast): the id of the connection of the person it belongs to. See
  // isAttachedScreenCompanion.
  screenOf?: string | null;
  // Stable per-account/per-guest identity (see server/signaling.ts's
  // stableUserId) — unlike `id`, which is reissued on every reconnect, this
  // stays the same across reloads for the same person. Undefined only for a
  // peer sent by an older server version that doesn't send it yet.
  userId?: string;
  // Not logged into a registered account (see server/signaling.ts's
  // peerSummary) — every name-displaying UI (ParticipantRow, VideoTile
  // labels, ChatPanel) renders this as a "(guest)" suffix via
  // lib/displayName.ts. Undefined only for a peer sent by an older server
  // version that doesn't send it yet — treated the same as `false`.
  isGuest?: boolean;
  // Account flags (e.g. "VERIFIED") — see RegisteredAccount.flags below.
  // Undefined for a guest, or a peer sent by an older server version that
  // doesn't include this yet; DisplayUserName treats both the same (no
  // badge). Only ever meaningful for a real account, never a guest name.
  flags?: string[];
  // A bot account (see the API's accountModels.ts's AccountDoc.bot) — gets
  // the BOT tag after its name. Undefined from an older server, read as false.
  bot?: boolean;
  // Cosmetics-store name color (see lib/cosmetics.ts and
  // components/DisplayUserName's `color` prop) — the hex value of whichever
  // "name_color" product this peer has equipped, or null/undefined for none
  // (a guest, an account with nothing equipped, or a peer sent by an older
  // server version that doesn't include this yet).
  nameColor?: string | null;
  // The person's profile picture, already checked against their plan by the
  // server (see the API's toPublicAccount) — null for a guest, for somebody
  // who never picked one, or for a Pro avatar whose subscription has lapsed.
  // Undefined from a server that predates it, read the same as null.
  avatarUrl?: string | null;
  // On the GoLive desktop app rather than a browser (see
  // server/signaling.ts's peerSummary) — ParticipantRow shows a small app
  // icon for these. Undefined for a peer sent by an older server version
  // that doesn't include it yet, treated the same as `false`.
  app?: boolean;
  // On the GoLive Android app rather than a phone browser (see the server's
  // peerSummary). Its own field beside `app` rather than a value inside it —
  // ParticipantRow shows a phone icon for these and a monitor for those.
  // Undefined from a server that predates it, read the same as `false`.
  mobileApp?: boolean;
  /** Which phone app, when `mobileApp` — null/absent from an older server. */
  mobileAppOS?: "ios" | "android" | null;
  /** Which system the desktop app runs on, when `app` — null/absent from an older server. */
  desktopAppOS?: "windows" | "macos" | "linux" | null;
  /** Conectado pelo Go Live - Lite (cliente nativo em Rust); vem junto com `app`. */
  liteApp?: boolean;
  /** No app desktop reescrito em Rust (golive-voltnix); vem junto com `app`. */
  nativeApp?: boolean;
  // This peer's own presence — in front of them, in a tab they are not
  // looking at, or an installed app left running behind something (see the
  // server's connectionPresence and the "peer-presence" message). Drives the
  // dot in the participant list, and is read from the peer rather than from
  // the account: a guest is in the room like anybody else and has no account
  // to ask about. Undefined from a server that predates it, read as "online" —
  // being listed here does mean being connected.
  presence?: Exclude<PresenceState, "offline">;
  // Which kind of client this peer is on, for the indicator's shape (see the
  // server's connectionDevice). Null/undefined for a desktop browser, which
  // keeps the plain dot.
  presenceDevice?: PresenceDevice | null;
  // "Controle remoto" (see lib/remoteControl.ts). `rc`: this peer takes
  // requests to control their computer. `rcBy`: who is controlling it now,
  // as that peer's own client announced it — shown to the whole room.
  // Undefined from a server that predates them, read as off / nobody.
  rc?: boolean;
  rcBy?: { id: string; userId: string; name: string | null } | null;
};

/**
 * A plan bought for this account by somebody else (see the API's deliverGift).
 *
 * Everything here is for the sentence shown in the bell. What the account may
 * now *do* is never read from this message — it is re-read from the account
 * itself, which is the only thing entitled to say so.
 */
export type PremiumGiftEvent = {
  giftId: string;
  /** Who paid, when the API named them. */
  fromId: string | null;
  planTitle: string;
  days: number;
  /** Set when the gift was measured in hours (then `days` is 0). */
  hours?: number;
};

/**
 * Somebody redeemed a gift link *this* account paid for (see the API's redeem
 * route).
 *
 * The one moment in the life of a gift link the buyer has no other way of
 * learning about: they handed over a code and then heard nothing. The
 * addressed form needs no such message — those days land while the buyer is
 * still looking at the payment confirmation.
 */
export type PremiumGiftRedeemedEvent = {
  giftId: string;
  /** Who took it. Named for the sentence, not for anything to act on. */
  byId: string | null;
  byName: string;
  planTitle: string;
  days: number;
  hours?: number;
};

/**
 * Somebody liked a theme *this* account made (see the API's like route).
 *
 * Only ever an announcement: the count itself lives on the theme, and nothing
 * here is evidence of it. See ThemeLikeNotifier.
 */
/** "Colocar efeito": names from the API's lists (see its cameraEffectGift.ts). */
export type SentCameraEffect = {
  face: string;
  warp: string;
  color: string;
  background: string;
  reactions: string;
  custom: boolean;
  stream?: string;
};
export type ReceivedCameraEffect = {
  fromId: string;
  fromName: string;
  effect: SentCameraEffect;
  giftId: string | null;
  seq: number;
};
export type CameraEffectSendResult = { userId: string; ok: boolean; reason: string | null; seq: number };

/** Somebody said "Tô dentro" on this account's chamado. */
export type ChamadoGoingEvent = {
  chamadoId: string;
  what: string;
  byId: string | null;
  byName: string;
  byAvatarUrl: string | null;
  /** Bumped per arrival, so the same person twice is still two. */
  seq: number;
};

/** Somebody commented on this account's profile. */
export type ProfileCommentEvent = {
  commentId: string;
  byId: string | null;
  byName: string;
  /** The start of the comment; empty when it was only a GIF. */
  text: string;
  gif: boolean;
};

export type ThemeLikedEvent = {
  themeId: string;
  themeName: string;
  byId: string | null;
  byName: string;
  // The liked thing was a camera effect (themeId and themeName are the effect's).
  effect?: boolean;
};

/** The colour of the indicator beside a person's name (see lib/presence.ts and
 *  the API's presence sweep): green, blue, yellow, none. "offline" is a real
 *  value on the wire — it is the answer to a question that was asked, as
 *  opposed to an id nobody has answered yet. */
export type PresenceState = "online" | "away" | "background" | "offline";

/** Its shape: the GoLive app on a PC becomes a monitor, anything on a phone
 *  becomes a phone, and an ordinary desktop browser stays a plain dot (see the
 *  API's connectionDevice). */
export type PresenceDevice = "app" | "mobile";

/** The whole indicator: what colour, and what shape. */
export type PresenceInfo = { state: PresenceState; device?: PresenceDevice };

export type SignalingStatus = "idle" | "connecting" | "open" | "closed" | "superseded" | "banned";

// The room-level switches an owner/admin can turn off from "Gerenciar sala"
// (see server/roomStore.ts's RoomPermissions — this must stay in step with
// it). Turning one off doesn't remove the action from the room; it narrows
// it down to the owner and the admins they promoted.
export type RoomPermissionKey =
  | "mic"
  | "screen"
  | "camera"
  | "videoSource"
  | "chat"
  | "gif"
  | "image"
  | "theme"
  | "tools"
  | "music"
  | "recording"
  | "transcript"
  | "clips";

export type RoomPermissions = Record<RoomPermissionKey, boolean>;

// Everything is allowed until a server says otherwise — the same default the
// server creates a room with, and what this client assumes for a room whose
// settings it hasn't heard yet (an older server that never sends them).
export const DEFAULT_ROOM_PERMISSIONS: RoomPermissions = {
  mic: true,
  screen: true,
  camera: true,
  videoSource: true,
  chat: true,
  gif: true,
  image: true,
  theme: true,
  tools: true,
  music: true,
  recording: true,
  transcript: true,
  clips: true,
};

/**
 * Returns true if a peer is an OBS Browser Source connection (role === "obs").
 * OBS peers must never appear as room participants, headcount, chat mentions, etc.
 */
/**
 * Who is in the room in person right now — the identity (userId) of every
 * connection that is not an iPhone screen broadcast, this client's own
 * included. What isAttachedScreenCompanion checks against: by identity, not
 * by connection, because the person's app reconnects under a new id every
 * time iOS suspends it while they show another app.
 */
export function presentPeople(
  peers: readonly { userId?: string; screenOf?: string | null }[],
  selfUserId: string | null | undefined
): Set<string> {
  const people = new Set<string>();
  for (const p of peers) if (p.userId && !p.screenOf) people.add(p.userId);
  if (selfUserId) people.add(selfUserId);
  return people;
}

/**
 * Whether `p` is an iPhone's screen broadcast whose person is in the room.
 *
 * iOS only lets the screen out through a separate process (the ReplayKit
 * extension), which has to join the room as a connection of its own — see
 * lib/iosScreenBroadcast.ts. To everybody else it should read as that
 * person's screen, not as a second copy of them: so such a connection is left
 * out of the participant list, the head count, the device numbering ("(2)")
 * and the join/leave sounds, while its screen tile stays. If the person's own
 * connection is gone and the broadcast is still running, it is listed again,
 * so a screen is never on show from somebody the room cannot see.
 */
export function isAttachedScreenCompanion(
  p: { screenOf?: string | null; userId?: string } | null | undefined,
  people: ReadonlySet<string>
): boolean {
  return Boolean(p?.screenOf && p.userId && people.has(p.userId));
}

export function isObsPeer(
  p: { role?: string; name?: string; obsTarget?: string } | null | undefined
): boolean {
  if (!p) return false;
  return p.role === "obs";
}

// Someone the owner promoted to help run the room. `id` is a stable
// per-account/per-guest id (the same thing PeerInfo.userId carries), and
// `name` is their display name as of the promotion — used only to name an
// admin who isn't currently in the room; when they are, the live peer list's
// name is the better one.
export type RoomAdmin = {
  id: string;
  name: string;
};

// Where the room's owner/admins pinned it on the world map (see the /worldmap
// page and ManageRoomModal's "Definir local do mundo"). Null for a room
// nobody has placed.
export type RoomLocation = {
  lat: number;
  lng: number;
};

// The room became a group (see convertRoomToGroup): the group, its voice room
// — where the call goes on — and whether this person was made a member. When
// not (a guest session the server could not confirm, a guest already in as
// many groups as one may be), `reason` says why, in the server's words.
export type RoomConversion = {
  groupId: string;
  channelId: string;
  groupName: string;
  joined: boolean;
  reason: string | null;
};

// Both are read defensively rather than cast: a server that predates room
// settings sends neither, and the honest reading of "nothing was said" is
// the wide-open default, not a locked-down room nobody can talk in.
function parseRoomPermissions(raw: unknown): RoomPermissions {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_ROOM_PERMISSIONS };
  for (const key of Object.keys(DEFAULT_ROOM_PERMISSIONS) as RoomPermissionKey[]) {
    if (typeof source[key] === "boolean") out[key] = source[key] as boolean;
  }
  return out;
}

// Mirrors the server's normalizeRoomLocation — anything that isn't a real
// point comes back as "not placed" rather than a marker in the void.
export function parseRoomLocation(raw: unknown): RoomLocation | null {
  if (!raw || typeof raw !== "object") return null;
  const { lat, lng } = raw as { lat?: unknown; lng?: unknown };
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function parseRoomSilenced(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === "string" && id.length > 0);
}

function parseRoomAdmins(raw: unknown): RoomAdmin[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (entry): entry is RoomAdmin =>
        Boolean(entry) && typeof entry === "object" && typeof (entry as RoomAdmin).id === "string"
    )
    .map((entry) => ({ id: entry.id, name: typeof entry.name === "string" ? entry.name : "" }));
}


export type ChatReplyTo = {
  id: string;
  name: string;
  text?: string;
  kind?: "text" | "gif" | "image";
  images?: string[];
};

export type ChatMessage = {
  id: string;
  from: string;
  name: string;
  // Who sent it and from which of their devices — see PeerInfo.userId and
  // PeerInfo.device. Captured per-message at send time (the server's "chat"
  // handler), so history keeps saying which device said what. Absent on
  // anything sent before this existed, which reads as "no suffix".
  userId?: string;
  device?: number;
  // See PeerInfo.isGuest's doc comment — captured per-message at send time
  // (see server/signaling.ts's "chat" handler), same as `name`.
  isGuest?: boolean;
  // See PeerInfo.flags's doc comment.
  flags?: string[];
  // See PeerInfo.bot — captured at send time, same as `flags`.
  bot?: boolean;
  // Posted by a group webhook (see the API's webhookStore.ts), not by anybody
  // in the call: there is no profile behind the name. Absent otherwise.
  webhook?: boolean;
  // Rich cards a webhook sent (see lib/messageEmbeds). Absent when none.
  embeds?: MessageEmbed[];
  // See PeerInfo.nameColor's doc comment.
  nameColor?: string | null;
  // See PeerInfo.avatarUrl — captured per-message at send time, same as
  // `name`, so history keeps showing the picture the sender had then.
  avatarUrl?: string | null;
  // "gif" is a link into KLIPY's catalogue (Giphy's in old messages), "image" a file somebody uploaded
  // (see lib/chatImage.ts — it goes through the API, never straight to the
  // CDN); both carry the picture in `url`. Missing/anything else (including
  // messages persisted before this field existed) renders as plain text.
  kind?: "text" | "gif" | "image";
  text: string;
  url?: string;
  // Pictures attached to this message (see lib/chatImage.ts and the API's
  // POST /rooms/:handle/chat/images). Independent of `text` — a message can
  // be a caption with pictures, pictures alone, or neither. Absent on every
  // message from before this existed, where a lone picture arrives as
  // kind "image" with a single `url` instead.
  images?: string[];
  // Videos, audio and documents (see lib/chatAttachments.ts), uploaded before
  // the message and sent with it through the same route as the pictures.
  attachments?: ChatAttachment[];
  replyTo?: ChatReplyTo | null;
  ts: number;
};

// Echoed back by the server on "registered" (see server/signaling.ts) when
// this connection presented a valid account JWT — null for a guest.
export type RegisteredAccount = {
  username: string;
  flags: string[];
  /** Absent from an older server, read as false. */
  bot?: boolean;
};

/**
 * A private message as it crosses the socket. Mirrors the API's DirectMessage
 * (see its dmStore.ts) — kept structural rather than imported from lib/dmApi
 * so this file stays free of feature modules that import *it*.
 */
export type DirectMessageWire = {
  id: string;
  from: string;
  to: string;
  text: string;
  kind?: "text" | "gif" | "image" | "call";
  /** See lib/dmApi's DmCallInfo — a call's own line in the conversation. */
  call?: {
    callId: string;
    roomHandle: string;
    state: "ringing" | "ongoing" | "ended" | "missed" | "declined" | "cancelled";
    startedAt?: number;
    endedAt?: number;
    durationMs?: number;
  };
  url?: string;
  images?: string[];
  replyTo?: {
    id: string;
    name: string;
    text?: string;
    kind?: "text" | "gif" | "image";
    images?: string[];
  } | null;
  ts: number;
  /** See lib/dmApi's DirectMessage.clientId. */
  clientId?: string;
};

/** How many delivered messages the buffer above keeps. */
const RECENT_DM_LIMIT = 100;

/**
 * The same list without one call, or the same array when it was not in it.
 *
 * Returning the identical array matters: this state is read through
 * useSyncExternalStore, which compares snapshots by identity, and a fresh
 * array on every unrelated "call-ended" would re-render every screen holding
 * one for nothing.
 */
function withoutCall(calls: CallWire[], callId: string): CallWire[] {
  return calls.some((call) => call.id === callId)
    ? calls.filter((call) => call.id !== callId)
    : calls;
}

/** One of the two people on a call, as the ring carries them. */
export type CallUserWire = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  flags: string[];
  bot?: boolean;
};

/**
 * A call that is ringing. Mirrors the API's WireCall (see its callRoutes.ts).
 *
 * Carries *both* people rather than "the other one", so the same object draws
 * the caller's screen and the callee's without either having to know which end
 * it is. `roomHandle` is decided when the call starts, not when it is
 * answered, which is what lets a ring delivered by push already know where it
 * is going.
 */
export type CallWire = {
  id: string;
  roomHandle: string;
  from: CallUserWire;
  to: CallUserWire;
  createdAt: number;
  expiresAt: number;
};

/**
 * A group message this account asked to be told about — its notification
 * level for the group, or a mention (see the API's groupRoutes "group-notify").
 * Only news: whether it makes a sound is GroupNotifier's call.
 */
export type GroupNotifyEvent = {
  groupId: string;
  channelId: string;
  messageId: string;
  title: string;
  body: string;
  /** The text room it was written in — where a click goes. */
  url: string;
  icon: string | null;
};

export type SignalingState = {
  status: SignalingStatus;
  selfId: string | null;
  // Which of the API's machines this socket is on (see lib/nodeSwitch.ts).
  // Null with a single machine, or an API that does not say.
  node: { name: string; address: string | null } | null;
  // This connection's *stable* identity (account id, or the guest id minted
  // at register) — what a room video source is attributed to, and therefore
  // what says whether this viewer is the one allowed to steer it. The
  // connection id above changes on every reconnect and can't answer that.
  selfUserId: string | null;
  // This connection's own device number (see PeerInfo.device). Separate from
  // the peer list because this client is not in its own peer list, and the
  // participant row for "you" needs the same "(2)" everybody else sees.
  selfDevice: number | null;
  // Whether this connection is sending its own screen / camera — the last
  // thing setSharing reported. Separate from the peer list for the same reason
  // as selfDevice: this client is not in it.
  selfScreen: boolean;
  selfCamera: boolean;
  // Set when the server refused a join *pending a decision*: this account is
  // already in the room on another device. Not an error — the join is
  // waiting, not failed, and answering yes does not disconnect anything —
  // which is why it is its own field rather than a joinErrorKind.
  deviceConflict: { devices: number; maxDevices: number } | null;
  name: string | null;
  nameError: string | null;
  account: RegisteredAccount | null;
  room: string | null;
  // Set when the last "join" attempt failed for a reason that isn't a fresh
  // retry away: either the server rejected it outright because someone
  // else — a provably different guest/account, not just another connection
  // of ours — already holds this display name in that specific room (see
  // server/signaling.ts's "join" handler and the "join-error" case below),
  // or performJoin's captcha verification kept getting rejected past
  // MAX_JOIN_RETRIES. Cleared as soon as a room is actually entered or a
  // fresh join attempt starts. Distinct from nameError: that one is about
  // the name itself (format, or reserved by an account) and can block
  // before a room is even chosen; this one only ever happens once a room
  // was targeted.
  peers: PeerInfo[];
  chatMessages: ChatMessage[];
  // Videos added to the room from an external service (YouTube, today) — see
  // lib/videoSource.ts. Server-owned and room-scoped: a fresh "room-state"
  // replaces this wholesale, which is also what empties it on a room switch.
  videoSources: VideoSource[];
  // The room's one music source, or null when it has none (see
  // lib/musicSource.ts). Server-owned and room-scoped like videoSources
  // above: a fresh "room-state" replaces it wholesale, which is also what
  // clears it on a room switch.
  music: MusicSource | null;
  // Site-wide banner, independent of room — null when none is active. Set
  // from the server's "announcement" push (see server/signaling.ts's
  // broadcastToAll), which also fires once right after "welcome" for a
  // fresh connection so a page opened while one's active still sees it
  // (only when the announcement's visibility is "all" — see the server).
  announcement: Announcement | null;
  // Whether the *most recent* "announcement" delivery was a live one (this
  // connection was already open when it was sent/edited) rather than a
  // catch-up delivery to a freshly opened connection — mirrors the
  // server's `live` flag on that message. Read alongside `announcement` by
  // AnnouncementBanner.tsx to decide whether to play the "live-only" sound.
  announcementLive: boolean;
  // Bumped every time an "announcement" message is actually processed
  // (whatever its value, including a clear). A "visibility: online-only"
  // announcement is, *by design*, never pushed to a fresh connection at
  // all (see the server), so `announcement` can legitimately stay `null`
  // here forever even while one is genuinely active — this counter is what
  // lets AnnouncementBanner.tsx's localStorage fallback tell "nothing's
  // arrived yet, so I don't actually know" apart from "a message arrived
  // and it said null," which is the only case that should make it drop its
  // cached persistent announcement.
  announcementSeq: number;
  // Sidebar partner-ad slot (see components/PartnerCard.tsx and
  // server/signaling.ts's broadcastPartnerUpdate) — unlike `announcement`,
  // this is *never* pushed automatically on connect; PartnerCard.tsx always
  // fetches its initial value over plain HTTP (GET /partner, which is where
  // the "show nothing X% of the time" roll happens) and only uses this for
  // *live* updates while already mounted. `partnerSeq` (mirrors
  // announcementSeq) is what lets it tell "no live update has arrived, keep
  // showing what HTTP gave me" apart from "a live update arrived and it
  // said null" — both look identical as a bare `partner: null` otherwise.
  partner: Partner | null;
  partnerSeq: number;
  // Whether ads (Monetag) are switched on (see the API's /ads/config and the
  // admin's ControlPanel). The API still names the field
  // `adsterraEnabled` on the wire. Same fetch-over-HTTP-then-live-update
  // shape as `partner` above, and the same reason for the counter: null here
  // means "nothing has told us yet, keep whatever HTTP said" rather than
  // "off", which matters because turning ads off has to look different from
  // not having asked yet.
  adsEnabled: boolean | null;
  adsConfigSeq: number;
  // Bumped whenever anything about this account's friends or blocks changes,
  // from any device (see the API's socialRoutes notifyPair). A counter, not
  // the graph itself: the change is always "something moved, re-read it", and
  // shipping a patch instead would mean two copies of the graph that can
  // disagree — which for "are we friends?" is the one thing that must not
  // happen. See lib/useSocialGraph.ts.
  socialSeq: number;
  // The last plan somebody bought for this account, and a counter beside it —
  // same shape and same reason as `lastDm`/`dmSeq`: the payload is what to
  // say, the counter is what tells a new present apart from the one already
  // on screen. Sent by the API the moment the money lands (see its
  // deliverGift), which is the only chance this tab has to hear about a
  // change to its own account that it did not make. See GiftNotifier.
  lastGift: PremiumGiftEvent | null;
  giftSeq: number;
  /** The last gift of this account's that somebody redeemed. */
  lastGiftRedeemed: PremiumGiftRedeemedEvent | null;
  /** The last like somebody put on one of this account's themes. */
  lastThemeLike: ThemeLikedEvent | null;
  /** The last comment somebody left on this account's profile. See ProfileCommentNotifier. */
  lastProfileComment: ProfileCommentEvent | null;
  /** The last "Tô dentro" on this account's chamado. See ChamadoNotifier. */
  lastChamadoGoing: ChamadoGoingEvent | null;
  // The effect somebody put on this person's camera, for this visit to the room.
  receivedCameraEffect: ReceivedCameraEffect | null;
  cameraEffectSendResult: CameraEffectSendResult | null;
  /**
   * Whether this connection is the one of this account that makes the noise:
   * the sounds, the notifications, the ring (see the API's electAlertTarget —
   * an open app first, then the tab used last). Everything else still arrives
   * everywhere; only the announcing is gated on this.
   *
   * True until the server says otherwise — which is also what a server from
   * before this leaves it at, so an old API keeps the old behaviour.
   */
  alertTarget: boolean;
  /** The last group message this account asked to be told about. See GroupNotifier. */
  lastGroupNotify: GroupNotifyEvent | null;
  groupNotifySeq: number;
  // Presence of the accounts this tab asked about, by account id (see
  // watchPresence). Only ever holds ids somebody subscribed to — this is a
  // cache of answers, not a directory of the site.
  presence: Record<string, PresenceInfo>;
  presenceSeq: number;
  // The last direct message this connection was handed, and a counter beside
  // it. Same shape and same reason as `partner`/`partnerSeq`: the message is
  // the payload, the counter is what tells "a new one arrived" apart from
  // "this is still the one from before" — two identical messages sent twice
  // are indistinguishable otherwise.
  //
  // Deliberately one message and not a list: the conversation itself lives in
  // the database and is read over HTTP. This is the nudge, not the store.
  lastDm: {
    message: DirectMessageWire;
    /** Who sent it, so a notification can name them without another request. */
    fromUser: { id: string; username: string; displayName: string; flags: string[] } | null;
  } | null;
  dmSeq: number;
  // The last few messages this connection was handed, newest last. A short
  // ring rather than just `lastDm`, because a component that renders the
  // thread has to be able to *derive* what to show: with one slot, two
  // messages arriving between two renders means the first is gone before
  // anything could read it. Capped because this is a delivery buffer, not the
  // conversation — that lives in the database and is read over HTTP.
  recentDms: DirectMessageWire[];
  // Bumped when this account marks a conversation read somewhere else, so a
  // badge cleared on one device stops nagging on the others.
  dmReadSeq: number;
  // Every call ringing *at* this account, oldest first.
  //
  // A list, and it used to be a single slot that each new ring overwrote. Two
  // people calling at once is rare and entirely possible, and overwriting lost
  // the first one outright: it went on ringing server-side with nothing on
  // screen for it, and its caller was eventually told "ninguém atendeu" by
  // somebody who was sitting right there.
  //
  // Only the first is shown (see CallHost) — two "atender" buttons under a
  // ringtone is a choice nobody makes correctly — but the rest are kept, and
  // the next one takes the screen as soon as the one in front of it is dealt
  // with.
  //
  // Oldest first, deliberately. Newest-first would mean the face and the
  // buttons changing under a hand already reaching for "atender", which is the
  // same accident as answering the wrong person. The one on screen only ever
  // changes when it is resolved.
  incomingCalls: CallWire[];
  // The call this account is placing, or null. Present on *every* device of
  // the caller, not only the one that pressed the button — hanging up from
  // the phone in your pocket has to work.
  outgoingCall: CallWire | null;
  // A call was answered: the room to walk into. An event, not a state — see
  // the counter beside it, and note that both sides receive this, which is
  // what makes "both of us end up in the same room" a single message rather
  // than a negotiation.
  callAccepted: { callId: string; roomHandle: string } | null;
  callAcceptedSeq: number;
  // A call stopped ringing without being answered, and why. Also an event:
  // "declined" and "timeout" say different things to the person who called,
  // and the same reason arriving twice has to be distinguishable from the
  // first one still sitting there.
  callEnded: {
    callId: string;
    reason: string;
    note?: string;
    /** Who refused or gave up. Absent for a call that simply rang out. */
    by?: CallUserWire;
    /** Who placed the call, always — a missed call is named after them. */
    caller?: CallUserWire;
    /** Who was being rung. Compare against your own id to know which end you were. */
    calleeId?: string;
  } | null;
  callEndedSeq: number;
  // "Apoiar projeto" hover list (see SupportersTooltip.tsx) — same
  // fetch-over-HTTP-then-live-update shape as partner above, minus the
  // "null means nothing to show" ambiguity: an empty array already means
  // that on its own, so this doesn't need a null variant, just the same
  // supportersSeq trick to tell "no live update yet" apart from "a live
  // update arrived" (relevant the day someone clears the list down to
  // empty via a live edit rather than just never having set it).
  supporters: Supporter[];
  supportersSeq: number;
  // The "acontecendo agora" corner card (see EventPromoWidget.tsx). Pushed on
  // connect when there is one and again on every admin edit; reset on
  // "welcome" because the server sends nothing at all when the list is empty,
  // so a promo deleted while this socket was down must not linger.
  eventPromos: EventPromo[];
  // Bumped by the admin panel's "lançar atualização" broadcast (see
  // server/signaling.ts's POST /admin/desktop-update). A counter rather than
  // a flag because the message carries nothing and has no lasting state —
  // the *event* is the whole payload, and a boolean would have no honest
  // value to go back to after it fired. Only UpdateAppButton reads it, and
  // only inside the desktop shell; everywhere else it just counts.
  desktopUpdateSeq: number;
  // Set when the server rejected our last chat message for containing a
  // banned word (see server/signaling.ts's "chat-blocked") — cleared as
  // soon as another send is attempted, so it's a one-shot warning rather
  // than a persistent banner.
  chatBlockedMessage: string | null;
  // Why this connection was banned, when the server said (see its "banned"
  // message). Null both when there's no ban and when there is one it can't
  // explain: an IP ban is rejected at the WebSocket upgrade itself, before
  // there's a connection to send anything over, so `status === "banned"` with
  // a null reason here is the norm, not an anomaly.
  bannedReason: string | null;
  joinError: string | null;
  // Which kind of refusal `joinError` describes, because the two need
  // different screens and different controls, and used to be
  // indistinguishable — every failure got the same "choose another name"
  // form, which is only ever the right answer for one of them.
  //   "name"    — the name is taken in this room; a rename is the way in.
  //   "full"    — the room hit its member limit; retrying later or going
  //               elsewhere is all there is, a rename does nothing.
  //   "banned"  — thrown out of this room; nothing to retry, support is the
  //               only recourse.
  //   "captcha" — the security check (its own screen above).
  //   "generic" — everything else (a code-less private handle, a rate limit,
  //               or an unrecognised reason from a newer/older server):
  //               retry, home and support, but no misleading rename box.
  joinErrorKind: "name" | "full" | "banned" | "captcha" | "device-limit" | "obs-unauthorized" | "streamer-mode-disabled" | "rate-limited" | "app-only" | "generic" | null;
  // There used to be a `captchaChallenge` pair here, driving a modal this
  // client opened when the server said the invisible check had refused the
  // join but a challenge was available. Turnstile owns that step now: it
  // decides in the browser whether this person is shown anything, and does it
  // before the join is ever sent (see lib/turnstile.ts). So a "captcha-required"
  // that still arrives is a plain failure again, and joinError/joinErrorKind
  // are enough to say so.
  // Who runs this room and what it currently allows — pushed on join
  // (inside "room-state") and again on every change ("room-settings"), so
  // these are never stale for anyone who was already here. `roomOwnerId` and
  // each `roomAdmins` entry's id are stable user ids, comparable against
  // PeerInfo.userId / `selfUserId` above — never against a connection id.
  roomOwnerId: string | null;
  roomAdmins: RoomAdmin[];
  // Who this room threw out for good (see the server's "room-ban"). Only ever
  // sent to the room's owner and admins — a list of names of people a room
  // banned is not something the room at large needs — so it is empty for
  // everyone else, and empty until it is asked for (see requestRoomBans).
  roomBans: RoomBan[];
  // How many ordinary members this room accepts at once, or null for no limit
  // (see the server's join gate). Public, unlike roomBans — a room being full
  // is not a secret, and it is what lets the UI say so.
  roomMemberLimit: number | null;
  // A protected room: desktop app only, kept out of screenshots and
  // recorders there (see lib/captureProtection.ts and the server's
  // "room-capture-protection").
  roomCaptureProtected: boolean;
  // Whether that room draws each viewer's name over itself (the manager's choice).
  roomCaptureWatermark: boolean;
  // Who a manager turned the mic off for (see the server's "room-silence"),
  // by stable user id. Public, like a muted mic: everybody's client shows it
  // in red and stops playing them, and ours keeps our mic off while we're in it.
  roomSilenced: string[];
  // Set when this room removed *us*: `banned` tells "you may not come back"
  // apart from "you were kicked out of this one". Null the rest of the time,
  // and cleared on the next join, so it only ever describes what just
  // happened.
  roomRemoval: { banned: boolean } | null;
  roomPermissions: RoomPermissions;
  // In a group's voice room, what *we* may do — the room's switches are only
  // what the group's @everyone gets, and our roles may add to them (see the
  // server's personalRoomPermissions). Null in every other room, where the
  // switches are the same for everybody.
  myRoomPermissions: RoomPermissions | null;
  // Whether the join that produced the room state we're holding is the one
  // that *created* the room, as opposed to walking into one already running
  // (see the server's "room-state"). False for everyone but its creator, and
  // false again for a room restored from its persisted record — that owner
  // has already been offered everything a new room gets offered. Read once,
  // on arrival, by WatchRoom's "you just created a public room" popup.
  roomCreated: boolean;
  // Where this room sits on the public room map — null until an owner/admin
  // places it. Kept here rather than fetched, so the "Definir local do
  // mundo" view opens on the pin that's already there.
  roomLocation: RoomLocation | null;
  // The room's blurb and category (see lib/roomCategories) — "" and null when
  // unset. Set by the owner/admins from the room header, and shown wherever a
  // room is listed.
  roomDescription: string;
  roomCategory: string | null;
  // The theme everybody in this room sees, by id (see lib/roomThemes.ts), or
  // null for whatever each person is wearing themselves.
  //
  // Undefined is a third state and a meaningful one: it means the room has
  // not said yet. Without it a join would paint this account's own theme for
  // a moment and then replace it with the room's, which is a visible flash of
  // the wrong colours on every entry.
  roomTheme: string | null | undefined;
  // The last action this room refused us (see the server's
  // "room-permission-denied"). Carried alongside a counter because the
  // *event* is what matters — being refused the mic twice in a row is two
  // things to react to, and a bare object would look unchanged the second
  // time. WatchRoom watches the counter to actually stop whatever was
  // started locally before the server had its say.
  permissionDenied: { permission: RoomPermissionKey; message: string } | null;
  permissionDeniedSeq: number;
  // The room's owner turned it into a group (see the server's
  // "room-converted"): where its voice room is, and whether we were made a
  // member — WatchRoom walks there, or says why it could not take us along.
  roomConverted: RoomConversion | null;
  // Somebody with "moveMembers" moved us to another of the group's voice
  // rooms (see the server's "group-move-member"). The call is switched here;
  // this is for the page, which follows along when it was showing the room we
  // were taken out of. Counter for the same reason permissionDeniedSeq has one.
  groupMoved: { groupId: string; fromChannelId: string | null; channelId: string; channelName: string } | null;
  groupMovedSeq: number;
  // The two-hour broadcast cap for people without an account, reported by the
  // server (see its guestBroadcastStore.ts). `ended` says which of the two
  // moments this is: true when a broadcast that was running was stopped,
  // false when one was turned away before it started. Counter for the same
  // reason permissionDeniedSeq has one — it is an event, and being refused
  // twice is two things to react to. WatchRoom watches it to tear the local
  // capture down and explain what happened.
  guestBroadcastLimit: { limitSeconds: number; ended: boolean } | null;
  guestBroadcastLimitSeq: number;
  // Our own broadcast, paused until an ad is watched or Pro is bought (see
  // lib/broadcastAdGate.ts and the API's ad gate). Null whenever it is not
  // paused, which is almost always. Carries the two hour figures rather than
  // letting the popup write them down, because they are moved from the admin
  // panel while people are live.
  //
  // Not a counter beside it, unlike the refusals above: this is a *state*,
  // not an event — it stays true for as long as the broadcast stands still,
  // and the thing that ends it is the server saying so.
  broadcastAdGate: { totalSeconds: number; firstHours: number; intervalHours: number } | null;
  // The ad gate's dials as the admin currently has them, whether or not we
  // are paused — pushed with the ads config (see "ads-config"). Null until
  // the server has said, which is the state every reader treats as "do not
  // claim a number".
  broadcastGateHours: { firstHours: number; intervalHours: number } | null;
  // Ids (PeerInfo.id) of peers currently shown as "typing..." in the chat
  // (see ChatPanel.tsx) — purely a live relay (server/signaling.ts's
  // "peer-typing"), nothing persisted or replayed on join. Each entry is
  // also backed by a client-side expiry timer (see handleMessage's
  // "peer-typing" case) as a safety net for a lost/never-sent explicit
  // "false" — e.g. the typer's tab closing outright.
  typingPeerIds: string[];
};

type Listener = () => void;
type SignalListener = (from: string, data: Record<string, unknown>) => void;
export type RecordingNotice = { from: string; name: string | null; channel: string; on: boolean };
type RecordingNoticeListener = (notice: RecordingNotice) => void;

// The room's shared live transcript — see lib/liveTranscriptShare.
export type LiveTranscriptMessage =
  | { kind: "status"; from: string; candidates: string[]; on: boolean; live: boolean }
  | {
      kind: "line";
      from: string;
      speaker: string;
      source: string;
      lineId: string;
      text: string;
      lang: string | null;
      ageMs: number;
      durMs: number;
    };
type LiveTranscriptListener = (message: LiveTranscriptMessage) => void;

/**
 * A group nudge from the server (see the API's groupRoutes.ts), or the
 * synthetic "group-resync" this client fires after reconnecting. Left loose on
 * purpose — lib/useGroups.ts is the one place that reads these and narrows
 * each by its `type`.
 */
export type GroupSocketEvent = { type: string; groupId?: string } & Record<string, unknown>;
/** "dm-typing", "dm-seen", "dm-reactions", "dm-edited", "dm-call", "dm-deleted", "dm-settings" and a copy of every "dm" — see onDmEvent. */
export type DmSocketEvent = { type: string } & Record<string, unknown>;

const NAME_STORAGE_KEY = "sharescreen:name";
// Deliberately sessionStorage, not localStorage: this id is echoed to every
// peer in whatever room it's used in (see peerSummary/room-state on the
// server), so it must stay scoped to *this tab* rather than being shared
// browser-wide — otherwise a second tab opened for a different room would
// immediately steal it back and forth with the first (see
// SUPERSEDED_CLOSE_CODE below), even though the two tabs have nothing to do
// with each other. A reload of this same tab still reclaims it, since
// sessionStorage survives that; a brand new tab simply starts fresh.
const CLIENT_ID_STORAGE_KEY = "sharescreen:clientId";
// Mirrors server/signaling.ts's SUPERSEDED_CLOSE_CODE.
const SUPERSEDED_CLOSE_CODE = 4000;
// Mirrors server/signaling.ts's BANNED_CLOSE_CODE.
const BANNED_CLOSE_CODE = 4003;

// An admin moved this connection to another machine: the reason of a 1012
// close, with the address when one was chosen. Mirrors the API's nodeMove.ts.
const NODE_MOVE_REASON = /^node-move:(.+)$/;

const initialState: SignalingState = {
  status: "idle",
  selfId: null,
  node: null,
  selfUserId: null,
  selfDevice: null,
  selfScreen: false,
  selfCamera: false,
  deviceConflict: null,
  name: null,
  nameError: null,
  account: null,
  room: null,
  bannedReason: null,
  joinError: null,
  joinErrorKind: null,
  peers: [],
  chatMessages: [],
  videoSources: [],
  announcement: null,
  announcementLive: false,
  announcementSeq: 0,
  partner: null,
  partnerSeq: 0,
  adsEnabled: null,
  adsConfigSeq: 0,
  broadcastAdGate: null,
  broadcastGateHours: null,
  socialSeq: 0,
  lastGift: null,
  giftSeq: 0,
  lastGiftRedeemed: null,
  lastThemeLike: null,
  lastProfileComment: null,
  lastChamadoGoing: null,
  receivedCameraEffect: null,
  cameraEffectSendResult: null,
  alertTarget: true,
  lastGroupNotify: null,
  groupNotifySeq: 0,
  presence: {},
  presenceSeq: 0,
  lastDm: null,
  dmSeq: 0,
  recentDms: [],
  dmReadSeq: 0,
  incomingCalls: [],
  outgoingCall: null,
  callAccepted: null,
  callAcceptedSeq: 0,
  callEnded: null,
  callEndedSeq: 0,
  supporters: [],
  supportersSeq: 0,
  eventPromos: [],
  desktopUpdateSeq: 0,
  chatBlockedMessage: null,
  music: null,
  roomCreated: false,
  roomOwnerId: null,
  roomAdmins: [],
  roomBans: [],
  roomMemberLimit: null,
  roomCaptureProtected: false,
  roomCaptureWatermark: true,
  roomSilenced: [],
  roomRemoval: null,
  roomPermissions: { ...DEFAULT_ROOM_PERMISSIONS },
  myRoomPermissions: null,
  roomLocation: null,
  roomDescription: "",
  roomCategory: null,
  roomTheme: undefined,
  permissionDenied: null,
  permissionDeniedSeq: 0,
  roomConverted: null,
  groupMoved: null,
  groupMovedSeq: 0,
  guestBroadcastLimit: null,
  guestBroadcastLimitSeq: 0,
  typingPeerIds: [],
};

// Safety-net expiry for a peer's "typing" state — see typingPeerIds' doc
// comment. Comfortably longer than ChatPanel's own idle-driven "stop typing"
// send, so a healthy connection never hits this at all; it only matters when
// the explicit "false" is lost.
const TYPING_EXPIRE_MS = 6000;

// Where the "this address already passed" window is remembered across page
// loads — see SignalingClient.captchaVerifiedAt for why it has to survive one.
// Mirrors the server's own CAPTCHA_REVERIFY_INTERVAL_MS window; a value older
// than that is simply ignored rather than cleaned up.
const CAPTCHA_VERIFIED_STORAGE_KEY = "sharescreen:captchaVerifiedAt";

function readStoredCaptchaVerifiedAt(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CAPTCHA_VERIFIED_STORAGE_KEY);
    if (!raw) return null;
    const at = Number(raw);
    // A timestamp from the future is a clock that moved, not a pass — and
    // trusting one would skip the check for as long as the skew lasts.
    if (!Number.isFinite(at) || at > Date.now()) return null;
    return Date.now() - at < CAPTCHA_REVERIFY_INTERVAL_MS ? at : null;
  } catch {
    return null;
  }
}

function writeStoredCaptchaVerifiedAt(at: number | null): void {
  if (typeof window === "undefined") return;
  try {
    if (at === null) window.localStorage.removeItem(CAPTCHA_VERIFIED_STORAGE_KEY);
    else window.localStorage.setItem(CAPTCHA_VERIFIED_STORAGE_KEY, String(at));
  } catch {
    // ignored - localStorage may be unavailable (private mode, quota, etc.)
  }
}

// How many times performJoin auto-retries after a "captcha-required"
// rejection (fetching a fresh token each time) before giving up and
// surfacing joinError instead — covers a token expiring in flight or one bad
// verification call without retrying forever if Turnstile is genuinely
// broken (blocked by an extension, network issue, misconfigured site key).
const MAX_JOIN_RETRIES = 3;

// See the "ice-servers-changed" handler.
const ICE_REFRESH_JITTER_MS = 10_000;

// The message shown for each reason the server gives in "captcha-required"
// (the API's CaptchaResult.reason). "wrong-action" reads as expired on purpose,
// matching the server: to the person it is the same thing, and the retry
// fixes both.
const CAPTCHA_REASON_KEYS: Record<string, string> = {
  missing: "signalingClient.captchaMissing",
  expired: "signalingClient.captchaExpired",
  "wrong-action": "signalingClient.captchaExpired",
  rejected: "signalingClient.captchaRejected",
};

// How long to wait for the server to answer a "register" before treating the
// connection as dead and starting over.
//
// Every other recovery path in this client hangs off the socket closing, which
// leaves one hole: a socket that opens fine, carries the register, and is then
// never answered. Nothing closes, so nothing retries, and the client sits at
// status "open" with no name forever — which the home page renders as
// "Reconectando..." with no reconnect actually pending. Anything can put it
// there: a server restarting between the upgrade and the message, a proxy that
// half-closes without a close frame, a slow account lookup on the far side.
// Generous enough that a genuinely slow answer is never cut off, short enough
// to resolve before the page starts telling the user something is wrong.
const REGISTER_ACK_TIMEOUT_MS = 10_000;
// How long a socket may take to open before another API machine is tried.
const SOCKET_CONNECT_TIMEOUT_MS = 12_000;
// Mirrors server/signaling.ts's CAPTCHA_REVERIFY_INTERVAL_MS — purely an
// optimization to skip a pointless getCaptchaToken() call once the server
// would reject a stale connection-level verification anyway; the server is
// the actual source of truth (a mismatch here just costs one extra
// "captcha-required" round trip, already handled by performJoin's retry).
const CAPTCHA_REVERIFY_INTERVAL_MS = 30 * 60_000;

// fast-join-check's stats. Loaded on first use rather than imported: features.ts
// reaches AuthContext, which imports this file, and a static import would close
// that loop.
function trackFastJoinEvent(name: string, value?: number) {
  void import("./features")
    .then(({ trackFeatureEvent }) => trackFeatureEvent(name, { feature: FAST_JOIN_CHECK_FEATURE, value }))
    .catch(() => {});
}

function trackSwapEvent(name: string, value?: number) {
  void import("./features")
    .then(({ trackFeatureEvent }) => trackFeatureEvent(name, { feature: EARLY_SWAP_FEATURE, value }))
    .catch(() => {});
}

/**
 * How long a peer we already knew may stay in the list after a reconnect
 * without the server having mentioned them again.
 *
 * When the signaling server restarts, every socket in every room drops at
 * once and each client reconnects on its own jittered backoff. So the first
 * room-state a client gets back is not a picture of the room — it is a
 * picture of whoever happened to reconnect first, which is frequently nobody.
 * Taking it literally is what made a restart look like everyone left and then
 * filed back in one at a time, chiming as they went, while their screen share
 * carried on playing throughout: the media never dropped, because WebRTC is
 * peer-to-peer and does not care that the signaling server went away.
 *
 * Deliberately the same 5s as useRoomMedia's PEER_PRUNE_GRACE_MS, which is
 * the identical judgement one layer down — it already refuses to tear down a
 * peer connection missing from a fresh room-state for exactly this long. The
 * two have to agree: a shorter window here drops people from the list whose
 * video is still on screen, a longer one keeps names for peers whose
 * connection has already been torn down.
 */
export const PEER_RESETTLE_MS = 5000;

// Cap on retained chat history per room, to keep memory bounded in a
// long-running room instead of growing the array forever.
const MAX_CHAT_MESSAGES = 200;

export function getStoredName(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(NAME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function setStoredName(name: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (name) window.localStorage.setItem(NAME_STORAGE_KEY, name);
    else window.localStorage.removeItem(NAME_STORAGE_KEY);
  } catch {
    // ignored - localStorage may be unavailable (private mode, quota, etc.)
  }
}

// A stable per-tab connection id, persisted across reloads and reconnects
// of *this tab* (including after the signaling server itself restarts for a
// deploy) so a returning client can reclaim its previous identity instead
// of showing up as a stranger — which would otherwise orphan everyone
// else's still-open WebRTC connections to it. The server adopts whatever id
// we send it once registered, so this also self-heals if it's ever out of
// sync. sessionStorage (not localStorage) deliberately keeps this scoped to
// one tab — see CLIENT_ID_STORAGE_KEY above.
function getClientId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(CLIENT_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

// Rooms this tab has already answered the other-device question for.
//
// Without this the question comes back on every reconnect, which is not a
// rare event: a phone changing networks, a laptop waking, a deploy dropping
// every socket at once. Each of those re-registers and re-joins, the other
// device is still sitting there, and the server — which has no memory of a
// decision, only of who is present — asks again. Being asked to confirm
// something you confirmed thirty seconds ago reads as the app having lost
// track, and after a deploy it would ask everybody at once.
//
// sessionStorage, so it is scoped to exactly one tab and survives exactly one
// thing: a reload of that tab. A genuinely new tab is a genuinely new device
// and gets asked, which is the whole point of the question.
const DEVICE_CONFIRMED_STORAGE_KEY = "sharescreen:deviceConfirmedRooms";

function readConfirmedDeviceRooms(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.sessionStorage.getItem(DEVICE_CONFIRMED_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return new Set(Array.isArray(parsed) ? parsed.filter((r): r is string => typeof r === "string") : []);
  } catch {
    return new Set();
  }
}

function writeConfirmedDeviceRooms(rooms: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(DEVICE_CONFIRMED_STORAGE_KEY, JSON.stringify([...rooms]));
  } catch {
    // ignored - sessionStorage may be unavailable (private mode, quota, etc.)
  }
}

function setClientId(id: string) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(CLIENT_ID_STORAGE_KEY, id);
  } catch {
    // ignored - sessionStorage may be unavailable (private mode, quota, etc.)
  }
}


// When this tab was last the one in front — its window focused, or brought up
// from behind others. Sent to the server as "how long ago" (see msSinceFocus)
// with every register, and moved on every focus (see reportFocus): together
// they are how the server knows which of an account's tabs somebody is using,
// which is the one a notification is announced on (the API's
// electAlertTarget). Module-level because it is a fact about the page, and
// reads the document once, here, to know whether the page opened in front.
let lastFocusAt =
  typeof document !== "undefined" && typeof document.hasFocus === "function" && document.hasFocus()
    ? Date.now()
    : 0;
// What a tab that has never been in front reports: longer than any real idle
// time, so it ranks below every tab that has.
const NEVER_FOCUSED_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
// Focus reports closer together than this are folded into one (see
// reportFocus) — alt-tabbing is a burst, and the server only needs its end.
const FOCUS_REPORT_MIN_MS = 2000;

function msSinceFocus(): number {
  return lastFocusAt ? Math.max(0, Date.now() - lastFocusAt) : NEVER_FOCUSED_IDLE_MS;
}

class SignalingClient {
  private ws: WebSocket | null = null;
  // A second connection, to another machine, while `ws` takes too long to
  // open. The first of the two to open stays as `ws` and the other is closed
  // without a word said on it, so the server only ever meets one of them.
  private rival: WebSocket | null = null;
  // One per connection made: an API that is slow as a whole must not get twice
  // the connections on every retry.
  private rivalTried = false;
  // Waiting to hear where there is room (see roomToCome).
  private choosing: Promise<void> | null = null;
  // How far this browser's clock is behind the server's, in ms (see
  // serverNow). Zero until the first sample lands, which is the honest
  // starting point: no measurement yet means no correction.
  private clockOffsetMs = 0;
  // The round trip of the sample the offset came from. Kept so a later,
  // noisier sample doesn't overwrite a better one — the shortest round trip
  // is the one where the server's timestamp is least ambiguous, which is the
  // same reason NTP picks its samples that way.
  private clockSampleRttMs = Number.POSITIVE_INFINITY;
  private clockSyncTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<Listener>();
  private notifyScheduled = false;
  private signalListeners = new Set<SignalListener>();
  private recordingNoticeListeners = new Set<RecordingNoticeListener>();
  private liveTranscriptListeners = new Set<LiveTranscriptListener>();
  private roomJoinedListeners = new Set<Listener>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  // What the last connection closed with, told to the server by the next
  // "register" (see sharescreen_ws_client_close_codes_total in its metrics.ts).
  private lastCloseCode: number | null = null;
  // Kept so a rejoin can re-state it (see reassertOwnState).
  private micOn = false;
  // The last join the server turned down. The refusal screen sits on
  // state.joinError, and register() clears that, so an answer to the register
  // has to either try this room again or put the refusal back. A changed name
  // does neither here: it re-runs the join in WatchRoom. An unchanged one (an
  // account's name is the server's to decide, whatever was typed) changes
  // nothing the page watches, and without this it was left on the skeleton for
  // good, with no room, no error and no join on the way.
  private refusedJoin: { room: string; kind: SignalingState["joinErrorKind"] } | null = null;
  private clearedRefusal: { room: string; kind: SignalingState["joinErrorKind"] } | null = null;
  private desiredName: string | null = null;
  // The account JWT to (re)send with every "register" — null for a guest.
  // Kept alongside desiredName so a reconnect re-authenticates the same way
  // the original register() call did.
  private desiredToken: string | null = null;
  private desiredRoom: string | null = null;
  private isObsSourceJoin = false;
  private obsSourceToken: string | null = null;
  private obsTarget: string | null = null;
  private pendingRoomToGroupRequests = new Map<
    string,
    {
      resolve: (groupId: string) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  // The iPhone app's screen broadcast asking the server to vouch for it — see
  // requestScreenCompanion and lib/iosScreenBroadcast.ts.
  // Set while the ad gate on screen belongs to the iPhone's screen broadcast
  // rather than to this connection — see showRelayedBroadcastAdGate.
  private adGateRelay: ((msg: Record<string, unknown>) => void) | null = null;
  private pendingScreenCompanionRequests = new Map<
    string,
    {
      resolve: (token: string) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private pendingObsTokenRequests = new Map<
    string,
    {
      resolve: (token: string) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  // Last reported state of each video channel — see setSharing, which merges
  // into this rather than overwriting, so one channel's update never claims
  // anything about the other.
  private sharingSources: {
    screen: boolean;
    camera: boolean;
    files: Omit<SharedFile, "updatedAt">[];
    cameraEffects: boolean;
    phoneCamera: boolean;
    screens: number;
    cameras: number;
  } = {
    screen: false,
    camera: false,
    files: [],
    cameraEffects: false,
    phoneCamera: false,
    screens: 0,
    cameras: 0,
  };
  // Consecutive "captcha-required" rejections for the current join
  // attempt — see MAX_JOIN_RETRIES and performJoin.
  private joinRetryCount = 0;
  // When this browser last passed a challenge: later joins within
  // CAPTCHA_REVERIFY_INTERVAL_MS skip fetching a token entirely, because
  // the server would wave them through anyway (see its
  // captchaVerifiedIps).
  //
  // Deliberately *not* reset when a new WebSocket opens, which it used to
  // be. That reset assumed the server forgot on every reconnect — true back
  // when its only memory was per-socket, and the reason a phone changing
  // networks or a laptop waking up meant another challenge. Both sides now
  // remember for the same window, so a reconnect costs nothing. If the two
  // ever disagree, the server says so with "captcha-required" and
  // performJoin retries with a real token, which is the same safety net
  // that has always backed this optimization.
  //
  // Persisted, and that is not a micro-optimization: the server's own memory
  // of this address (captchaVerifiedIps) outlives the page, so an in-memory
  // value meant every reload — opening a room link, which is *the* way people
  // arrive here — minted a token the server was about to ignore anyway. With
  // reCAPTCHA that was an unnoticed 200ms. With Turnstile it is a widget doing
  // real browser work, and it was the difference between joining instantly and
  // waiting seconds for permission nobody was going to ask for.
  private captchaVerifiedAt: number | null = readStoredCaptchaVerifiedAt();
  // See readConfirmedDeviceRooms — which rooms this tab has already said
  // "yes, let me in anyway" for.
  private confirmedDeviceRooms: Set<string> = readConfirmedDeviceRooms();
  // Passes into group voice rooms somebody moved us to, by handle (see
  // "group-moved"). Sent with every join of that room, so a reconnect in the
  // middle of the call still gets back in; dropped when we leave it.
  private movePasses = new Map<string, string>();
  private streamerMode: boolean = false;
  // Peers carried over a reconnect that the server has not re-announced yet
  // (see PEER_RESETTLE_MS). Emptied as each one is confirmed by a
  // "peer-joined"; whatever is left when the timer fires genuinely went away
  // while we were disconnected.
  private provisionalPeerIds = new Set<string>();
  private resettleTimer: ReturnType<typeof setTimeout> | null = null;
  // Whether the join now in flight actually carried a token. Read only by the
  // "captcha-required" handler: a refusal for "missing" means something very
  // different depending on this. Having sent nothing on purpose (the window
  // above said we were still verified, and the server disagreed) is fixed
  // completely by retrying *with* a token. Having sent nothing because none
  // could be minted is not fixed by anything, and retrying just spends the
  // budget on a foregone conclusion.
  private lastJoinSentToken = false;
  // When the join now pending was asked for — the start of fast-join-check's
  // join_ms, which ends at the room-state. Null once reported.
  private joinStartedAt: number | null = null;
  // Per-peer safety-net expiry timers backing typingPeerIds — see that
  // field's doc comment and TYPING_EXPIRE_MS.
  private typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  // Set by connect() below — lets a connection stay open (and reconnect
  // after a drop, see scheduleReconnect) purely to receive site-wide pushes
  // like the announcement banner, for a visitor who hasn't registered a name
  // yet and so has no desiredName of their own.
  private wantsConnection = false;
  // HOTFIX socket-limit (see components/SocketIdleNotice.tsx): while true no
  // socket is opened and nothing reconnects. Remove with that component.
  private parked = false;
  // Where the next socket has to be opened, when an admin said (see
  // NODE_MOVE_REASON). For one attempt: if it fails, any machine will do.
  private nextHost: string | null = null;
  // Changing the socket before the host cuts it (see lib/earlySwap.ts).
  // "off" also when this person is in neither side of the experiment.
  private earlySwap: "off" | "measure" | "on" = "off";
  private swapTimer: ReturnType<typeof setInterval> | null = null;
  // When the socket in use is due to be changed.
  private swapAt = Number.POSITIVE_INFINITY;
  // The one being prepared, while `ws` is still the one in use.
  private nextSocket: {
    ws: WebSocket;
    // What the API said before "registered", for when this one takes over.
    inbox: Record<string, unknown>[];
    // Set once the old one was asked to confirm it delivered everything.
    draining: { t0: number; timer: ReturnType<typeof setTimeout> } | null;
    // The "register" went out: from here on the API may close the old one.
    asked: boolean;
    oldClosed: { code: number; reason: string } | null;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  // Messages waiting for the change to finish; null when there is none.
  private held: { since: number; messages: unknown[]; timer: ReturnType<typeof setTimeout> | null } | null = null;
  private swapGivenUpAt = 0;
  // The one just replaced, until it closes: what the API sent on it before the
  // change may still be on the way.
  private leavingSocket: WebSocket | null = null;
  private droppedAt: number | null = null;
  // Backs REGISTER_ACK_TIMEOUT_MS.
  private registerAckTimer: ReturnType<typeof setTimeout> | null = null;
  // The socket a "registered" was last received on. Compared by identity, not
  // by `state.name`: that survives reconnects, so it cannot answer "has *this*
  // connection been registered", which is the only question the ack timeout is
  // asking. It is also what keeps a rename — a register sent on an already
  // registered socket — from being able to trip the timeout.
  private registeredSocket: WebSocket | null = null;
  // Whether the app is currently behind something — see reportAppState, which
  // is the only writer. Starts false rather than reading the document: this
  // is constructed during module evaluation, where a `document.hidden` of
  // true means "the tab was opened in the background and is about to be
  // looked at", not "the person is elsewhere".
  private isBackground = false;
  // See reportFocus.
  private lastFocusReportAt = 0;
  private focusReportTimer: ReturnType<typeof setTimeout> | null = null;
  // See onGroupEvent.
  private groupEventListeners = new Set<(event: GroupSocketEvent) => void>();
  // See onDmEvent.
  private dmEventListeners = new Set<(event: DmSocketEvent) => void>();

  state: SignalingState = initialState;

  constructor() {
    // Asked as early as there is code to ask with, so that the answer is in by
    // the time the first socket is opened.
    void roomToCome(getSignalingWsUrl());
    // The server holds a dropped connection's place in the room for a few
    // seconds in case it comes back (see the API's departureHold.ts), so a page
    // that is really going says so, and the room hears about it right away.
    // Not for a page going into the back/forward cache: it may well come back.
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", (event) => {
        if (!event.persisted && this.state.room) this.rawSend({ type: "leave" });
      });
      // The iPhone app being closed (ios/App/App/GoLiveViewController.swift
      // raises this from applicationWillTerminate). A page whose process is
      // killed never gets a pagehide, so without this the room kept the
      // person — and whatever they were sharing, frozen — for the server's
      // whole departure hold.
      window.addEventListener("golive-app-terminating", () => {
        if (this.state.room) this.rawSend({ type: "leave" });
      });
    }
    // A stored account token takes over identity entirely — page.tsx
    // resolves it to the account's display name (via accountApi.fetchMe)
    // and calls register(name, token) itself, so auto-registering from the
    // plain guest name here would just get immediately overwritten (or
    // rejected as a name reserved by that very account).
    if (getAccountToken()) return;
    const storedName = getStoredName();
    if (storedName) this.register(storedName);
  }

  subscribe = (cb: Listener) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  getSnapshot = () => this.state;

  // Every message off the socket, before the switch below handles it — how
  // a feature with a store of its own (see lib/roomTools.ts) hears its
  // messages without this class growing a field and a case for each.
  private messageListeners = new Set<(msg: Record<string, unknown>) => void>();

  onMessage(cb: (msg: Record<string, unknown>) => void) {
    this.messageListeners.add(cb);
    return () => {
      this.messageListeners.delete(cb);
    };
  }

  /** Sends a message as is — for those same stores. Dropped while disconnected. */
  sendMessage(msg: Record<string, unknown>) {
    this.rawSend(msg);
  }

  /** "Fulano está gravando a sua transmissão" — see lib/recordingNotice. */
  onRecordingNotice(cb: RecordingNoticeListener) {
    this.recordingNoticeListeners.add(cb);
    return () => this.recordingNoticeListeners.delete(cb);
  }

  sendRecordingNotice(to: string, channel: string, on: boolean) {
    this.rawSend({ type: "recording-notice", to, channel, on });
  }

  /** The room's shared live transcript — see lib/liveTranscriptShare. */
  onLiveTranscript(cb: LiveTranscriptListener) {
    this.liveTranscriptListeners.add(cb);
    return () => this.liveTranscriptListeners.delete(cb);
  }

  sendLiveTranscriptStatus(candidates: string[], on: boolean, live: boolean) {
    this.rawSend({ type: "live-transcript", kind: "status", candidates, on, live });
  }

  sendLiveTranscriptLine(line: {
    speaker: string;
    source: string;
    lineId: string;
    text: string;
    lang: string | null;
    ageMs: number;
    durMs: number;
  }) {
    this.rawSend({ type: "live-transcript", kind: "line", ...line });
  }

  onSignal(cb: SignalListener) {
    this.signalListeners.add(cb);
    return () => this.signalListeners.delete(cb);
  }

  // Fires every time room-state is received, including after a reconnect
  // rejoins the same room — lets media channels re-announce sharing/mic
  // state, which the server resets to false for the new socket.
  onRoomJoined(cb: Listener) {
    this.roomJoinedListeners.add(cb);
    return () => this.roomJoinedListeners.delete(cb);
  }

  // Groups' live nudges (see lib/useGroups.ts) — delivered to listeners rather
  // than written into `state`, on purpose: a busy group's text rooms produce a
  // message every few seconds, and putting each one in the snapshot would
  // re-render every useSignaling subscriber — a whole room included — for
  // something only the group screens care about. Also fires a synthetic
  // "group-resync" on every fresh registration, so a screen that missed
  // nudges while the socket was down knows to re-read.
  onGroupEvent(cb: (event: GroupSocketEvent) => void) {
    this.groupEventListeners.add(cb);
    return () => {
      this.groupEventListeners.delete(cb);
    };
  }

  // The transient side of private messages — typing, "visto", reactions, the
  // read-receipts switch — handed to lib/dmLive rather than written into
  // `state`, for the groups' reason: a "digitando" arrives every few seconds
  // per writer, and nothing but the conversation screens cares. Every "dm" is
  // copied here too (after `state` has it), so a message landing can clear
  // its writer's "digitando" at once.
  onDmEvent(cb: (event: DmSocketEvent) => void) {
    this.dmEventListeners.add(cb);
    return () => {
      this.dmEventListeners.delete(cb);
    };
  }

  private emitDmEvent(event: DmSocketEvent) {
    this.dmEventListeners.forEach((l) => {
      try {
        l(event);
      } catch (err) {
        console.error("[signaling] dm listener failed:", err);
      }
    });
  }

  private emitGroupEvent(event: GroupSocketEvent) {
    this.groupEventListeners.forEach((l) => {
      try {
        l(event);
      } catch (err) {
        console.error("[signaling] group listener failed:", err);
      }
    });
  }

  private setState(patch: Partial<SignalingState>) {
    this.state = { ...this.state, ...patch };
    this.scheduleNotify();
  }

  /**
   * Tells the React subscribers once per frame rather than once per message.
   *
   * useSyncExternalStore schedules a sync-lane render per notification, so a
   * room filling up after a reconnect — or a busy group's voice throttle
   * firing alongside chat — used to mean one full render of every subscriber
   * (WatchRoom included) per arriving message. Coalescing costs nothing in
   * freshness: `state` is already updated above and getSnapshot returns it
   * immediately, so a render triggered by anything else in the same frame
   * still reads the newest value and nothing can tear.
   *
   * Deliberately not applied to the listener sets that drive WebRTC —
   * onSignal and onRoomJoined are separate and still fire synchronously,
   * because an offer arriving a frame late is a connection setting up slower.
   */
  private scheduleNotify() {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    const fire = () => {
      this.notifyScheduled = false;
      this.listeners.forEach((l) => l());
    };
    // Only coalesced while the page is actually being painted. A hidden tab
    // gets no rAF, and a timer is the wrong fallback: browsers throttle
    // timers in background tabs to roughly one a second, and after a few
    // minutes far less — which would have delayed an incoming call ring or a
    // DM landing in a tab someone left in the background, the one moment
    // those have to be immediate. Telling listeners straight away when
    // hidden is exactly what this did before, so nothing regresses; there is
    // no frame to batch for anyway. What a hidden window costs in CPU is
    // dealt with by not doing the expensive work (decoding video, metering
    // audio), not by delaying renders.
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      requestAnimationFrame(fire);
    } else {
      fire();
    }
  }

  private clearTyping(id: string) {
    const timer = this.typingTimers.get(id);
    if (timer) clearTimeout(timer);
    this.typingTimers.delete(id);
    if (this.state.typingPeerIds.includes(id)) {
      this.setState({ typingPeerIds: this.state.typingPeerIds.filter((pid) => pid !== id) });
    }
  }

  // Room switches and leaves both start from a clean slate — a peer from the
  // room being left has no bearing on whether someone's typing in the new
  // one (or in no room at all).
  private clearAllTyping() {
    this.typingTimers.forEach((timer) => clearTimeout(timer));
    this.typingTimers.clear();
    if (this.state.typingPeerIds.length > 0) this.setState({ typingPeerIds: [] });
  }

  private ensureSocket() {
    if (typeof window === "undefined") return;
    if (this.parked) return; // HOTFIX socket-limit
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (this.choosing) return;
    this.setState({ status: "connecting" });
    const room = this.nextHost || this.reconnectAttempts > 0 ? null : roomToCome(getSignalingWsUrl());
    if (!room) return this.openSocket();
    this.choosing = room;
    void room.then(() => {
      if (this.choosing !== room) return;
      this.choosing = null;
      this.openSocket();
    });
  }

  private openSocket() {
    // `lang` so the server's refusals ("Invalid room.") arrive in the site's
    // language — see lib/apiLocale.ts.
    const configured = getSignalingWsUrl();
    const chosen = this.nextHost && socketUrlAt(configured, this.nextHost);
    this.nextHost = null;
    const ws = this.dial(chosen || pickSocketUrl(configured, this.reconnectAttempts));
    this.ws = ws;
    if (this.rivalTried) return;
    setTimeout(() => {
      if (this.ws !== ws || ws.readyState !== WebSocket.CONNECTING || this.rival) return;
      const other = pickRivalUrl(configured);
      if (!other) return;
      this.rivalTried = true;
      this.rival = this.dial(other);
    }, patienceMs());
  }

  // Lets go of the connection there is, and of any on the way.
  private dropSocket() {
    this.forgetNextSocket();
    const sockets = [this.ws, this.rival];
    this.ws = null;
    this.rival = null;
    this.choosing = null;
    for (const ws of sockets) ws?.close();
  }

  private dial(url: string): WebSocket {
    const ws = new WebSocket(withLocaleParam(url));
    // A machine that is restarting may leave the attempt hanging instead of
    // refusing it, and the others are up: give up on it and try the next.
    const connectTimer = setTimeout(() => {
      if (ws.readyState === WebSocket.CONNECTING) ws.close();
    }, SOCKET_CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      clearTimeout(connectTimer);
      // Not in use yet: its "welcome" is what moves it along.
      if (this.nextSocket?.ws === ws) return;
      const loser = ws === this.rival ? this.ws : ws === this.ws ? this.rival : null;
      if (ws === this.rival) this.ws = ws;
      if (this.ws === ws) this.rival = null;
      loser?.close();
      // A socket this client has already replaced must not report anything
      // about the current one. Without the guard a stale close in particular
      // could wipe `desiredName` (see the banned branch below) and silently
      // disable reconnection for a connection that is perfectly healthy.
      if (this.ws !== ws) return;
      this.reconnectAttempts = 0;
      this.rivalTried = false;
      this.setState({ status: "open" });
      this.swapAt = Date.now() + drawSwapAge();
      this.startClockSync();
      // The presence subscription belongs to the connection, so a reconnect
      // starts with none — without this, a page that stayed open through a
      // network blip would keep showing the dots it had when the socket died,
      // frozen, with nothing ever correcting them.
      if (this.watchedPresenceIds.length > 0) {
        this.rawSend({ type: "presence-watch", ids: this.watchedPresenceIds });
      }
      if (this.desiredName) this.sendRegister(this.desiredName);
    };

    ws.onmessage = (event) => {
      const preparing = this.nextSocket?.ws === ws;
      const leaving = this.leavingSocket === ws;
      if (this.ws !== ws && !preparing && !leaving) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data as string);
      } catch {
        return;
      }
      if (leaving && !lateFromOldSocket(msg.type)) return;
      const draining = this.nextSocket?.draining;
      if (preparing) this.onNextSocketMessage(msg);
      else if (draining && msg.type === "time-sync" && msg.t0 === draining.t0) this.askNextSocket();
      else this.handleMessage(msg);
    };

    ws.onclose = (event) => {
      clearTimeout(connectTimer);
      if (ws === this.rival) this.rival = null;
      if (ws === this.leavingSocket) this.leavingSocket = null;
      if (this.nextSocket?.ws === ws) return this.giveUpSwap();
      if (this.ws !== ws) return;
      if (this.nextSocket?.asked) {
        // Expected: the API closes this one as the other takes its place, and
        // the two pieces of news may arrive in either order.
        this.nextSocket.oldClosed = { code: event.code, reason: event.reason };
        return;
      }
      this.forgetNextSocket();
      if (this.rival) {
        // The other one may still open.
        this.ws = this.rival;
        this.rival = null;
        return;
      }
      this.socketClosed(event.code, event.reason);
    };

    ws.onerror = () => {
      ws.close();
    };
    return ws;
  }

  // The socket in use is gone.
  private socketClosed(code: number, reason: string) {
    this.clearRegisterAck();
    this.lastCloseCode = code;
    if (this.state.room && this.earlySwap !== "off") {
      this.droppedAt ??= Date.now();
      trackSwapEvent(EARLY_SWAP_EVENTS.dropped);
    }
    // Deliberately keep the last-known room/peers instead of blanking
    // them: the underlying WebRTC connections to those peers are
    // untouched by a brief signaling hiccup, so wiping the list here
    // made participants (and their sharing/mic dots) flicker away and
    // reappear even though their audio/video never actually stopped.
    // Once we reconnect, a fresh room-state reconciles anything that's
    // genuinely stale (see the pruning in useRoomMedia's onRoomJoined).
    // Code 4000 (see server/signaling.ts's detachSession) means another
    // connection — a second tab, or a reload that briefly overlapped the
    // old connection — just reclaimed this exact clientId. Reconnecting
    // would only reclaim it right back, kicking that one instead: without
    // this check the two sockets alternate forever, each resetting its
    // own backoff every time it briefly wins, never settling. Surface it
    // as a distinct status instead of "closed" so the UI can tell the
    // user what happened rather than looking like it's stuck reconnecting.
    if (code === SUPERSEDED_CLOSE_CODE && Date.now() - this.swapGivenUpAt > SWAP_LATE_MS) {
      this.setState({ status: "superseded" });
      return;
    }
    // Mirrors the superseded case above: reconnecting would just get
    // rejected again immediately (the ban is checked on every "/ws"
    // upgrade), so stop retrying and surface it instead of looking stuck.
    if (code === BANNED_CLOSE_CODE) {
      this.desiredName = null;
      this.setState({ status: "banned" });
      return;
    }
    this.nextHost = NODE_MOVE_REASON.exec(reason)?.[1] ?? null;
    this.setState({ status: "closed" });
    this.scheduleReconnect();
  }

  /** Which side of the early-reconnect experiment this person is on (see lib/earlySwap.ts). */
  setEarlySwap(mode: "off" | "measure" | "on") {
    this.earlySwap = mode;
    if (mode === "on") {
      this.swapTimer ??= setInterval(() => {
        if (Date.now() >= this.swapAt) void this.startSwap();
      }, SWAP_CHECK_MS);
    } else if (this.swapTimer) {
      clearInterval(this.swapTimer);
      this.swapTimer = null;
    }
  }

  // Only in a room, settled in it, and with nothing under way that belongs to
  // this very socket. Anything else waits for the next check, and at worst
  // for the cut, which is what always happened.
  private canSwap(): boolean {
    return (
      this.earlySwap === "on" &&
      this.ws?.readyState === WebSocket.OPEN &&
      this.registeredSocket === this.ws &&
      !this.held &&
      !this.rival &&
      !this.parked &&
      this.desiredName !== null &&
      this.desiredRoom !== null &&
      this.state.room === this.desiredRoom &&
      !this.state.deviceConflict &&
      !this.state.broadcastAdGate &&
      !this.isObsSourceJoin &&
      !isObsClient() &&
      this.pendingRoomToGroupRequests.size === 0 &&
      this.pendingScreenCompanionRequests.size === 0 &&
      this.pendingObsTokenRequests.size === 0 &&
      // A guest who would have to pass the captcha again is out of the room
      // until then; an account is let through by the answer to its register.
      (this.state.account !== null || this.captchaSettled())
    );
  }

  private async startSwap() {
    if (this.nextSocket || !this.canSwap()) return;
    this.swapAt = Date.now() + SWAP_RETRY_MS;
    const configured = getSignalingWsUrl();
    const from = this.ws;
    // Said again because a phone camera's socket draws from the same list.
    connectedTo(this.state.node?.address ?? null);
    await roomToCome(configured);
    if (this.nextSocket || this.ws !== from || !this.canSwap()) return;
    const ws = this.dial(pickSocketUrl(configured));
    this.nextSocket = {
      ws,
      inbox: [],
      draining: null,
      asked: false,
      oldClosed: null,
      timer: setTimeout(() => this.giveUpSwap(), SWAP_TIMEOUT_MS),
    };
  }

  private onNextSocketMessage(msg: Record<string, unknown>) {
    const next = this.nextSocket;
    if (!next) return;
    if (msg.type === "registered") return this.finishSwap(msg);
    if (msg.type === "register-error" || msg.type === "banned") return this.giveUpSwap();
    next.inbox.push(msg);
    if (msg.type !== "welcome" || next.draining || next.asked) return;
    // The room may have been left, or changed, while this one was opening.
    if (!this.canSwap()) return this.giveUpSwap();
    // The two sockets take different ways, so what was just said on the old
    // one could arrive after the change and be lost. It answers this only
    // once it has read everything before it.
    const t0 = Date.now();
    this.held = { since: t0, messages: [], timer: null };
    next.draining = { t0, timer: setTimeout(() => this.askNextSocket(), SWAP_DRAIN_MS) };
    this.rawSend({ type: "time-sync", t0 });
  }

  // From here on the new socket is taking this person over.
  private askNextSocket() {
    const next = this.nextSocket;
    if (!next?.draining || next.asked) return;
    clearTimeout(next.draining.timer);
    next.draining = null;
    // Left the room while waiting: nothing to hurry for any more.
    if (!this.desiredName || !this.desiredRoom || this.desiredRoom !== this.state.room) return this.giveUpSwap();
    next.asked = true;
    next.ws.send(JSON.stringify(this.registerMessage(this.desiredName)));
  }

  // The API answered: this person is on the new socket now, and the old one
  // is out of the room and about to be closed from there.
  private finishSwap(registered: Record<string, unknown>) {
    const next = this.nextSocket;
    if (!next) return;
    clearTimeout(next.timer);
    this.nextSocket = null;
    const old = this.ws;
    this.ws = next.ws;
    this.swapAt = Date.now() + drawSwapAge();
    this.reconnectAttempts = 0;
    // In case nobody closes it.
    this.leavingSocket = old;
    setTimeout(() => old?.close(), 3_000);
    if (this.held) this.held.timer = setTimeout(() => this.releaseHeld(), SWAP_REJOIN_TIMEOUT_MS);
    for (const msg of next.inbox) {
      // The id a new socket is given is only its own until it registers.
      this.handleMessage(msg.type === "welcome" ? { ...msg, id: this.state.selfId } : msg);
    }
    this.startClockSync();
    if (this.watchedPresenceIds.length > 0) {
      this.rawSend({ type: "presence-watch", ids: this.watchedPresenceIds });
    }
    // Joins the room again, whose "room-state" releases what was held.
    this.handleMessage(registered);
    if (!this.desiredRoom) this.releaseHeld();
  }

  // Goes on with the old socket, or comes back the ordinary way if it is gone.
  private giveUpSwap() {
    const next = this.nextSocket;
    if (!next) return;
    this.nextSocket = null;
    clearTimeout(next.timer);
    if (next.draining) clearTimeout(next.draining.timer);
    next.ws.close();
    connectedTo(this.state.node?.address ?? null);
    if (next.asked) this.swapGivenUpAt = Date.now();
    trackSwapEvent(EARLY_SWAP_EVENTS.failed);
    this.releaseHeld();
    if (next.oldClosed) this.socketClosed(next.oldClosed.code, next.oldClosed.reason);
    // Asked to go to another room meanwhile, which was left to the new socket.
    else if (this.desiredRoom && this.desiredRoom !== this.state.room && this.state.name) {
      void this.performJoin(this.desiredRoom);
    }
  }

  // The connection is being let go of altogether.
  private forgetNextSocket() {
    const next = this.nextSocket;
    this.nextSocket = null;
    this.leavingSocket = null;
    if (next) {
      clearTimeout(next.timer);
      if (next.draining) clearTimeout(next.draining.timer);
      next.ws.close();
    }
    if (this.held?.timer) clearTimeout(this.held.timer);
    this.held = null;
  }

  private releaseHeld() {
    const held = this.held;
    if (!held) return;
    this.held = null;
    if (held.timer) clearTimeout(held.timer);
    for (const msg of held.messages) this.rawSend(msg);
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this.parked || (!this.desiredName && !this.wantsConnection)) return;
    // Jittered, and the jitter matters more than the backoff does.
    //
    // The reconnect that actually needs handling is not one client losing its
    // wifi — it is a server restart, which drops every socket in the same
    // millisecond. A purely exponential delay leaves that entire population
    // retrying in lockstep, at +1s, then +2s, then +4s: one narrow spike per
    // step rather than a stream. The API is clustered, and a spike lands
    // wherever the round-robin happens to be pointing at that instant, which
    // during a restart is whichever workers finished booting first. Because
    // these sockets are long-lived, that placement is not corrected later —
    // round-robin only ever places *new* connections — so one synchronised
    // spike is worth hours of a cluster carrying twice the load on half its
    // workers.
    //
    // Half the window rather than the whole of it (i.e. [d/2, d) instead of
    // [0, d)): full jitter would let the first attempt fire almost
    // immediately, which for the ordinary case — the one client whose
    // connection blipped — means retrying before the network has come back.
    const ceiling = Math.min(1000 * 2 ** this.reconnectAttempts, 10000);
    const delay = ceiling / 2 + Math.random() * (ceiling / 2);
    this.reconnectAttempts += 1;
    socketDropped(getSignalingWsUrl());
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.ensureSocket();
    }, delay);
  }

  private handleMessage(msg: Record<string, unknown>) {
    for (const listener of this.messageListeners) {
      try {
        listener(msg);
      } catch (err) {
        console.error("[signaling] message listener failed:", err);
      }
    }
    switch (msg.type) {
      case "welcome": {
        const node = (msg.node as SignalingState["node"] | undefined) ?? null;
        connectedTo(node?.address ?? null);
        this.setState({ selfId: msg.id as string, node, eventPromos: [] });
        // The server says which topwarn is live (null = none). If the one we
        // hold — in state, kept across a reconnect, or cached in localStorage
        // as persistent — is not it, the admin removed/replaced it while we
        // were away: process it as an "announcement: null" message, which also
        // clears the cache (see AnnouncementBanner.tsx). Skipped when the
        // field is absent (an API that predates it).
        if ("activeAnnouncementId" in msg) {
          const activeId = typeof msg.activeAnnouncementId === "string" ? msg.activeAnnouncementId : null;
          const held = this.state.announcement ?? getStoredPersistentAnnouncement();
          if (held && held.id !== activeId) {
            this.setState({
              announcement: null,
              announcementLive: false,
              announcementSeq: this.state.announcementSeq + 1,
            });
          }
        }
        break;
      }
      case "registered": {
        this.clearRegisterAck();
        // Whether this socket had already been registered before this
        // message — i.e. whether this is a *reply to a re-register* rather
        // than the answer to a fresh one. Read before the assignment below,
        // which is what makes it true from here on.
        //
        // Two things provoke a re-register on an established socket, and
        // neither is a new arrival: the guest-token echo a few lines down,
        // and a rename (which a cosmetics purchase also performs — see
        // lib/cosmetics.ts). The same discriminator already draws this line
        // for the register timeout below; see registeredSocket's use there.
        const isReRegister = this.registeredSocket === this.ws;
        this.registeredSocket = this.ws;
        const account = (msg.account as RegisteredAccount | null) ?? null;
        const guestToken = typeof msg.guestToken === "string" ? msg.guestToken : null;
        // A guest identity token is only ever sent when the server minted a
        // new one for us (see server/signaling.ts) — persist it and start
        // presenting it on every future register() so this guest can prove
        // it's still the same one (that's what lets a reload or a second
        // tab reclaim its spot without some other request being able to
        // impersonate it — see isSameOwner server-side).
        let justMintedGuestToken = false;
        if (!account && guestToken) {
          setStoredGuestToken(guestToken);
          this.desiredToken = guestToken;
          justMintedGuestToken = true;
        }
        const previousName = this.state.name;
        this.setState({
          name: msg.name as string,
          nameError: null,
          selfId: msg.id as string,
          account,
        });
        // A pass held for another identity (a login or a logout since) would
        // only be refused; then keep whatever this register handed out.
        syncCaptchaPassOwner(this.captchaPassOwner());
        this.takeCaptchaPass(msg);
        // A fresh connection may have missed any number of group nudges while
        // it was down — see onGroupEvent.
        if (!isReRegister) this.emitGroupEvent({ type: "group-resync" });
        // A guest's name is remembered locally so it can be restored on
        // the next visit; an account's isn't, since accountApi's own
        // stored token is what drives auto-login next time (see the
        // constructor above) and re-persisting it here would just leave a
        // stale guest name behind after a logout.
        if (!account) setStoredName(msg.name as string);
        setClientId(msg.id as string);
        trackEvent("name_registered");
        // A freshly minted guest token only protects this connection once
        // the server has actually seen it presented back (see isSameOwner
        // and "registered"/"join" server-side) — until then someone who
        // observes this connection's id/name from a room's peer list could
        // still claim it the old (unprotected) way. Immediately presenting
        // it back on this same connection, rather than waiting for the next
        // natural reconnect, closes that window down to one round trip
        // instead of leaving it open for as long as this tab stays open.
        if (justMintedGuestToken) {
          this.rawSend({
            type: "register",
            name: msg.name,
            clientId: getClientId(),
            token: guestToken,
            fingerprint: getBrowserFingerprint(),
            device: currentAnnouncementDevice(),
            installId: getInstallId(),
            version: BUILD_VERSION,
          });
        }
        // A fresh registration (initial connect, or reconnect) counts as a
        // new join attempt — reset the retry budget rather than carrying
        // over count from whatever happened before the connection dropped.
        //
        // A *re*-registration is not one, and treating it as one is how the
        // captcha came up twice on the way into a room. The echo above sends
        // a second "register" on this same socket, the server answers it with
        // a second "registered", and this used to fire a second join for a
        // room the first join was already fetching a token for. Each join
        // mints its own single-use Turnstile token (see performJoin), so on
        // the occasions Cloudflare wanted to challenge, it challenged twice —
        // once before the room loaded and once after, since join #1 landed in
        // between. A rename does the same thing for the same reason, which is
        // its own small bug: the rename is already announced to the room from
        // the register handler server-side, so the join it provoked was pure
        // duplicate work carrying a pure duplicate captcha.
        if (this.desiredRoom && !isReRegister) {
          this.joinRetryCount = 0;
          this.joinStartedAt ??= Date.now();
          void this.performJoin(this.desiredRoom);
        }
        // See refusedJoin. A second refusal brings the screen back, which is
        // the honest answer if whatever stood in the way is still there.
        {
          const cleared = this.clearedRefusal;
          this.clearedRefusal = null;
          if (cleared && !this.desiredRoom && !this.state.room && previousName === msg.name) {
            this.desiredRoom = cleared.room;
            this.joinRetryCount = 0;
            void this.performJoin(cleared.room);
          }
        }
        break;
      }
      // Banned on something only knowable once registered — the account or
      // the browser fingerprint. The socket close that follows is what puts
      // this client into the "banned" status; this message only carries the
      // reason to show there.
      case "banned":
        this.clearRegisterAck();
        this.setState({ bannedReason: typeof msg.reason === "string" ? msg.reason : null });
        break;
      case "register-error":
        this.clearRegisterAck();
        // The rename asked for from the refusal screen was refused too. The
        // join did not get any further, so that screen is where this belongs.
        if (this.clearedRefusal && !this.state.room) {
          this.setState({ joinError: msg.message as string, joinErrorKind: this.clearedRefusal.kind });
        }
        this.clearedRefusal = null;
        // A refusal the server itself calls temporary — it is starting up and
        // could not read the account behind this token yet (see its register
        // handler). Everything below would throw the session away over it:
        // the name is cleared from storage and the token is dropped, so a
        // server that was merely not ready turns into a logout the person has
        // to notice and undo. Keeping both is what lets the ordinary reconnect
        // register properly a moment later.
        if (msg.retryable) {
          this.setState({ nameError: msg.message as string });
          trackEvent("name_register_retryable");
          break;
        }
        this.setState({ nameError: msg.message as string });
        // If we already had a confirmed name, this was a rename attempt —
        // fall back to it instead of abandoning an otherwise-working
        // session (which would also stop future reconnects from
        // re-registering at all, since desiredName would be null).
        if (this.state.name) {
          this.desiredName = this.state.name;
        } else {
          this.desiredName = null;
          this.desiredToken = null;
          setStoredName(null);
        }
        trackEvent("name_register_error");
        break;
      // The name we hold is already taken by a provably different
      // guest/account in the room we just tried to join (see
      // server/signaling.ts's "join" handler) — surfaced separately from
      // register-error since, unlike that one, our name registration itself
      // was fine; only entering *this* room failed.
      case "join-error": {
        // Kept before it is cleared: the other-device branch below is a
        // question, not a refusal, and answering it has to resume the join
        // for *this* room rather than for whatever desiredRoom became.
        const refusedRoom = this.desiredRoom;
        this.desiredRoom = null;
        // The server tags each refusal with a `reason` (see its join handler);
        // the booleans are the older signal an out-of-date server still sends,
        // read as a fallback so this keeps working across a deploy. Anything
        // unrecognised is "generic" — a real failure with honest controls,
        // never the rename box, which was the whole bug.
        const reason = typeof msg.reason === "string" ? msg.reason : "";
        // Already in this room on another device, and the server is asking
        // rather than refusing. Handled before everything below because it is
        // not a failure: desiredRoom is deliberately put *back*, so answering
        // yes resumes the join that is still pending rather than starting a
        // new one, exactly as the captcha challenge used to.
        if (reason === "other-device") {
          this.desiredRoom = refusedRoom;
          this.setState({
            deviceConflict: {
              devices: typeof msg.devices === "number" ? msg.devices : 1,
              maxDevices: typeof msg.maxDevices === "number" ? msg.maxDevices : 3,
            },
            joinError: null,
            joinErrorKind: null,
          });
          break;
        }
        const kind: SignalingState["joinErrorKind"] =
          reason === "name-taken"
            ? "name"
            : reason === "full" || msg.full === true
              ? "full"
              : reason === "banned" || msg.banned === true
                ? "banned"
                : reason === "device-limit"
                  ? "device-limit"
                  : reason === "obs-unauthorized"
                    ? "obs-unauthorized"
                    : reason === "streamer-mode-disabled"
                      ? "streamer-mode-disabled"
                      : reason === "rate-limited"
                        ? "rate-limited"
                        : reason === "app-only"
                          ? "app-only"
                          : "generic";
        // Not cleared when there is no room: a join and its retry can be refused
        // back to back, and desiredRoom is already gone by the second answer.
        if (refusedRoom) this.refusedJoin = { room: refusedRoom, kind };
        // A protected room refuses on the way in, and also throws out whoever
        // is already inside from somewhere it can't protect the moment it is
        // switched on — in which case this arrives while we are in the room.
        if (kind === "app-only") this.setState({ room: null, peers: [] });
        this.setState({
          joinError: (msg.message as string) ?? translate("signalingClient.couldNotJoinThisRoom"),
          joinErrorKind: kind,
          // A refusal ends any pending question about it.
          deviceConflict: null,
        });
        trackEvent("join_error");
        break;
      }
      case "room-state": {
        // The server sends the room's full retained chat history (kept for
        // the room's lifetime — see server/signaling.ts) on every join,
        // including a room switch, so a newcomer sees what was said before
        // they arrived.
        const history = Array.isArray(msg.messages) ? (msg.messages as ChatMessage[]) : [];
        this.joinRetryCount = 0;
        // With a pass, the server says how long this lasts (see
        // takeCaptchaPass); without one, the old self-kept window.
        if (!this.takeCaptchaPass(msg)) this.markCaptchaVerified();
        if (this.joinStartedAt !== null) {
          const joinMs = Date.now() - this.joinStartedAt;
          // Past two minutes it is not a join being slow but a start left
          // over from one that failed (a join-error does not clear it), and
          // one such number would swamp the average it is meant to move.
          if (!this.isObsSourceJoin && !isObsClient() && joinMs < 120_000) {
            trackFastJoinEvent("join_ms", Math.max(1, joinMs));
          }
          this.joinStartedAt = null;
        }
        this.clearAllTyping();
        this.setState({
          room: msg.room as string,
          selfId: msg.selfId as string,
          selfUserId: (msg.selfUserId as string | undefined) ?? null,
          selfDevice: typeof msg.selfDevice === "number" ? msg.selfDevice : null,
          // We are in; whatever was being asked about getting in is settled.
          deviceConflict: null,
          joinError: null,
          joinErrorKind: null,
          peers: this.peersForRoomState(msg.room as string, msg.peers as PeerInfo[]),
          chatMessages:
            history.length > MAX_CHAT_MESSAGES ? history.slice(-MAX_CHAT_MESSAGES) : history,
          videoSources: Array.isArray(msg.videoSources) ? (msg.videoSources as VideoSource[]) : [],
          // Null both for a room with no music and for a server that predates
          // the feature — the bar simply doesn't render in either case.
          music: (msg.music as MusicSource | null | undefined) ?? null,
          roomCreated: msg.created === true,
          roomOwnerId: typeof msg.ownerId === "string" ? msg.ownerId : null,
          roomAdmins: parseRoomAdmins(msg.admins),
          roomMemberLimit: typeof msg.memberLimit === "number" ? msg.memberLimit : null,
          roomCaptureProtected: msg.captureProtected === true,
          roomCaptureWatermark: msg.captureWatermark !== false,
          roomSilenced: parseRoomSilenced(msg.silenced),
          // A fresh join is a fresh answer to "was I thrown out", and the
          // answer is no — we are in.
          roomRemoval: null,
          roomPermissions: parseRoomPermissions(msg.permissions),
          myRoomPermissions:
            msg.myPermissions && typeof msg.myPermissions === "object" ? parseRoomPermissions(msg.myPermissions) : null,
          roomLocation: parseRoomLocation(msg.location),
          roomDescription: typeof msg.description === "string" ? msg.description : "",
          roomCategory: typeof msg.category === "string" ? msg.category : null,
          roomTheme: typeof msg.theme === "string" && msg.theme ? msg.theme : null,
          // A refusal from the room we just left says nothing about this one.
          permissionDenied: null,
          receivedCameraEffect: null,
          roomConverted: null,
        });
        trackEvent("room_joined");
        this.refusedJoin = null;
        this.clearedRefusal = null;
        if (this.droppedAt !== null) {
          trackSwapEvent(EARLY_SWAP_EVENTS.back, Math.max(1, Date.now() - this.droppedAt));
          this.droppedAt = null;
        }
        if (this.held) {
          trackSwapEvent(EARLY_SWAP_EVENTS.done, Math.max(1, Date.now() - this.held.since));
          // Before what follows, which says how things are now.
          this.releaseHeld();
        }
        if (msg.reclaimed === true) this.reassertOwnState();
        this.roomJoinedListeners.forEach((l) => l());
        break;
      }
      // The server's server/captcha.ts rejected (or never received) a
      // valid token for our last "join" — see performJoin, which mints a
      // fresh one per attempt since each is single-use.
      //
      // Rarer than it used to be, and for a good reason: this used to also
      // cover "your reCAPTCHA score was below the threshold", which no amount
      // of retrying could change. Turnstile has no score — it shows a
      // challenge to whoever it is unsure about, in the browser, before the
      // join is sent — so what is left here is a token that expired, was
      // already spent, or never got minted at all. The retry cap stays for
      // the last of those.
      case "captcha-required": {
        if (!this.desiredRoom) break;
        if (this.isObsSourceJoin || isObsClient()) {
          this.desiredRoom = null;
          this.setState({
            joinError: (msg.message as string) ?? translate("signalingClient.broadcastAccessBlockedByVerification"),
            joinErrorKind: "captcha",
          });
          break;
        }
        // The server just contradicted whatever this client believed about
        // being verified, so drop that belief before retrying — otherwise
        // performJoin's freshness check short-circuits, sends a null token
        // again, and the retry loop burns MAX_JOIN_RETRIES arguing with the
        // one side that actually decides. Matters now that this survives
        // reconnects (see the field's comment): the two sides can genuinely
        // disagree, and this is how the client is told which one is right.
        const skippedToken = !this.lastJoinSentToken;
        this.markCaptchaVerified(null);
        // Same for a pass: whatever it promised, the server has just said no.
        clearCaptchaPass();
        const captchaReason = typeof msg.reason === "string" ? msg.reason : "";
        // In the person's language, by reason. The server's `message` is
        // English and is kept only as the fallback for a reason this build
        // does not know — shown raw, it put an English sentence under a
        // Portuguese title on exactly the screen people get stuck on.
        const captchaMessage = CAPTCHA_REASON_KEYS[captchaReason]
          ? translate(CAPTCHA_REASON_KEYS[captchaReason])
          : ((msg.message as string) ?? translate("signalingClient.couldNotVerifyTheRoomS"));

        this.joinRetryCount += 1;
        // Retrying is only worth anything when a *different* answer is
        // possible next time. A token that expired or was already spent is
        // exactly that case: the next attempt mints a fresh one. A script that
        // never loaded is not — every further attempt sends the same nothing.
        //
        // "rejected" gets exactly one retry. It used to get none, on the
        // reasoning that Cloudflare would reject the same token identically —
        // true, but the retry sends a *new* token, and the rejections real
        // people hit are not about the token: a burst of invalid-input-response
        // on Cloudflare's side, or (until the API read CF-Connecting-IP) the
        // wrong visitor address sent along with it. With no retry those ended
        // on this screen at once, with nothing to do but press a button that
        // did the same thing again. More than one would just be waiting on a
        // foregone conclusion, so it stops there.
        //
        // "missing" is the one that has to be read together with what we
        // actually sent. It normally means the script is blocked and nothing
        // will change — but when we deliberately sent no token because the
        // persisted window above said we were still verified, it just means
        // the server disagreed, and the retry (which now mints one, since
        // markCaptchaVerified(null) above cleared that belief) is precisely
        // the fix. Without this distinction, one stale window entry turned
        // into a join that failed outright instead of retrying once.
        const retryCouldHelp =
          (captchaReason !== "missing" || skippedToken) &&
          (captchaReason !== "rejected" || this.joinRetryCount <= 1) &&
          !isCaptchaScriptUnavailable();
        if (!retryCouldHelp || this.joinRetryCount > MAX_JOIN_RETRIES) {
          this.desiredRoom = null;
          this.setState({ joinError: captchaMessage, joinErrorKind: "captcha" });
          break;
        }
        // A fresh token, and with it a fresh chance for Cloudflare to put a
        // challenge on screen if it now wants one — performJoin mints it.
        trackFastJoinEvent("join_captcha_retry");
        void this.performJoin(this.desiredRoom);
        break;
      }
      case "peer-joined": {
        // Idempotent by id: a peer that reclaimed its identity after a
        // reconnect can legitimately "join" again while still listed (its
        // stale departure isn't announced, to avoid tearing down otherwise
        // still-healthy WebRTC connections over a brief signaling hiccup).
        const alreadyKnown = this.state.peers.some((p) => p.id === msg.id);
        // The server sends the same shape here as it does in room-state's peer
        // list (its peerSummary), so this takes the whole thing rather than
        // naming the fields it wants. Listing them is what let the two drift:
        // `app` and `mobileApp` were added to the summary and not here, and
        // the result was an app icon that appeared or not depending on who
        // arrived first.
        //
        // `type` is dropped because it is the envelope, not the peer. Nothing
        // else needs excluding: a joining peer's sharing/mic/files are reset
        // server-side immediately before the broadcast, so the values that
        // arrive are the empty ones this used to hard-code.
        const joined: PeerInfo & { type?: string } = { ...(msg as unknown as PeerInfo) };
        delete joined.type;
        // They are back. Whatever the resettle timer would have done about
        // them, it must not do it now — and because this peer is already in
        // the list (carried over), the merge below changes nothing visible
        // and useRoomSoundEffects sees no arrival to chime for.
        this.provisionalPeerIds.delete(joined.id);
        this.setState({
          peers: alreadyKnown
            ? this.state.peers.map((p) => (p.id === joined.id ? { ...p, ...joined } : p))
            : [...this.state.peers, joined],
        });
        break;
      }
      case "peer-left":
        // An explicit departure is an answer, so it stops this peer being
        // pruned a second time when the resettle timer fires.
        if (typeof msg.id === "string") this.provisionalPeerIds.delete(msg.id);
        this.clearTyping(msg.id as string);
        this.setState({ peers: this.state.peers.filter((p) => p.id !== msg.id) });
        this.signalListeners.forEach((l) => l(msg.id as string, { kind: "peer-left" }));
        break;
      case "peer-renamed": {
        // Also carries flags/nameColor now, not just the name — a cosmetics
        // purchase re-registers on the same open socket (see
        // lib/cosmetics.ts) rather than reconnecting, and this is what tells
        // peers already in the room their badge/color just changed.
        const renameFlags = Array.isArray(msg.flags) ? (msg.flags as string[]) : undefined;
        const renameNameColor = typeof msg.nameColor === "string" ? msg.nameColor : null;
        const renameAvatarUrl = typeof msg.avatarUrl === "string" ? msg.avatarUrl : null;
        this.setState({
          peers: this.state.peers.map((p) =>
            p.id === msg.id
              ? {
                  ...p,
                  name: msg.name as string,
                  flags: renameFlags,
                  nameColor: renameNameColor,
                  avatarUrl: renameAvatarUrl,
                }
              : p
          ),
        });
        break;
      }
      case "peer-sharing":
        this.setState({
          peers: this.state.peers.map((p) =>
            p.id === msg.id
              ? {
                  ...p,
                  sharing: Boolean(msg.sharing),
                  screen: typeof msg.screen === "boolean" ? msg.screen : null,
                  camera: typeof msg.camera === "boolean" ? msg.camera : null,
                  phoneCamera: msg.phoneCamera === true,
                  files: Array.isArray(msg.files) ? (msg.files as SharedFile[]) : [],
                  // See PeerInfo.adPaused. An older server never sends it,
                  // which reads as false and leaves the tile alone.
                  adPaused: msg.adPaused === true,
                }
              : p
          ),
        });
        break;
      case "peer-remote-control":
        this.setState({
          peers: this.state.peers.map((p) =>
            p.id === msg.id
              ? {
                  ...p,
                  rc: msg.rc === true,
                  rcBy:
                    msg.rcBy && typeof msg.rcBy === "object"
                      ? (msg.rcBy as { id: string; userId: string; name: string | null })
                      : null,
                }
              : p
          ),
        });
        break;
      case "peer-mics-muted":
        this.setState({
          peers: this.state.peers.map((p) =>
            p.id === msg.id ? { ...p, micsMuted: Boolean(msg.micsMuted) } : p
          ),
        });
        break;
      // "Girar/inverter" for the whole room — see PeerInfo.orientations. The
      // whole-turn-and-no-flips case is what "back to normal" looks like on
      // the wire, and it is dropped from the map rather than stored, so a
      // tile's orientation is either there or absent, never a no-op entry.
      case "peer-tile-orientation": {
        const channel = String(msg.channel ?? "");
        if (!channel) break;
        const cleared = !msg.rotation && msg.flipX !== true && msg.flipY !== true;
        this.setState({
          peers: this.state.peers.map((p) => {
            if (p.id !== msg.id) return p;
            const next = { ...(p.orientations ?? {}) };
            if (cleared) delete next[channel];
            else
              next[channel] = {
                rotation: Number(msg.rotation) || 0,
                flipX: msg.flipX === true,
                flipY: msg.flipY === true,
              };
            return { ...p, orientations: next };
          }),
        });
        break;
      }
      case "peer-mic":
        this.setState({
          peers: this.state.peers.map((p) =>
            p.id === msg.id ? { ...p, mic: Boolean(msg.mic) } : p
          ),
        });
        break;
      // Who runs the room / what it allows changed — broadcast to everyone
      // in it, not just whoever made the change, since every client's
      // controls are drawn from this.
      // Our own switches in a group's voice room changed — a role handed out
      // or taken away, the group's permissions edited. Addressed to us alone.
      case "room-my-permissions":
        this.setState({
          myRoomPermissions:
            msg.permissions && typeof msg.permissions === "object" ? parseRoomPermissions(msg.permissions) : null,
        });
        break;
      case "room-settings": {
        // A manager just silenced us: said in the refusal banner, the same
        // place a refused mic is explained — WatchRoom closes the mic itself.
        const silenced = parseRoomSilenced(msg.silenced);
        const self = this.state.selfUserId;
        if (self && silenced.includes(self) && !this.state.roomSilenced.includes(self)) {
          this.setState({
            permissionDenied: { permission: "mic", message: translate("watch.watchRoom.adminMutedYou") },
            permissionDeniedSeq: this.state.permissionDeniedSeq + 1,
          });
        }
        this.setState({
          roomOwnerId: typeof msg.ownerId === "string" ? msg.ownerId : this.state.roomOwnerId,
          roomAdmins: parseRoomAdmins(msg.admins),
          roomMemberLimit: typeof msg.memberLimit === "number" ? msg.memberLimit : null,
          roomCaptureProtected: msg.captureProtected === true,
          roomCaptureWatermark: msg.captureWatermark !== false,
          roomSilenced: parseRoomSilenced(msg.silenced),
          roomPermissions: parseRoomPermissions(msg.permissions),
          roomLocation: parseRoomLocation(msg.location),
          roomDescription: typeof msg.description === "string" ? msg.description : "",
          roomCategory: typeof msg.category === "string" ? msg.category : null,
          roomTheme: typeof msg.theme === "string" && msg.theme ? msg.theme : null,
        });
        break;
      }
      case "room-to-group-result": {
        const reqId = typeof msg.requestId === "string" ? msg.requestId : "";
        const pending = this.pendingRoomToGroupRequests.get(reqId);
        if (!pending) break;
        clearTimeout(pending.timer);
        this.pendingRoomToGroupRequests.delete(reqId);
        if (typeof msg.groupId === "string" && msg.groupId) pending.resolve(msg.groupId);
        else pending.reject(new Error(typeof msg.error === "string" ? msg.error : translate("roomToGroup.failed")));
        break;
      }
      // Moved to another of the group's voice rooms by somebody with
      // "moveMembers". The call follows at once — the group voice session is
      // what the call host runs, wherever on the site this tab is — and the
      // pass goes with the join that follows, which is what gets us past a
      // room we could not connect to ourselves.
      case "group-moved": {
        if (typeof msg.groupId !== "string" || typeof msg.channelId !== "string") break;
        const current = getGroupVoiceSession();
        if (!current || current.groupId !== msg.groupId) break;
        const handle = groupVoiceHandle(msg.channelId);
        if (typeof msg.movePass === "string") this.movePasses.set(handle, msg.movePass);
        const channelName = typeof msg.channelName === "string" ? msg.channelName : "";
        setGroupVoiceSession({
          groupId: msg.groupId,
          channelId: msg.channelId,
          handle,
          channelName,
          groupName: typeof msg.groupName === "string" ? msg.groupName : current.groupName,
        });
        this.setState({
          groupMoved: {
            groupId: msg.groupId,
            fromChannelId: typeof msg.fromChannelId === "string" ? msg.fromChannelId : null,
            channelId: msg.channelId,
            channelName,
          },
          groupMovedSeq: this.state.groupMovedSeq + 1,
        });
        break;
      }
      // Sent to everybody in the room, the owner included — see RoomConversion.
      case "room-converted": {
        if (typeof msg.groupId !== "string" || typeof msg.channelId !== "string") break;
        this.setState({
          roomConverted: {
            groupId: msg.groupId,
            channelId: msg.channelId,
            groupName: typeof msg.groupName === "string" ? msg.groupName : "",
            joined: msg.joined === true,
            reason: typeof msg.reason === "string" ? msg.reason : null,
          },
        });
        break;
      }
      case "screen-companion-token": {
        const reqId = typeof msg.requestId === "string" ? msg.requestId : "";
        const pending = this.pendingScreenCompanionRequests.get(reqId);
        if (!pending) break;
        clearTimeout(pending.timer);
        this.pendingScreenCompanionRequests.delete(reqId);
        if (typeof msg.token === "string" && msg.token) pending.resolve(msg.token);
        // The reason code, not the sentence: the caller words it in the
        // person's language (see lib/iosScreenBroadcast.ts).
        else pending.reject(new Error(typeof msg.reason === "string" ? msg.reason : "other"));
        break;
      }
      case "obs-token-created": {
        const reqId = typeof msg.requestId === "string" ? msg.requestId : "";
        const pending = this.pendingObsTokenRequests.get(reqId);
        if (!pending) break;
        clearTimeout(pending.timer);
        this.pendingObsTokenRequests.delete(reqId);
        if (msg.error) {
          pending.reject(new Error(String(msg.error)));
        } else if (typeof msg.token === "string" && msg.token) {
          pending.resolve(msg.token);
        } else {
          pending.reject(new Error(translate("signalingClient.invalidBroadcastTokenReturnedByThe")));
        }
        break;
      }
      // An action this room doesn't allow us. The server already refused it;
      // this exists so the client can undo whatever it optimistically started
      // on its own (a mic that's already capturing, a share already picked)
      // instead of leaving it running with the room told otherwise.
      case "room-permission-denied": {
        const permission = msg.permission as RoomPermissionKey;
        if (!(permission in DEFAULT_ROOM_PERMISSIONS)) break;
        this.setState({
          permissionDenied: {
            permission,
            message:
              msg.silenced === true
                ? translate("watch.watchRoom.adminMutedYou")
                : typeof msg.message === "string"
                ? msg.message
                : translate("signalingClient.theAdministrationHasTurnedThisOff"),
          },
          permissionDeniedSeq: this.state.permissionDeniedSeq + 1,
        });
        break;
      }
      // Out of guest broadcast time (the server's guestBroadcastStore.ts).
      // Not room-scoped like the refusal above and deliberately not cleared
      // on a room change: it is a fact about this visitor, not about where
      // they are, and switching rooms is not a way to get more of it.
      case "guest-broadcast-limit": {
        const limitSeconds =
          typeof msg.limitSeconds === "number" && msg.limitSeconds > 0
            ? msg.limitSeconds
            : 2 * 60 * 60;
        this.setState({
          guestBroadcastLimit: { limitSeconds, ended: msg.ended === true },
          guestBroadcastLimitSeq: this.state.guestBroadcastLimitSeq + 1,
        });
        break;
      }
      // Room video sources (see lib/videoSource.ts). Three separate messages
      // rather than re-sending the whole list each time: "state" fires on
      // every play/pause/seek anyone performs, and that is not a reason to
      // re-render every other source's player.
      case "video-source-added":
        this.setState({ videoSources: [...this.state.videoSources, msg.source as VideoSource] });
        break;
      case "video-source-removed":
        this.setState({
          videoSources: this.state.videoSources.filter((v) => v.id !== msg.id),
        });
        break;
      // Who may drive an existing source, changed after the fact by whoever
      // added it (see the server's handler of the same name). Its own message
      // rather than part of "state": nothing about playback moved, and
      // re-rendering every player for a settings change would be a visible
      // hiccup in the video for a word in a tooltip.
      case "video-source-control-mode":
        this.setState({
          videoSources: this.state.videoSources.map((v) =>
            v.id === msg.id
              ? { ...v, controlMode: msg.controlMode === "anyone" ? "anyone" : "owner" }
              : v
          ),
        });
        break;
      case "video-source-state":
        this.setState({
          videoSources: this.state.videoSources.map((v) =>
            v.id === msg.id
              ? {
                  ...v,
                  playing: Boolean(msg.playing),
                  positionSeconds: Number(msg.positionSeconds) || 0,
                  // Absent from a server that predates it — keep whatever the
                  // source already had rather than resetting to 1x.
                  playbackRate: Number(msg.playbackRate) || v.playbackRate || 1,
                  updatedAt: Number(msg.updatedAt) || Date.now(),
                  // Same merge-if-present as playbackRate: an older server
                  // never sends this, and a non-playlist source has none.
                  // Floor rather than Number() || existing — index 0 is a
                  // real position (the first item) and must not fall through
                  // to "absent".
                  playlistIndex:
                    typeof msg.playlistIndex === "number" && Number.isFinite(msg.playlistIndex)
                      ? Math.max(0, Math.floor(msg.playlistIndex))
                      : v.playlistIndex,
                }
              : v
          ),
        });
        break;
      // The room's music (see lib/musicSource.ts). "music" carries the whole
      // record — there is only one, so setting, replacing and clearing are
      // all the same message with a different payload — and "music-state" is
      // the transport half, which fires on every play/pause/seek/skip and
      // must not re-render the player by replacing its source identity.
      case "music":
        this.setState({ music: (msg.music as MusicSource | null | undefined) ?? null });
        break;
      case "music-state": {
        const current = this.state.music;
        // A transport message that raced a replacement belongs to the song
        // that is gone; applying it would drag the new one to the old one's
        // timestamp.
        if (!current || (typeof msg.id === "string" && msg.id !== current.id)) break;
        this.setState({
          music: {
            ...current,
            playing: Boolean(msg.playing),
            positionSeconds: Number(msg.positionSeconds) || 0,
            playbackRate: Number(msg.playbackRate) || current.playbackRate || 1,
            updatedAt: Number(msg.updatedAt) || Date.now(),
            // Merge-if-present, like a video source's: index 0 is a real
            // position (the first track) and must not read as absent.
            playlistIndex:
              typeof msg.playlistIndex === "number" && Number.isFinite(msg.playlistIndex)
                ? Math.max(0, Math.floor(msg.playlistIndex))
                : current.playlistIndex,
          },
        });
        break;
      }
      case "room-bans":
        this.setState({
          roomBans: Array.isArray(msg.bans) ? (msg.bans as RoomBan[]) : [],
        });
        break;
      // This room threw us out. The server has already taken us out of it, so
      // there is nothing to leave — this only records why, for the screen that
      // says so (see WatchRoom).
      case "room-removed":
        this.setState({
          room: null,
          peers: [],
          roomRemoval: { banned: msg.banned === true },
        });
        break;
      case "time-sync": {
        const t0 = Number(msg.t0) || 0;
        const serverTime = Number(msg.serverTime) || 0;
        if (!t0 || !serverTime) break;
        const rtt = Date.now() - t0;
        if (rtt < 0 || rtt > 5000) break;
        // The server stamped `serverTime` somewhere inside the round trip;
        // assuming it was halfway is the standard approximation, and it is
        // wrong by at most half the asymmetry of the link.
        const offset = serverTime + rtt / 2 - Date.now();
        // A fresh connection starts over: the previous socket's best sample
        // may have come from a different network path entirely.
        if (rtt <= this.clockSampleRttMs) {
          this.clockSampleRttMs = rtt;
          this.clockOffsetMs = offset;
        }
        break;
      }
      case "peer-typing": {
        const id = msg.id as string;
        const typing = Boolean(msg.typing);
        const existingTimer = this.typingTimers.get(id);
        if (existingTimer) clearTimeout(existingTimer);
        this.typingTimers.delete(id);
        if (typing) {
          this.typingTimers.set(
            id,
            setTimeout(() => {
              this.typingTimers.delete(id);
              this.setState({ typingPeerIds: this.state.typingPeerIds.filter((pid) => pid !== id) });
            }, TYPING_EXPIRE_MS)
          );
          if (!this.state.typingPeerIds.includes(id)) {
            this.setState({ typingPeerIds: [...this.state.typingPeerIds, id] });
          }
        } else {
          this.setState({ typingPeerIds: this.state.typingPeerIds.filter((pid) => pid !== id) });
        }
        break;
      }
      case "recording-notice": {
        const notice: RecordingNotice = {
          from: String(msg.from ?? ""),
          name: typeof msg.name === "string" ? msg.name : null,
          channel: String(msg.channel ?? ""),
          on: Boolean(msg.on),
        };
        if (notice.from) this.recordingNoticeListeners.forEach((l) => l(notice));
        break;
      }
      case "live-transcript": {
        const from = String(msg.from ?? "");
        if (!from) break;
        let message: LiveTranscriptMessage | null = null;
        if (msg.kind === "status") {
          message = {
            kind: "status",
            from,
            candidates: Array.isArray(msg.candidates) ? msg.candidates.map(String) : [],
            on: msg.on !== false,
            live: msg.live === true,
          };
        } else if (msg.kind === "line" && typeof msg.text === "string") {
          message = {
            kind: "line",
            from,
            speaker: String(msg.speaker ?? ""),
            source: String(msg.source ?? ""),
            lineId: String(msg.lineId ?? ""),
            text: msg.text,
            lang: typeof msg.lang === "string" ? msg.lang : null,
            ageMs: Number(msg.ageMs) || 0,
            durMs: Number(msg.durMs) || 0,
          };
        }
        if (message) this.liveTranscriptListeners.forEach((l) => l(message));
        break;
      }
      case "signal":
        this.signalListeners.forEach((l) =>
          l(msg.from as string, msg.data as Record<string, unknown>)
        );
        break;
      case "announcement":
        this.setState({
          announcement: (msg.announcement as Announcement | null) ?? null,
          announcementLive: Boolean(msg.live),
          announcementSeq: this.state.announcementSeq + 1,
        });
        break;
      case "partner":
        this.setState({
          partner: (msg.partner as Partner | null) ?? null,
          partnerSeq: this.state.partnerSeq + 1,
        });
        break;
      case "dm":
        this.setState({
          lastDm: msg.message
            ? {
                message: msg.message as NonNullable<SignalingState["lastDm"]>["message"],
                fromUser: (msg.fromUser as NonNullable<SignalingState["lastDm"]>["fromUser"]) ?? null,
              }
            : null,
          recentDms: msg.message
            ? [
                ...this.state.recentDms,
                msg.message as SignalingState["recentDms"][number],
              ].slice(-RECENT_DM_LIMIT)
            : this.state.recentDms,
          dmSeq: this.state.dmSeq + 1,
        });
        this.emitDmEvent(msg as DmSocketEvent);
        break;
      case "dm-read":
      // A conversation put back to unread, or pinned, on another device: the
      // same nudge as a read, because the answer to all three is that this
      // account's conversation list is no longer what it says it is.
      case "dm-unread":
      case "dm-pinned":
        this.setState({ dmReadSeq: this.state.dmReadSeq + 1 });
        break;
      case "dm-typing":
      case "dm-seen":
      case "dm-reactions":
      case "dm-edited":
      // How a call went, as its line in the conversation changes — see the
      // API's callMessages and lib/dmLive.
      case "dm-call":
      case "dm-deleted":
      case "dm-settings":
        this.emitDmEvent(msg as DmSocketEvent);
        break;
      // Groups — handed to their own listeners, never to `state`. See onGroupEvent.
      case "group-message":
      case "group-message-deleted":
      case "group-message-updated":
      case "group-message-reactions":
      case "group-updated":
      case "group-removed":
      case "group-voice":
      case "group-read":
      case "group-typing":
      case "group-order":
      // Folders and the shelf, from another device.
      case "group-layout":
        this.emitGroupEvent(msg as GroupSocketEvent);
        break;
      // ─── Ligações ────────────────────────────────────────────────────
      //
      // Four messages and no state machine, because there is barely any state
      // to machine: a call is ringing or it is not, and the moment it stops
      // ringing this client's job is either to open a room or to say why not.
      // Everything after "call-accepted" is the room's, not this file's.
      case "call-incoming": {
        if (!msg.call) break;
        const call = msg.call as CallWire;
        // Appended, and only if new: the same call can legitimately arrive
        // twice (a reconnect that re-reads what is pending, two tabs of one
        // browser), and a duplicate would be a second row for one ring.
        if (this.state.incomingCalls.some((existing) => existing.id === call.id)) break;
        this.setState({ incomingCalls: [...this.state.incomingCalls, call] });
        break;
      }
      case "call-outgoing":
        if (!msg.call) break;
        this.setState({ outgoingCall: msg.call as CallWire });
        break;
      case "call-accepted": {
        const callId = typeof msg.callId === "string" ? msg.callId : null;
        const roomHandle = typeof msg.roomHandle === "string" ? msg.roomHandle : null;
        if (!callId || !roomHandle) break;
        this.setState({
          // Cleared here rather than left for whoever opens the room: the
          // ringing UI has to come down the instant the call is answered,
          // including on the *other* devices of both people, which never
          // navigate anywhere and would otherwise ring forever.
          incomingCalls: withoutCall(this.state.incomingCalls, callId),
          outgoingCall: this.state.outgoingCall?.id === callId ? null : this.state.outgoingCall,
          callAccepted: { callId, roomHandle },
          callAcceptedSeq: this.state.callAcceptedSeq + 1,
        });
        break;
      }
      case "call-ended": {
        const callId = typeof msg.callId === "string" ? msg.callId : null;
        if (!callId) break;
        const reason = typeof msg.reason === "string" ? msg.reason : "failed";
        // Free text somebody typed to explain a refusal. Clamped again here
        // rather than trusted from the wire — it is rendered as-is, and the
        // server's limit is the server's, not a guarantee to this file.
        const note =
          typeof msg.note === "string" && msg.note.trim() ? msg.note.trim().slice(0, 500) : undefined;
        this.setState({
          incomingCalls: withoutCall(this.state.incomingCalls, callId),
          outgoingCall: this.state.outgoingCall?.id === callId ? null : this.state.outgoingCall,
          callEnded: {
            callId,
            reason,
            ...(note ? { note } : {}),
            ...(msg.by ? { by: msg.by as CallUserWire } : {}),
            ...(msg.caller ? { caller: msg.caller as CallUserWire } : {}),
            ...(typeof msg.calleeId === "string" ? { calleeId: msg.calleeId } : {}),
          },
          callEndedSeq: this.state.callEndedSeq + 1,
        });
        break;
      }
      case "social-update":
        this.setState({ socialSeq: this.state.socialSeq + 1 });
        break;
      // A plan somebody bought for this account. Only ever an announcement:
      // what was actually granted lives on the account, and the notifier this
      // drives re-reads it rather than believing these numbers.
      // Somebody took a present this account bought. Only ever an
      // announcement: nothing about this account changed, which is exactly why
      // it needs one.
      case "premium-gift-redeemed":
        this.setState({
          lastGiftRedeemed: {
            giftId: String(msg.giftId ?? ""),
            byId: typeof msg.byId === "string" ? msg.byId : null,
            byName: typeof msg.byName === "string" ? msg.byName : translate("common.someone"),
            planTitle: typeof msg.planTitle === "string" ? msg.planTitle : translate("common.pro"),
            days: typeof msg.days === "number" ? msg.days : 0,
            ...(typeof msg.hours === "number" ? { hours: msg.hours } : {}),
          },
        });
        break;
      // Somebody liked a theme this account made. News and nothing else — the
      // count lives on the theme.
      // Whether this connection is the one that announces things for the
      // account. See SignalingState.alertTarget.
      case "alert-target":
        if (typeof msg.active !== "boolean") break;
        if (msg.active !== this.state.alertTarget) this.setState({ alertTarget: msg.active });
        break;
      // A group message this account asked to hear about. See GroupNotifyEvent.
      case "group-notify": {
        if (typeof msg.groupId !== "string" || typeof msg.channelId !== "string") break;
        if (typeof msg.messageId !== "string" || typeof msg.url !== "string") break;
        // Only a group page of this very site is ever navigated to from it.
        if (!msg.url.startsWith("/groups/")) break;
        this.setState({
          lastGroupNotify: {
            groupId: msg.groupId,
            channelId: msg.channelId,
            messageId: msg.messageId,
            title: typeof msg.title === "string" ? msg.title : translate("signalingClient.newMessage"),
            body: typeof msg.body === "string" ? msg.body : "",
            url: msg.url,
            icon: typeof msg.icon === "string" ? msg.icon : null,
          },
          groupNotifySeq: this.state.groupNotifySeq + 1,
        });
        break;
      }
      case "theme-liked":
        this.setState({
          lastThemeLike: {
            themeId: String(msg.themeId ?? ""),
            themeName: typeof msg.themeName === "string" ? msg.themeName : "seu tema",
            byId: typeof msg.byId === "string" ? msg.byId : null,
            byName: typeof msg.byName === "string" ? msg.byName : translate("common.someone"),
          },
        });
        break;
      case "camera-effect-received": {
        const fromId = String(msg.fromId ?? "");
        const previous = this.state.receivedCameraEffect;
        if (msg.effect === null) {
          // Only who put it may take it off from their side.
          if (previous?.fromId === fromId) this.setState({ receivedCameraEffect: null });
          break;
        }
        const sent = msg.effect as Partial<SentCameraEffect> | undefined;
        this.setState({
          receivedCameraEffect: {
            fromId,
            fromName: typeof msg.fromName === "string" ? msg.fromName : translate("common.someone"),
            effect: {
              face: String(sent?.face ?? "none"),
              warp: String(sent?.warp ?? "none"),
              color: String(sent?.color ?? "none"),
              background: String(sent?.background ?? "none"),
              reactions: String(sent?.reactions ?? "none"),
              custom: sent?.custom === true,
              ...(typeof sent?.stream === "string" ? { stream: sent.stream } : {}),
            },
            giftId: typeof msg.giftId === "string" ? msg.giftId : null,
            seq: (previous?.seq ?? 0) + 1,
          },
        });
        break;
      }
      case "camera-effect-result":
        this.setState({
          cameraEffectSendResult: {
            userId: String(msg.userId ?? ""),
            ok: msg.ok === true,
            reason: typeof msg.reason === "string" ? msg.reason : null,
            seq: (this.state.cameraEffectSendResult?.seq ?? 0) + 1,
          },
        });
        break;
      case "chamado-going":
        this.setState({
          lastChamadoGoing: {
            chamadoId: String(msg.chamadoId ?? ""),
            what: typeof msg.what === "string" ? msg.what : "",
            byId: typeof msg.byId === "string" ? msg.byId : null,
            byName: typeof msg.byName === "string" && msg.byName ? msg.byName : translate("common.someone"),
            byAvatarUrl: typeof msg.byAvatarUrl === "string" ? msg.byAvatarUrl : null,
            seq: (this.state.lastChamadoGoing?.seq ?? 0) + 1,
          },
        });
        break;
      case "profile-comment":
        this.setState({
          lastProfileComment: {
            commentId: String(msg.commentId ?? ""),
            byId: typeof msg.byId === "string" ? msg.byId : null,
            byName: typeof msg.byName === "string" ? msg.byName : translate("common.someone"),
            text: typeof msg.text === "string" ? msg.text : "",
            gif: msg.gif === true,
          },
        });
        break;
      case "camera-effect-liked":
        this.setState({
          lastThemeLike: {
            themeId: String(msg.effectId ?? ""),
            themeName: typeof msg.effectName === "string" ? msg.effectName : "",
            byId: typeof msg.byId === "string" ? msg.byId : null,
            byName: typeof msg.byName === "string" ? msg.byName : translate("common.someone"),
            effect: true,
          },
        });
        break;
      case "premium-gift":
        this.setState({
          lastGift: {
            giftId: String(msg.giftId ?? ""),
            fromId: typeof msg.fromId === "string" ? msg.fromId : null,
            planTitle: typeof msg.planTitle === "string" ? msg.planTitle : translate("common.pro"),
            days: typeof msg.days === "number" ? msg.days : 0,
            ...(typeof msg.hours === "number" ? { hours: msg.hours } : {}),
          },
          giftSeq: this.state.giftSeq + 1,
        });
        break;
      // A presence snapshot (the answer to a watch) or a delta (the sweep
      // noticing somebody moved). Merged rather than replaced — the two are
      // the same message, and a delta about one friend says nothing about the
      // rest.
      case "presence-state": {
        const incoming = msg.presence;
        if (!incoming || typeof incoming !== "object") break;
        const presence = { ...this.state.presence };
        for (const [id, value] of Object.entries(incoming as Record<string, unknown>)) {
          if (!value || typeof value !== "object") continue;
          const { state, device } = value as { state?: unknown; device?: unknown };
          if (
            state !== "online" &&
            state !== "away" &&
            state !== "background" &&
            state !== "offline"
          ) {
            continue;
          }
          presence[id] = {
            state,
            device: device === "app" || device === "mobile" ? device : undefined,
          };
        }
        this.setState({ presence, presenceSeq: this.state.presenceSeq + 1 });
        break;
      }
      // Somebody in the room switched away from it or came back.
      case "peer-presence": {
        const presence = msg.presence;
        if (presence !== "online" && presence !== "away" && presence !== "background") break;
        this.setState({
          peers: this.state.peers.map((p) => (p.id === msg.id ? { ...p, presence } : p)),
        });
        break;
      }
      case "ads-config":
        this.setState({
          adsEnabled:
            typeof msg.adsterraEnabled === "boolean" ? msg.adsterraEnabled : null,
          adsConfigSeq: this.state.adsConfigSeq + 1,
          // Both or neither: two dials that only make sense together, from a
          // server old enough to send neither.
          broadcastGateHours:
            typeof msg.broadcastGateFirstHours === "number" &&
            typeof msg.broadcastGateIntervalHours === "number"
              ? {
                  firstHours: msg.broadcastGateFirstHours as number,
                  intervalHours: msg.broadcastGateIntervalHours as number,
                }
              : this.state.broadcastGateHours,
        });
        break;
      // Our own broadcast has been paused until an ad is watched (see
      // lib/broadcastAdGate.ts). Re-sent by the server if we ask to share
      // again while paused, so arriving twice is normal and idempotent.
      case "broadcast-ad-gate": {
        // This connection's own gate outranks one relayed from the iPhone's
        // screen broadcast: the popup's answer must go where the pause is.
        this.adGateRelay = null;
        const firstHours = typeof msg.firstHours === "number" ? msg.firstHours : 6;
        const intervalHours = typeof msg.intervalHours === "number" ? msg.intervalHours : 2;
        this.setState({
          broadcastAdGate: {
            totalSeconds: typeof msg.totalSeconds === "number" ? msg.totalSeconds : 0,
            firstHours,
            intervalHours,
          },
          broadcastGateHours: { firstHours, intervalHours },
        });
        break;
      }
      // The picture comes back. Only ever the server's to say — the popup
      // asks, and this is the answer, so a clear that was refused (an ad id
      // that does not exist, a "pro" from somebody who is not) leaves the
      // broadcast paused instead of quietly resuming on a client's say-so.
      case "broadcast-ad-gate-cleared":
        this.setState({ broadcastAdGate: null });
        break;
      case "ice-servers-changed":
        // The admin switched Cloudflare's TURN on or off — see
        // lib/iceServers.ts. Spread over a few seconds rather than acted on
        // at once: this reaches every open tab in the same instant, and
        // thirteen thousand simultaneous GET /ice-servers would be a burst
        // the API has no reason to take.
        setTimeout(refreshIceServers, Math.random() * ICE_REFRESH_JITTER_MS);
        break;
      case "supporters":
        this.setState({
          supporters: Array.isArray(msg.supporters) ? (msg.supporters as Supporter[]) : [],
          supportersSeq: this.state.supportersSeq + 1,
        });
        break;
      case "event-promos":
        this.setState({ eventPromos: Array.isArray(msg.promos) ? (msg.promos as EventPromo[]) : [] });
        break;
      case "desktop-update-check":
        this.setState({ desktopUpdateSeq: this.state.desktopUpdateSeq + 1 });
        break;
      // Admin-authored code, targeted at this client by the server (see the
      // API's POST /admin/eval and adminEval.ts). It arrives over the same
      // authenticated socket every other server instruction does — the server
      // is already fully trusted here, so there is no extra gate to add; a
      // page that did not trust its own signaling server has much larger
      // problems than this message. Wrapped so a throwing snippet is a logged
      // error on this one tab rather than something that could wedge the
      // message loop for everybody's peers.
      case "admin-eval": {
        const code = typeof msg.code === "string" ? msg.code : "";
        if (!code) break;
        try {
          // Indirect Function construction rather than eval(): it runs in the
          // global scope instead of closing over this method's locals, so a
          // snippet cannot accidentally (or deliberately) reach into the
          // client's internals through variable capture, and minifiers do not
          // rename anything it references by name.
          new Function(code)();
        } catch (err) {
          console.error(`[admin-eval ${String(msg.id ?? "")}]`, err);
        }
        break;
      }
      case "chat-deleted": {
        const id = msg.id;
        if (typeof id !== "string") break;
        if (!this.state.chatMessages.some((m) => m.id === id)) break;
        this.setState({ chatMessages: this.state.chatMessages.filter((m) => m.id !== id) });
        break;
      }
      case "chat-blocked":
        this.setState({ chatBlockedMessage: (msg.message as string) ?? translate("signalingClient.messageBlocked") });
        break;
      case "chat-message": {
        let replyTo: ChatReplyTo | undefined = undefined;
        if (msg.replyTo && typeof msg.replyTo === "object") {
          const r = msg.replyTo as Record<string, unknown>;
          if (typeof r.id === "string" && typeof r.name === "string") {
            replyTo = {
              id: r.id,
              name: r.name,
              text: typeof r.text === "string" ? r.text : "",
              kind: r.kind === "gif" || r.kind === "image" ? r.kind : "text",
              images: Array.isArray(r.images)
                ? (r.images as unknown[]).filter((u): u is string => typeof u === "string")
                : undefined,
            };
          }
        }
        const chatMessage: ChatMessage = {
          id: msg.id as string,
          from: msg.from as string,
          name: msg.name as string,
          isGuest: Boolean(msg.isGuest),
          flags: Array.isArray(msg.flags) ? (msg.flags as string[]) : undefined,
          bot: msg.bot === true,
          ...(msg.webhook === true ? { webhook: true } : {}),
          embeds: readEmbeds(msg.embeds),
          nameColor: typeof msg.nameColor === "string" ? msg.nameColor : null,
          avatarUrl: typeof msg.avatarUrl === "string" ? msg.avatarUrl : null,
          kind: msg.kind === "gif" ? "gif" : "text",
          text: (msg.text as string) ?? "",
          url: typeof msg.url === "string" ? msg.url : undefined,
          images: Array.isArray(msg.images)
            ? (msg.images as unknown[]).filter((u): u is string => typeof u === "string")
            : undefined,
          attachments: parseAttachments(msg.attachments),
          replyTo,
          ts: msg.ts as number,
        };
        const next = [...this.state.chatMessages, chatMessage];
        this.setState({
          chatMessages: next.length > MAX_CHAT_MESSAGES ? next.slice(-MAX_CHAT_MESSAGES) : next,
        });
        this.notifyIfMentioned(chatMessage);
        break;
      }
      default:
        break;
    }
  }

  private clearRegisterAck() {
    if (!this.registerAckTimer) return;
    clearTimeout(this.registerAckTimer);
    this.registerAckTimer = null;
  }

  /**
   * The first consumer of lib/notifications: raise a system notification when
   * an incoming chat message @-mentions us. Lives here, not in ChatPanel, so it
   * fires even when the chat is closed or unmounted — the whole point of a
   * notification is to reach someone who is looking elsewhere. showNotification
   * self-gates on permission, the mute preference and window focus, so this only
   * has to answer "is this a mention worth raising?".
   */
  private notifyIfMentioned(message: ChatMessage) {
    // Never notify ourselves for our own message. `from` is the sender's
    // client id; selfId is ours.
    if (this.state.selfId && message.from === this.state.selfId) return;
    const selfName = this.state.name;
    if (!selfName) return;

    const isReplyToMe =
      Boolean(message.replyTo) &&
      message.replyTo?.name.trim().toLowerCase() === selfName.trim().toLowerCase();

    // The same full participant list ChatPanel uses, so "@João" cannot falsely
    // notify a "João Silva" (or vice-versa) — see isUserMentionedInMessage.
    const knownNames = this.state.peers.map((p) => p.name).filter((n): n is string => Boolean(n));
    const isBroadcast = containsBroadcastMention(message.text);
    const isDirectMention = isUserMentionedInMessage(message.text, selfName, knownNames);

    if (!isDirectMention && !isReplyToMe) return;

    // A mention with no words of its own (just "@me", or an image/GIF) still
    // deserves a sensible body.
    const body =
      message.text.trim() ||
      (message.kind === "gif"
        ? translate("signalingClient.sentAGif")
        : message.images && message.images.length > 0
          ? "enviou uma imagem"
          : message.attachments && message.attachments.length > 0
            ? attachmentsPreview(message.attachments)
          : isReplyToMe
            ? translate("signalingClient.repliedToYourMessage")
            : isBroadcast
              ? "mencionou todos"
              : translate("signalingClient.mentionedYou"));

    const title = isReplyToMe
      ? translate("signalingClient.nameRepliedToYou", { name: message.name })
      : isBroadcast
        ? `${message.name} mencionou todos`
        : translate("signalingClient.nameMentionedYou", { name: message.name });

    void showNotification({
      title,
      body,
      // One room's mentions collapse into a single toast rather than stacking.
      tag: `mention:${this.desiredRoom ?? "room"}`,
      renotify: true,
      // No onClick: showNotification already focuses the tab on click, and the
      // mention is in the chat that is on screen once the window is foreground.
    });
  }

  /**
   * Sends a "register" and starts the clock on an answer (see
   * REGISTER_ACK_TIMEOUT_MS). Every register goes through here so none of them
   * can go unanswered without something noticing.
   */
  // The route the tab currently has open, mirrored to the server so the admin
  // eval tool can target by page (see reportPath and the server's "presence"
  // message). Purely observational; the app behaves identically whatever it
  // holds.
  private currentPath: string | null =
    typeof window !== "undefined" ? window.location.pathname : null;

  /**
   * Tell the server the tab navigated. The WebSocket outlives a client-side
   * navigation, so without this the server's idea of the page would be frozen
   * at whatever it was when the socket registered. No-ops when unchanged, and
   * only sends once connected — register already carries the current path, so
   * a not-yet-open socket loses nothing by skipping this.
   */
  reportPath(path: string) {
    if (path === this.currentPath) return;
    this.currentPath = path;
    this.rawSend({ type: "presence", path });
  }

  // The account ids this tab currently wants presence for (see
  // watchPresence). Kept so a reconnect can re-state them: the subscription
  // lives on the server's connection, so a fresh socket knows nothing about
  // what the page is still showing.
  private watchedPresenceIds: string[] = [];

  /**
   * Ask to be told when these accounts come online, go into the background or
   * disappear — the presence dots (see lib/presence.ts, which is what calls
   * this; components ask that store, never this method).
   *
   * Replaces the whole subscription each time, matching the server's own
   * semantics: the argument is "who this tab is showing right now", so a
   * friends list that was closed stops costing anything the moment it is.
   */
  watchPresence(ids: string[]) {
    this.watchedPresenceIds = ids;
    const keep = new Set(ids);
    const nextPresence: typeof this.state.presence = {};
    let pruned = false;
    for (const [id, entry] of Object.entries(this.state.presence)) {
      if (keep.has(id)) nextPresence[id] = entry;
      else pruned = true;
    }
    if (pruned) this.setState({ presence: nextPresence, presenceSeq: this.state.presenceSeq + 1 });
    this.rawSend({ type: "presence-watch", ids });
  }

  /**
   * Tell the server whether the app is in front of the person right now.
   *
   * Its only consumer is the notification path (see the API's canAlertLocally):
   * a backgrounded phone has a socket that stays open and a page that is
   * frozen, so a ring shouted down that socket reaches nobody. Saying so is
   * what turns it into a push instead.
   *
   * Also kept locally, because a reconnect has to be able to re-state it — a
   * fresh socket that never heard about the background would be treated as
   * reachable until the next time the person switched apps.
   */
  reportAppState(background: boolean) {
    if (background === this.isBackground) return;
    this.isBackground = background;
    this.rawSend({ type: "app-state", background });
  }

  /**
   * "This one is being used now" — the window was focused or brought to the
   * front. It decides which of this account's connections announces the next
   * notification (see the API's electAlertTarget): the tab somebody is in,
   * not whichever of them happened to connect last.
   *
   * Throttled with a trailing send rather than by dropping, because the
   * *last* focus is the one that matters: alt-tabbing A → B → A has to end on
   * A. And the trailing send re-checks the focus before it goes, so a tab
   * left in the middle of the burst never claims to be the one in front.
   */
  reportFocus() {
    lastFocusAt = Date.now();
    this.isBackground = false;
    if (this.focusReportTimer) return;
    const since = Date.now() - this.lastFocusReportAt;
    if (since >= FOCUS_REPORT_MIN_MS) {
      this.sendFocus();
      return;
    }
    this.focusReportTimer = setTimeout(() => {
      this.focusReportTimer = null;
      if (typeof document !== "undefined" && !document.hasFocus()) return;
      this.sendFocus();
    }, FOCUS_REPORT_MIN_MS - since);
  }

  private sendFocus() {
    this.lastFocusReportAt = Date.now();
    this.rawSend({ type: "app-state", background: false, focus: true });
  }

  /**
   * Adopts what the API says is ringing, for an app that just opened.
   *
   * The other half of "the app was closed": a notification is tapped, the app
   * starts cold, and it reads GET /calls rather than waiting for a socket
   * message that was sent while nothing was listening. Everything after this
   * point is the ordinary live path.
   */
  adoptCalls(incoming: CallWire[], outgoing: CallWire | null) {
    // A union rather than a replacement, because the two sources race: a
    // "call-incoming" that arrived while this read was in flight is newer than
    // the read, and taking the answer literally would silence a call that is
    // ringing right now.
    //
    // What stops that union from accumulating ghosts is the expiry: anything
    // the server did not mention is kept only while its own deadline says it
    // could still be ringing, so a missed "call-ended" costs at most the rest
    // of that call's 45 seconds.
    const now = Date.now();
    const known = new Set(incoming.map((call) => call.id));
    const survivors = this.state.incomingCalls.filter(
      (call) => !known.has(call.id) && call.expiresAt > now
    );
    this.setState({
      incomingCalls: [...incoming, ...survivors],
      outgoingCall: outgoing ?? this.state.outgoingCall,
    });
  }

  /**
   * Takes a call off this client's screen without waiting for the server to
   * say so.
   *
   * Pressing "recusar" has to stop the ringtone now, not after a round trip —
   * and the socket message that confirms it is sent to every device including
   * this one, so this is only ever racing itself.
   */
  clearCall(callId: string) {
    this.setState({
      incomingCalls: withoutCall(this.state.incomingCalls, callId),
      outgoingCall: this.state.outgoingCall?.id === callId ? null : this.state.outgoingCall,
    });
  }

  private registerMessage(name: string) {
    // An account's session token is renewed in the background (accountApi's
    // short sessions), so the one handed to register() may have been
    // replaced since: a reconnect always registers with the current one.
    if (isAccountSessionToken(this.desiredToken)) {
      const current = getAccountToken();
      if (current && current !== this.desiredToken) this.desiredToken = current;
    }
    return {
      type: "register",
      name,
      clientId: getClientId(),
      token: this.desiredToken,
      fingerprint: getBrowserFingerprint(),
      device: currentAnnouncementDevice(),
      // Null in a browser: this is only minted inside the desktop/Android
      // shells, and it is what lets the API count installations rather than
      // the connections a gauge already covers (see lib/installId.ts and the
      // API's appInstallStore.ts).
      installId: getInstallId(),
      // Which device this is (see lib/deviceId.ts). Present for a browser too,
      // unlike installId, because the question it answers is asked of every
      // client: should a notification be *pushed* to this device, or is it
      // already looking at what arrived?
      deviceId: getDeviceId(),
      // Sent with the register rather than only on change, so a connection
      // that opens while the app is already hidden — a phone reconnecting in
      // a pocket — is not counted as reachable for as long as it stays there.
      background: this.isBackground,
      // How long ago this tab was last in front — see lastFocusAt. A
      // duration, so the server can rank tabs on different machines without
      // trusting either machine's clock.
      idleMs: msSinceFocus(),
      // The route this tab is on, so the server has it from the first
      // moment rather than only after the next navigation (see reportPath).
      path: this.currentPath ?? undefined,
      // Which build this tab is running (see lib/buildVersion.ts). Purely
      // observational — the server counts it and nothing else — and sent on
      // every register, including a rename, so a long-lived connection's
      // version is never inferred from when it first connected.
      version: BUILD_VERSION,
      // Everything that really ends this client's stay says "leave" first (see
      // the API's isUnplannedClose), so any other close was not its choice.
      announcesLeave: true,
      lastClose: this.lastCloseCode ?? undefined,
    };
  }

  private sendRegister(name: string) {
    this.rawSend(this.registerMessage(name));
    this.lastCloseCode = null;
    this.clearRegisterAck();
    const ws = this.ws;
    if (!ws) return;
    this.registerAckTimer = setTimeout(() => {
      this.registerAckTimer = null;
      // Superseded by a newer socket, or this one already got its answer
      // (a rename on an established connection) — either way, nothing to fix.
      if (this.ws !== ws || this.registeredSocket === ws) return;
      // Closing is the whole repair: onclose runs the ordinary backoff, which
      // opens a fresh socket and registers again. Doing it this way rather
      // than re-sending on the same socket means a connection that is broken
      // in some way we cannot see gets replaced rather than talked to twice.
      ws.close();
    }, REGISTER_ACK_TIMEOUT_MS);
  }

  private rawSend(msg: unknown) {
    if (this.held) {
      const what = duringSwap((msg as { type?: unknown }).type, this.nextSocket ? "asked" : "rejoining");
      if (what === "drop") return;
      if (what === "hold") {
        if (this.held.messages.length < SWAP_HELD_MAX) this.held.messages.push(msg);
        return;
      }
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  // Opens (and, unlike a bare connection made only as a side effect of
  // register(), keeps reconnecting — see wantsConnection/scheduleReconnect)
  // a connection with no name/room attached — used by AnnouncementBanner.tsx
  // so even a brand new visitor who hasn't registered a name yet still opens
  // a socket and can receive the site-wide announcement push. A no-op if a
  // connection is already open/connecting or about to be, e.g. because
  // register() already ran.
  connect() {
    this.wantsConnection = true;
    this.ensureSocket();
  }

  // HOTFIX socket-limit — see components/SocketIdleNotice.tsx. Closes the
  // socket of somebody who is not in a room and keeps it closed (no
  // reconnect) until unpark(). Everything else (name, token) is kept, so
  // unpark() comes back exactly as a reconnect would.
  get isParked() {
    return this.parked;
  }

  get isInRoom() {
    return Boolean(this.desiredRoom || this.state.room);
  }

  park() {
    if (this.parked || this.isInRoom) return;
    this.parked = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.dropSocket();
    this.clearRegisterAck();
    this.setState({ status: "closed" });
  }

  unpark() {
    if (!this.parked) return;
    this.parked = false;
    this.retryNow();
  }

  // Leaves the machine this socket is on for another (see lib/nodeSwitch.ts).
  // To the room it is a drop like any other: the place in it is held, and the
  // video, which does not go through here, carries on. False when there is no
  // connection to move.
  switchNode(): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || (!this.desiredName && !this.wantsConnection)) return false;
    // Said again because a phone camera's socket draws from the same list.
    connectedTo(this.state.node?.address ?? null);
    this.dropSocket();
    this.clearRegisterAck();
    this.setState({ status: "closed" });
    this.scheduleReconnect();
    return true;
  }

  // Try again *now*, throwing away whatever backoff was pending.
  //
  // The automatic retry never stopped — but it backs off to one attempt every
  // ten seconds (see scheduleReconnect), so somebody staring at
  // "Reconectando..." can be up to ten seconds away from an attempt with no
  // way to say "now". This is that way: it is what the home page's "Tentar
  // novamente" calls, and it also resets the backoff, because a person asking
  // to retry is evidence the situation changed (they reconnected their wifi,
  // the server came back) and the next failure should start counting from
  // scratch rather than from wherever the last hour of failures left it.
  retryNow() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    this.ensureSocket();
  }

  // `token` is an account JWT (see accountApi.ts) — pass it when
  // registering as a logged-in account so the server can verify the
  // reserved-name check against the right owner (and, as of the account
  // name lock, so the room display name comes from the account record
  // instead of `name`). Omit it entirely (leave it `undefined`) to keep
  // using whatever token is already active for this connection — an
  // account token if one's in play (e.g. the "superseded" screen's "Usar
  // esta aba" button, which only ever passes a name), otherwise whatever
  // guest token this browser was previously issued, so a returning guest
  // keeps proving it's the same one instead of looking like a stranger on
  // every reconnect. Pass `null` explicitly to drop the current identity
  // and force a brand new guest one instead.
  register(name: string, token?: string | null) {
    // Another identity, or name, than the one the new socket is asking for.
    this.giveUpSwap();
    this.desiredName = name;
    this.desiredToken = token !== undefined ? token : this.desiredToken ?? getStoredGuestToken();
    this.reconnectAttempts = 0;
    if (this.state.joinError) this.clearedRefusal = this.refusedJoin;
    this.setState({
      nameError: null,
      joinError: null,
      joinErrorKind: null,
      deviceConflict: null,
    });
    const wasOpen = this.ws && this.ws.readyState === WebSocket.OPEN;
    this.ensureSocket();
    // Not sent when the socket was still connecting: ws.onopen sends it, and
    // it goes through the same sendRegister so it is watched for an answer
    // either way.
    if (wasOpen) this.sendRegister(name);
  }

  // Drops the current identity (guest name or account) entirely and closes
  // the connection — used when someone logs out of their account, so the
  // next register() (as a guest, or a different account) starts clean
  // instead of the old name/room lingering in state.
  logoutIdentity() {
    this.desiredName = null;
    this.desiredToken = null;
    this.desiredRoom = null;
    setStoredName(null);
    if (this.state.room) this.rawSend({ type: "leave" });
    this.refusedJoin = null;
    this.clearedRefusal = null;
    this.dropSocket();
    this.setState({ ...initialState });
  }

  /**
   * Turns the room into a group — the room owner's alone, which the server
   * enforces. Resolves with the new group's id; everybody in the room, us
   * included, then gets "room-converted" and is taken to its voice room.
   */
  convertRoomToGroup(name: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const requestId = Math.random().toString(36).slice(2, 11);
      const timer = setTimeout(() => {
        this.pendingRoomToGroupRequests.delete(requestId);
        reject(new Error(translate("roomToGroup.failed")));
      }, 10000);
      this.pendingRoomToGroupRequests.set(requestId, { resolve, reject, timer });
      this.rawSend({ type: "room-convert-to-group", name, requestId });
    });
  }

  /**
   * What the iPhone's screen broadcast extension needs to join `room` as
   * another device of this same person: a token the server signs for this
   * session (see the API's "screen-companion-token"), plus this session's
   * own login token and name for the extension's "register". Rejects when
   * the server refuses (not in the room, no permission to share, banned).
   */
  requestScreenCompanion(room: string): Promise<{ companionToken: string; loginToken: string | null; name: string }> {
    return new Promise((resolve, reject) => {
      if (this.state.room !== room || !this.state.name) {
        reject(new Error("not-in-room"));
        return;
      }
      const name = this.state.name;
      const loginToken = this.desiredToken ?? null;
      const requestId = Math.random().toString(36).slice(2, 11);
      const timer = setTimeout(() => {
        this.pendingScreenCompanionRequests.delete(requestId);
        reject(new Error("timeout"));
      }, 7000);
      this.pendingScreenCompanionRequests.set(requestId, {
        resolve: (companionToken) => resolve({ companionToken, loginToken, name }),
        reject,
        timer,
      });
      this.rawSend({ type: "screen-companion-token", room, requestId });
    });
  }

  createObsToken(room: string, target = ""): Promise<string> {
    return new Promise((resolve, reject) => {
      const requestId = Math.random().toString(36).slice(2, 11);
      const timer = setTimeout(() => {
        this.pendingObsTokenRequests.delete(requestId);
        reject(new Error(translate("signalingClient.timedOutWhileGeneratingTheBroadcast")));
      }, 7000);

      this.pendingObsTokenRequests.set(requestId, { resolve, reject, timer });
      this.rawSend({
        type: "obs-token-create",
        room,
        target,
        requestId,
      });
    });
  }

  joinRoom(
    room: string,
    isObsSource = false,
    obsToken?: string | null,
    obsTarget?: string | null
  ) {
    this.unpark(); // HOTFIX socket-limit
    this.desiredRoom = room;
    this.isObsSourceJoin = isObsSource;
    this.obsSourceToken = obsToken ?? null;
    this.obsTarget = obsTarget ?? null;
    this.joinRetryCount = 0;
    this.joinStartedAt = Date.now();
    this.refusedJoin = null;
    this.clearedRefusal = null;
    // Whoever is calling this is trying again on purpose, and the most likely
    // thing they changed since the last attempt is the extension that blocked
    // the script — so the cached "it is blocked" verdict must not survive
    // into the retry.
    resetCaptchaScriptCache();
    this.setState({
      joinError: null,
      joinErrorKind: null,
    });
    if (this.state.name) void this.performJoin(room);
  }

  /**
   * The peer list to adopt from a room-state.
   *
   * A *fresh* join — first arrival, or a switch to a different room — takes
   * the server's list verbatim: there is nothing to carry over, and anything
   * we still held belongs to a room we just left.
   *
   * A *rejoin* into the room we were already in is the interesting one, and
   * it is where a server restart lands. The list that comes back is
   * everybody who has reconnected so far, which moments after a restart is
   * close to nobody — while the peers it omits are still on screen and still
   * audible, because their WebRTC connections never dropped. So they are kept
   * and marked provisional, and the timer below decides which of them were
   * genuinely gone. See PEER_RESETTLE_MS.
   */
  private peersForRoomState(room: string, serverPeers: PeerInfo[]): PeerInfo[] {
    this.clearResettleTimer();
    const rejoining = this.state.room === room && this.state.peers.length > 0;
    if (!rejoining) {
      this.provisionalPeerIds.clear();
      return serverPeers;
    }
    const announced = new Set(serverPeers.map((p) => p.id));
    const carried = this.state.peers.filter((p) => !announced.has(p.id));
    this.provisionalPeerIds = new Set(carried.map((p) => p.id));
    if (this.provisionalPeerIds.size === 0) return serverPeers;
    this.resettleTimer = setTimeout(() => {
      this.resettleTimer = null;
      // The room may have changed while this was pending — pruning then would
      // be deciding the fate of peers in a room nobody is looking at.
      if (this.state.room !== room) {
        this.provisionalPeerIds.clear();
        return;
      }
      const stale = this.provisionalPeerIds;
      this.provisionalPeerIds = new Set();
      if (stale.size === 0) return;
      this.setState({ peers: this.state.peers.filter((p) => !stale.has(p.id)) });
      // A wholesale change to the peer list decided by this client rather than
      // announced by the server, which is the one case nothing downstream
      // would otherwise hear about — there is no "peer-left" for somebody the
      // server forgot across its own restart. Re-firing the room-joined
      // listeners is how that reconciliation already works: useRoomMedia tears
      // down the connections of anyone now missing (on its own further grace,
      // re-checked against the room as it is *then*), and the other two
      // subscribers simply re-assert state they had already asserted.
      //
      // Without this the list would be right and the media wrong: a peer who
      // genuinely left during the restart would vanish from the participants
      // while their tile and PeerConnection lingered as a ghost, which is the
      // exact failure useRoomMedia's prune exists to prevent.
      this.roomJoinedListeners.forEach((l) => l());
    }, PEER_RESETTLE_MS);
    // Server first, so anybody it did mention keeps its authoritative entry.
    return [...serverPeers, ...carried];
  }

  private clearResettleTimer() {
    if (this.resettleTimer === null) return;
    clearTimeout(this.resettleTimer);
    this.resettleTimer = null;
  }

  /**
   * Records (or clears) the fact that this browser passed the captcha, in
   * memory and on disk together so the two can never drift.
   */
  private markCaptchaVerified(at: number | null = Date.now()) {
    this.captchaVerifiedAt = at;
    writeStoredCaptchaVerifiedAt(at);
  }

  // Whose pass this client would be holding — see captchaPass.ts's owner.
  private captchaPassOwner(): string {
    return this.state.account?.username ?? "guest";
  }

  /**
   * Keeps the pass a "registered" or "room-state" carried (fast-join-check),
   * and reports whether this client is now living by passes. While it is, the
   * old self-kept window stays empty: that clock restarted on every join while
   * the server's did not, which is what sent joins out without a token the
   * server had already stopped excusing.
   */
  private takeCaptchaPass(msg: Record<string, unknown>): boolean {
    if (typeof msg.captchaPass === "string" && typeof msg.captchaPassTtl === "number") {
      writeCaptchaPass(msg.captchaPass, msg.captchaPassTtl, this.captchaPassOwner());
    }
    if (readCaptchaPass() === null) return false;
    this.markCaptchaVerified(null);
    return true;
  }

  // Fetches a fresh captcha token (single-use — see lib/turnstile.ts) and
  // sends the actual "join". Split out from joinRoom() so both the public
  // entry point and the "captcha-required" retry path (see handleMessage) go
  // through the exact same token-fetch-then-send flow.
  //
  // Note that the await below can now last as long as a *person* does: if
  // Cloudflare decides this join needs a challenge, getCaptchaToken puts one
  // on screen and resolves only once it is solved. That is fine here — the UI
  // is already showing "Entrando..." and the challenge is on top of it — but
  // it is why nothing in this method treats slowness as failure.
  /** Whether the next join needs no captcha, as far as this browser knows. */
  private captchaSettled(): boolean {
    return (
      readCaptchaPass() !== null ||
      (this.captchaVerifiedAt !== null && Date.now() - this.captchaVerifiedAt < CAPTCHA_REVERIFY_INTERVAL_MS)
    );
  }

  private async performJoin(room: string, confirmDevice = false) {
    // Verified recently (see room-state above) — the server remembers this
    // address passed too (see its captchaVerifiedIps) and won't ask again
    // within the same window, so skip minting a token it will just ignore.
    // Worth skipping rather than minting-and-discarding: it is a round trip to
    // Cloudflare in front of a join, and on an unlucky one, a challenge.
    // OBS sources also bypass captcha completely so no challenge appears on stream.
    const isObs = Boolean(this.isObsSourceJoin || isObsClient());
    // fast-join-check: a pass the server signed is its own word on this, so
    // it wins over the self-kept window whenever there is one.
    const captchaPass = isObs ? null : readCaptchaPass();
    const stillFresh = this.captchaSettled();
    const turnstileToken = isObs || stillFresh ? null : await getCaptchaToken("join_room");
    if (!isObs) {
      if (captchaPass !== null) trackFastJoinEvent("join_captcha_pass");
      else if (!stillFresh) trackFastJoinEvent("join_captcha_mint");
    }
    // Bail if the desired room or our identity changed while the token
    // fetch was in flight (room switch, logout, disconnect) — sending a
    // stale join here would either land in the wrong room or get rejected
    // anyway since the socket/name it was meant for is gone.
    if (this.desiredRoom !== room || !this.state.name) return;
    this.lastJoinSentToken = turnstileToken !== null;
    // `turnstileToken` rather than the old `captchaToken` field: that one used
    // to carry a reCAPTCHA token, and the server has to be able to tell the
    // two apart to keep a tab that was open across the migration working.
    // True either because the person just answered the question, or because
    // this tab answered it for this room earlier and is only here again
    // through a reconnect (see confirmedDeviceRooms). Never true by default:
    // the server asks once per join, so sending it unprompted would silently
    // skip a question that exists precisely to be surprising.
    const confirmed = confirmDevice || this.confirmedDeviceRooms.has(room);
    this.rawSend({
      type: "join",
      room,
      turnstileToken,
      ...(captchaPass !== null ? { captchaPass } : {}),
      confirmDevice: confirmed,
      streamerMode: this.streamerMode,
      ...(this.movePasses.has(room) ? { movePass: this.movePasses.get(room) } : {}),
      ...(this.isObsSourceJoin
        ? {
            isObsSource: true,
            obsToken: this.obsSourceToken,
            obsTarget: this.obsTarget,
          }
        : {}),
    });
  }

  /**
   * Answers "yes, let me in anyway" to the other-device question.
   *
   * Nothing is disconnected by this: the devices already in the room stay
   * exactly as they are, and this one joins alongside them. Everyone's name
   * picks up a "(1)"/"(2)" the moment there is more than one to tell apart —
   * see lib/displayName.ts.
   */
  confirmDeviceJoin() {
    const room = this.desiredRoom;
    if (!room || !this.state.deviceConflict) return;
    // Remembered before the join rather than after it lands: the reconnect
    // this protects against can happen during the join itself.
    this.confirmedDeviceRooms.add(room);
    writeConfirmedDeviceRooms(this.confirmedDeviceRooms);
    this.setState({ deviceConflict: null });
    this.joinRetryCount = 0;
    void this.performJoin(room, true);
  }

  /**
   * Answers "no". The join genuinely has not happened, so this becomes an
   * ordinary join error with the retry screen behind it — dropping the
   * question into a room that never loads would be worse than saying so.
   */
  dismissDeviceJoin() {
    // Saying no also withdraws any earlier yes for this room — otherwise a
    // later attempt would walk straight past the question on the strength of
    // a decision that was just reversed.
    if (this.desiredRoom) {
      this.confirmedDeviceRooms.delete(this.desiredRoom);
      writeConfirmedDeviceRooms(this.confirmedDeviceRooms);
    }
    this.desiredRoom = null;
    this.setState({
      deviceConflict: null,
      joinError: translate("signalingClient.youAreStillConnectedToThis"),
      joinErrorKind: "generic",
    });
  }

  /**
   * Now, on the server's clock. Anything that has to agree across machines
   * to the frame — the shared video sources' playback position — measures
   * with this instead of Date.now(), because two browsers whose clocks
   * differ by ten seconds would otherwise each be confidently five seconds
   * off in opposite directions, and no amount of drift correction can see
   * that: every client's own reading is self-consistent.
   */
  serverNow(): number {
    return Date.now() + this.clockOffsetMs;
  }

  // A short burst on connect (the first samples are the noisiest — the
  // socket has just opened) and a slow trickle afterwards, so a laptop that
  // slept through an NTP correction re-converges on its own.
  private startClockSync() {
    if (this.clockSyncTimer) clearInterval(this.clockSyncTimer);
    this.clockSampleRttMs = Number.POSITIVE_INFINITY;
    const sample = () => this.rawSend({ type: "time-sync", t0: Date.now() });
    sample();
    setTimeout(sample, 400);
    setTimeout(sample, 1200);
    this.clockSyncTimer = setInterval(sample, 30_000);
  }

  leaveRoom() {
    // A move's pass is for staying in that call through reconnects, not for
    // walking back in after hanging up (see movePasses).
    if (this.desiredRoom) this.movePasses.delete(this.desiredRoom);
    this.desiredRoom = null;
    this.droppedAt = null;
    this.refusedJoin = null;
    this.clearedRefusal = null;
    this.isObsSourceJoin = false;
    this.obsSourceToken = null;
    this.obsTarget = null;
    this.rawSend({ type: "leave" });
    this.clearAllTyping();
    // Nothing left to resettle: the peers it was holding open belong to the
    // room being left.
    this.clearResettleTimer();
    this.provisionalPeerIds.clear();
    this.setState({
      room: null,
      // Both are room-scoped, exactly as the server's ClientInfo.deviceNo is:
      // carrying either into the next room would label somebody against a set
      // of devices that is no longer there.
      selfDevice: null,
      deviceConflict: null,
      peers: [],
      chatMessages: [],
      videoSources: [],
      music: null,
      joinError: null,
      joinErrorKind: null,
      // The room's rules leave with the room — carrying them into the next
      // one would gate the wrong controls until its "room-state" lands.
      roomCreated: false,
      roomOwnerId: null,
      roomAdmins: [],
      roomBans: [],
      roomMemberLimit: null,
      roomCaptureProtected: false,
      roomCaptureWatermark: true,
      roomSilenced: [],
      roomPermissions: { ...DEFAULT_ROOM_PERMISSIONS },
      myRoomPermissions: null,
      roomLocation: null,
      roomDescription: "",
      roomCategory: null,
      roomTheme: undefined,
      permissionDenied: null,
      receivedCameraEffect: null,
      roomConverted: null,
    });
  }

  // Room management, from the "Gerenciar sala" panel (see WatchRoom). All
  // three are owner/admin-only, and all three are enforced server-side —
  // nothing here is trusted, and the answer comes back as a "room-settings"
  // broadcast rather than a local edit, so every client agrees on the room's
  // rules at the same moment.
  //
  // One switch at a time: the server merges what it's given over what's
  // already set, so sending the whole map would let two managers toggling
  // different switches at once clobber each other.
  setRoomPermission(key: RoomPermissionKey, allowed: boolean) {
    this.rawSend({ type: "room-permissions-set", permissions: { [key]: allowed } });
  }

  // `userId` is the stable id (PeerInfo.userId), not a connection id — the
  // person stays an admin across their reconnects, which is the whole point.
  // Only the room's owner may call these; an admin sending one is ignored.
  addRoomAdmin(userId: string) {
    this.rawSend({ type: "room-admin-add", userId });
  }

  removeRoomAdmin(userId: string) {
    this.rawSend({ type: "room-admin-remove", userId });
  }

  // Pins the room somewhere on the world map, or takes it off it entirely
  // with null. Owner/admin only, enforced server-side.
  setRoomLocation(location: RoomLocation | null) {
    this.rawSend({ type: "room-location-set", location });
  }

  // The room's blurb and category. Each field is sent only when it's the one
  // being changed — the server leaves an absent field alone, so the
  // description input saving as you type can't wipe the category and vice
  // versa. Owner/admin only, enforced server-side.
  setRoomInfo(info: { description?: string; category?: string | null }) {
    this.rawSend({ type: "room-info-set", ...info });
  }

  // Repaints the room for everybody in it, or hands it back to whatever each
  // person is wearing with null.
  //
  // Pro Max only, and subject to the room's own `theme` switch — both enforced
  // server-side (see the "room-theme-set" handler), which is why nothing here
  // checks either. Only the id travels: the palette lives in one row, so an
  // author editing their theme reaches this room on its next load.
  setRoomTheme(themeId: string | null) {
    this.rawSend({ type: "room-theme-set", theme: themeId });
  }

  // The same notice, raised here: something that runs only in this browser
  // (a recording, a transcript) was stopped because the room turned its
  // switch off — there is no server refusal to carry it.
  notifyPermissionDenied(permission: RoomPermissionKey, message: string) {
    this.setState({
      permissionDenied: { permission, message },
      permissionDeniedSeq: this.state.permissionDeniedSeq + 1,
    });
  }

  // Dismisses the "this room doesn't allow that" notice — a one-shot warning,
  // same as chatBlockedMessage.
  clearPermissionDenied() {
    if (!this.state.permissionDenied) return;
    this.setState({ permissionDenied: null });
  }

  // Dismisses the guest broadcast-limit dialog. Only the notice goes away —
  // the limit itself is the server's and is still there on the next try.
  clearGuestBroadcastLimit() {
    if (!this.state.guestBroadcastLimit) return;
    this.setState({ guestBroadcastLimit: null });
  }

  // Adds a video source to the room. The URL is parsed server-side (the
  // client's own parse* helpers only exist to reject
  // an obviously bad paste before it travels), and the server answers with a
  // broadcast that reaches this client like any other.
  addVideoSource(kind: VideoSourceKind, url: string, controlMode: "owner" | "anyone") {
    this.rawSend({ type: "video-source-add", kind, url, controlMode });
  }

  removeVideoSource(id: string) {
    this.rawSend({ type: "video-source-remove", id });
  }

  // Only whoever added it may change this, and only an account may ask for
  // "owner" — both enforced server-side (see allowedControlMode there).
  // Room moderation, from the member menu (see MemberActionsModal). All three
  // are owner/admin-only and enforced server-side — kicking and banning by
  // isRoomManager, lifting a ban by the owner alone.
  kickMember(userId: string) {
    this.rawSend({ type: "room-kick", userId });
  }

  banMember(userId: string) {
    this.rawSend({ type: "room-ban", userId });
  }

  // Turns somebody's mic off until a manager lets them turn it back on — the
  // room's managers, and in a group whoever has "muteMembers". Enforced
  // server-side; answered with "room-settings" like the rest.
  // Puts an effect on somebody's camera, or takes off the one this person put.
  // The plan and whether they accept it are the server's to say ("camera-effect-result").
  sendCameraEffect(userId: string, effect: SentCameraEffect | null, giftId: string | null = null) {
    this.rawSend({ type: "camera-effect-send", userId, effect, ...(giftId ? { giftId } : {}) });
  }

  clearReceivedCameraEffect() {
    this.setState({ receivedCameraEffect: null });
  }

  setMemberSilenced(userId: string, silenced: boolean) {
    this.rawSend({ type: "room-silence", userId, silenced });
  }

  // Moves somebody in one of the group's calls to another of its voice rooms,
  // past its "Conectar" if need be. "moveMembers" only, enforced server-side.
  moveGroupMember(groupId: string, userId: string, channelId: string) {
    this.rawSend({ type: "group-move-member", groupId, userId, channelId });
  }

  unbanMember(userId: string) {
    this.rawSend({ type: "room-unban", userId });
  }

  // Asked for rather than pushed on join: most managers never open the list,
  // and it is the one piece of room state that is not everybody's business.
  requestRoomBans() {
    this.rawSend({ type: "room-bans" });
  }

  // null lifts the limit. Owner/admins only, enforced server-side, and the
  // value is clamped there too (see normalizeMemberLimit).
  setRoomMemberLimit(limit: number | null) {
    this.rawSend({ type: "room-member-limit", limit });
  }

  // Owner/admins only, and only from the desktop app — both enforced
  // server-side (see its "room-capture-protection").
  setRoomCaptureProtection(settings: { enabled?: boolean; watermark?: boolean }) {
    this.rawSend({ type: "room-capture-protection", ...settings });
  }

  setVideoSourceControlMode(id: string, controlMode: "owner" | "anyone") {
    this.rawSend({ type: "video-source-control-mode", id, controlMode });
  }

  // The room's music. Setting replaces whatever was playing — there is only
  // one — and all three are refused server-side for anyone who isn't a room
  // manager with a real account, so the UI gating these is a courtesy rather
  // than the rule.
  setMusicSource(kind: MusicSourceKind, url: string, controlMode: MusicControlMode) {
    this.rawSend({ type: "music-set", kind, url, controlMode });
  }

  // Pondo música a partir de uma lista de faixas, que é o que uma importação
  // do Spotify produz (ver lib/musicImportApi.ts). Mesmos dois portões do
  // setMusicSource: isto substitui a trilha da sala.
  setMusicQueue(tracks: { videoId: string; title?: string }[], controlMode: MusicControlMode) {
    this.rawSend({ type: "music-set-queue", tracks, controlMode });
  }

  // O primeiro cliente cujo player listou a playlist do YouTube entrega os
  // ids, e a sala passa a tocar a própria fila com as mesmas músicas, no mesmo
  // lugar. Só é aceito enquanto a fila está vazia (ver o servidor).
  importMusicPlaylist(id: string, tracks: { videoId: string; title?: string }[]) {
    this.rawSend({ type: "music-queue-import", id, tracks });
  }

  /** Um link colado, ou faixas já resolvidas, no fim da fila. */
  addMusicToQueue(input: { url?: string; title?: string; tracks?: { videoId: string; title?: string }[] }) {
    this.rawSend({ type: "music-queue-add", ...input });
  }

  removeMusicFromQueue(trackId: string) {
    this.rawSend({ type: "music-queue-remove", trackId });
  }

  /** Arrastar: `index` é a posição na ordem que a pessoa está vendo. */
  moveMusicInQueue(trackId: string, index: number) {
    this.rawSend({ type: "music-queue-move", trackId, index });
  }

  playMusicTrack(id: string, trackId: string) {
    this.rawSend({ type: "music-queue-play", id, trackId });
  }

  setMusicShuffle(on: boolean) {
    this.rawSend({ type: "music-queue-shuffle", on });
  }

  // Changed on the music already playing, so handing the decks over doesn't
  // mean taking the track off and starting it again.
  setMusicControlMode(controlMode: MusicControlMode) {
    this.rawSend({ type: "music-control-mode", controlMode });
  }

  clearMusicSource() {
    this.rawSend({ type: "music-clear" });
  }

  setMusicState(
    id: string,
    playing: boolean,
    positionSeconds: number,
    playbackRate: number,
    playlistIndex?: number
  ) {
    this.rawSend({
      type: "music-state",
      id,
      playing,
      positionSeconds,
      playbackRate,
      ...(typeof playlistIndex === "number" ? { playlistIndex } : {}),
    });
  }

  // Play/pause/seek performed locally, pushed so everyone else's player
  // follows. Position is where the local player actually is, in seconds.
  setVideoSourceState(
    id: string,
    playing: boolean,
    positionSeconds: number,
    playbackRate: number,
    playlistIndex?: number
  ) {
    this.rawSend({
      type: "video-source-state",
      id,
      playing,
      positionSeconds,
      playbackRate,
      ...(typeof playlistIndex === "number" ? { playlistIndex } : {}),
    });
  }

  // Per-channel, and merged with whatever the other channel last reported:
  // screen and camera are two independent useBroadcastChannel instances in
  // useRoomMedia, each of which only knows its own state, but the server
  // wants both at once (plus the rolled-up boolean everything else reads).
  // Merging here is what lets each caller pass just its own half.
  // The two capture channels, plus every local file currently going out (see
  // lib/localMediaSource.ts). Merged into the remembered state rather than
  // overwritten, so re-announcing one — which happens whenever a file is
  // paused, seeked or advances a track — never drops another's answer.
  setSharing(sources: {
    screen?: boolean;
    camera?: boolean;
    files?: Omit<SharedFile, "updatedAt">[];
    // The camera is going out through "Efeitos de câmera" (see
    // lib/cameraEffects). Only the admin panel reads it, to filter on it.
    cameraEffects?: boolean;
    // The camera is a phone's ("Celular como câmera", lib/phoneCamera).
    // Same: only the admin panel reads it.
    phoneCamera?: boolean;
    // How many screens / cameras are going out at once (extra screens, the
    // second camera). Same: only the admin panel reads them.
    screens?: number;
    cameras?: number;
  }) {
    if (sources.screen !== undefined) this.sharingSources.screen = sources.screen;
    if (sources.camera !== undefined) this.sharingSources.camera = sources.camera;
    if (sources.files !== undefined) this.sharingSources.files = sources.files;
    if (sources.cameraEffects !== undefined) this.sharingSources.cameraEffects = sources.cameraEffects;
    if (sources.phoneCamera !== undefined) this.sharingSources.phoneCamera = sources.phoneCamera;
    if (sources.screens !== undefined) this.sharingSources.screens = sources.screens;
    if (sources.cameras !== undefined) this.sharingSources.cameras = sources.cameras;
    const { screen, camera, files, cameraEffects, phoneCamera, screens, cameras } = this.sharingSources;
    if (screen !== this.state.selfScreen || camera !== this.state.selfCamera) {
      this.setState({ selfScreen: screen, selfCamera: camera });
    }
    this.rawSend({
      type: "sharing",
      // The rolled-up "is this person transmitting anything" every older
      // reader keys off — files count towards it like any other channel.
      sharing: screen || camera || files.length > 0,
      screen,
      camera,
      files,
      cameraEffects: camera && cameraEffects,
      phoneCamera: camera && phoneCamera,
      screens: screen ? screens : 0,
      cameras: camera ? cameras : 0,
    });
  }

  setMic(mic: boolean) {
    this.micOn = mic;
    this.rawSend({ type: "mic", mic });
  }

  /** Whether this client last told the room its mic is on (see setMic). */
  isMicAnnounced(): boolean {
    return this.micOn;
  }

  // After a reconnect that took over this client's session, the room is still
  // showing what it was sharing before the drop (see the server's CarriedPeerState).
  // The channels re-announce what is on, and only this can correct something that
  // was turned off while the socket was down, when the message could not be sent.
  private reassertOwnState() {
    this.setSharing({});
    this.setMic(this.micOn);
  }

  // "Silenciar microfones". Announced rather than kept to ourselves so the
  // room's participant list can show it — see PeerInfo.micsMuted.
  setMicsMuted(muted: boolean) {
    this.rawSend({ type: "mics-muted", muted });
  }

  // "Girar/inverter" for everyone watching one of my transmissions (see
  // PeerInfo.orientations). A quarter turn of 0 with no flips means "as it
  // comes", and clears the channel's entry on the server.
  setTileOrientation(
    channel: string,
    orientation: { rotation: number; flipX: boolean; flipY: boolean }
  ) {
    this.rawSend({ type: "tile-orientation", channel, ...orientation });
  }

  /**
   * The ad gate is done with (see lib/broadcastAdGate.ts).
   *
   * `partnerId` is the ad that was watched, and the server checks it; "pro"
   * carries none, and the server re-reads the account instead. Either way the
   * broadcast only actually resumes when "broadcast-ad-gate-cleared" comes
   * back — nothing here changes the local state on its own.
   */
  /**
   * The iPhone's screen broadcast was paused for an ad (lib/iosScreenBroadcast.ts).
   *
   * The pause is on the broadcast's own connection, a separate process that
   * has no screen to show the popup on — so the popup is put up here, exactly
   * as for a pause of this connection, and what it answers is handed to
   * `relay`, which passes it to the broadcast to send as its own.
   */
  showRelayedBroadcastAdGate(
    gate: { totalSeconds: number; firstHours: number; intervalHours: number },
    relay: (msg: Record<string, unknown>) => void
  ) {
    this.adGateRelay = relay;
    this.setState({
      broadcastAdGate: gate,
      broadcastGateHours: { firstHours: gate.firstHours, intervalHours: gate.intervalHours },
    });
  }

  /** The relayed gate is over (the broadcast resumed, or ended). */
  clearRelayedBroadcastAdGate() {
    if (!this.adGateRelay) return;
    this.adGateRelay = null;
    this.setState({ broadcastAdGate: null });
  }

  /** Where the gate popup's answers go: this connection, or the iPhone's broadcast. */
  private sendAdGateAnswer(msg: Record<string, unknown>) {
    if (this.adGateRelay) this.adGateRelay(msg);
    else this.rawSend(msg);
  }

  clearBroadcastAdGate(
    reason: "ad" | "pro",
    partnerId?: string | null,
    // Whether the video reached its own end, as opposed to being left behind
    // at the minute mark (see MAX_GATE_SECONDS). Nothing about the broadcast
    // turns on it — both let it resume — it is the advertiser's number: a
    // completion and a minute of a three-minute video are different facts
    // about the ad, and only they can act on the difference.
    watchedFully = false
  ) {
    this.sendAdGateAnswer({
      type: "ad-gate-cleared",
      reason,
      partnerId: partnerId ?? null,
      watchedFully,
    });
  }

  /** We had no ad to show them, so let the broadcast through. */
  reportBroadcastAdGateNoAd() {
    this.sendAdGateAnswer({ type: "ad-gate-no-ad" });
  }

  /** "Assinar Pro" pressed in the gate's popup — counted, nothing else. */
  reportBroadcastAdGateProClick() {
    this.sendAdGateAnswer({ type: "ad-gate-pro-click" });
  }

  // Called by ChatPanel.tsx's own idle timer, not on every keystroke — see
  // its doc comment for when true/false actually get sent.
  setTyping(typing: boolean) {
    this.rawSend({ type: "typing", typing });
  }

  setStreamerMode(enabled: boolean) {
    this.streamerMode = enabled;
    this.rawSend({ type: "streamer-mode", enabled });
  }

  sendSignal(to: string, data: unknown) {
    this.rawSend({ type: "signal", to, data });
  }

  sendChatMessage(text: string, replyTo?: ChatReplyTo | null) {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.setState({ chatBlockedMessage: null });
    this.rawSend({ type: "chat", text: trimmed, replyTo: replyTo ?? undefined });
  }

  // A room manager taking someone's message out of the chat — the server
  // checks who may, and answers everyone with "chat-deleted".
  deleteChatMessage(id: string) {
    this.rawSend({ type: "chat-delete", id });
  }

  sendGif(url: string, replyTo?: ChatReplyTo | null) {
    const trimmed = url.trim();
    if (!trimmed) return;
    this.rawSend({ type: "chat", kind: "gif", url: trimmed, replyTo: replyTo ?? undefined });
  }

  // Real engagement signals for the admin panel's live announcement stats
  // (see server/signaling.ts's announcementStats) — AnnouncementBanner.tsx
  // is the only caller, and only for whatever announcement it's actually
  // displaying right now.
  reportAnnouncementView(id: string) {
    this.rawSend({ type: "announcement-view", id });
  }

  reportAnnouncementButtonClick(id: string) {
    this.rawSend({ type: "announcement-button-click", id });
  }

  reportAnnouncementXClick(id: string) {
    this.rawSend({ type: "announcement-x-click", id });
  }

  // Counters for the admin panel's event promo list (see the API's
  // eventPromoStore.ts) — EventPromoWidget.tsx is the only caller.
  reportEventPromoStat(id: string, kind: "view" | "click" | "dismiss") {
    this.rawSend({ type: "event-promo-stat", id, kind });
  }

  // Same reasoning as the announcement-* reporters above, for the sidebar
  // partner-ad slot — see PartnerCard.tsx.
  //
  // One per *serve*: the slot refills every few minutes, and each refill that
  // lands on this ad is another impression.
  reportPartnerView(id: string) {
    this.rawSend({ type: "partner-view", id });
  }

  // One per (tab x ad), which is what "views" counted before the slot started
  // rotating. Deliberately a separate message rather than a flag on the one
  // above, so the server keeps two independent counters instead of having to
  // infer which kind of event it just received.
  //
  // Worth being precise about what it measures, because the old name was
  // misleading: this is reach per session, not per person. The same visitor
  // reloading the page, opening a second tab, or moving to another room sends
  // it again. Counting people is a question only the server can answer.
  reportPartnerSessionView(id: string) {
    this.rawSend({ type: "partner-session-view", id });
  }

  // `source` splits the counter by which copy of the CTA was clicked — the
  // sidebar card's or the reward-video popup's (see the server's
  // "partner-click" case). Defaults to the card, which is the button that
  // existed before the popup had one.
  /**
   * The ad's own button was pressed. `source` is which of the three places it
   * was pressed in — the sidebar card, the reward-video popup, or the ad
   * gate — and the API keeps three counters, because they are three
   * different states of mind and a single total could never be split back
   * apart afterwards.
   */
  reportPartnerClick(id: string, source: "card" | "video" | "gate" = "card") {
    this.rawSend({ type: "partner-click", id, source });
  }

  /** The ad gate put this ad in front of somebody. */
  reportPartnerGateImpression(id: string) {
    this.rawSend({ type: "partner-gate-impression", id });
  }

  // Watch-to-earn funnel (see PartnerRewardModal.tsx) — sent once when the
  // popup opens, and once more only if the video is watched through to a
  // genuine `ended` (not on every "Receber Recompensa" click — the modal
  // sends this the moment the button unlocks, whether or not it's ever
  // pressed, since watching it fully and claiming it are different things
  // the admin panel wants to see separately).
  reportPartnerRewardVideoOpen(id: string) {
    this.rawSend({ type: "partner-reward-video-open", id });
  }

  reportPartnerRewardVideoCompleted(id: string) {
    this.rawSend({ type: "partner-reward-video-completed", id });
  }

  // Sent when a visitor minimizes the left sidebar (participants/ad),
  // transforming the ad into a sponsored media tile in the stream grid.
  reportPartnerMinimize(id: string) {
    this.rawSend({ type: "partner-minimize", id });
  }
}

export const signalingClient = new SignalingClient();

// --- a door for the console, in development only ---------------------------
//
// Some of what this app does is only reachable by the server deciding it has
// happened. The ad gate pausing a broadcast is the clearest case: looking at
// that popup otherwise means broadcasting for six hours, which is not a way
// to check a margin.
//
// So this feeds the real message into the real handler — not a second code
// path that renders something popup-shaped. Everything downstream (the tracks
// going black, the room being told, the sound, the ✕) behaves exactly as it
// does in production, which is the only reason it is worth having.
//
// Dead code in a production build: Next inlines `process.env.NODE_ENV`, so
// the whole block folds away rather than shipping a way to fake server
// messages to every visitor.
//
// Its own global, never `window.golive`: that name is the shell bridge, and
// isDesktopApp() is nothing more than "it exists". Planting the door there
// made every browser under `next dev` read as the desktop app, threw on the
// Electron preload's read-only copy, and could replace the Android one.
if (process.env.NODE_ENV === "development" && typeof window !== "undefined") {
  (window as unknown as { __goliveDev: unknown }).__goliveDev = {
    signaling: signalingClient,
    /**
     * Opens the ad gate's popup as if the server had just paused us.
     *
     * The real pause also blanks what is going out and tells the room; this
     * only does the half this browser owns, so the tiles other people see
     * stay as they were. Start a share first if you want to watch the local
     * preview go black too.
     */
    adGate(totalSeconds = 6 * 3600, firstHours = 6, intervalHours = 2) {
      (signalingClient as unknown as {
        handleMessage(msg: Record<string, unknown>): void;
      }).handleMessage({ type: "broadcast-ad-gate", totalSeconds, firstHours, intervalHours });
    },
    /** Closes it the way a cleared gate does. */
    clearAdGate() {
      (signalingClient as unknown as {
        handleMessage(msg: Record<string, unknown>): void;
      }).handleMessage({ type: "broadcast-ad-gate-cleared" });
    },
  };
}
