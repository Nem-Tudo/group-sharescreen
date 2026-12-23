"use client";

import { useState, type ReactNode } from "react";
import { MdBlock, MdCheck, MdChatBubbleOutline, MdMic, MdMicOff, MdMouse, MdPersonOutline, MdPersonRemove } from "react-icons/md";
import { FaCrown } from "react-icons/fa";
import { signalingClient } from "@/lib/signalingClient";
import { useSignalingSelector } from "@/lib/useSignalingSelector";
import { selectRoom } from "@/lib/signalingSelectors";
import { isActiveGroupVoiceRoom, useGroupVoiceSession } from "@/lib/groupVoiceSession";
import { trackFeatureEvent, useFeature } from "@/lib/features";
import { NewBadge, markFeatureUsed } from "./NewBadge";
import { CameraEffectForOthersRow } from "./CameraEffectForOthers";
import { DisplayUserName } from "./DisplayUserName";
import { UserAvatar } from "./UserAvatar";
import { VolumeSlider } from "./VolumeSlider";
import type { VerifiedTone } from "@/lib/entitlements";
import { useT } from "@/lib/useI18n";
import {
  REMOTE_CONTROL_EVENTS,
  blockRemoteControl,
  trackRemoteControlEvent,
  unblockRemoteControl,
  useRemoteControlBlocked,
} from "@/lib/remoteControl";

/**
 * "Bloquear pedidos de controle" for an hour or for good, or "Desbloquear" —
 * the same blocks the consent window's "Bloquear" makes. Their requests are
 * then answered as if the switch were off, and nobody is asked.
 */
function RemoteControlBlockRows({
  target,
  className,
  iconClassName,
  onDone,
}: {
  target: { userId: string; name: string | null };
  className: string;
  iconClassName: string;
  onDone: () => void;
}) {
  const t = useT();
  const blocked = useRemoteControlBlocked(target.userId);
  if (blocked) {
    return (
      <button
        type="button"
        onClick={() => {
          unblockRemoteControl(target.userId);
          onDone();
        }}
        className={className}
      >
        <MdMouse className={iconClassName} />
        {t("remoteControl.unblock")}
      </button>
    );
  }
  const block = (length: "hour" | "forever") => {
    blockRemoteControl(target.userId, target.name, length);
    trackRemoteControlEvent(REMOTE_CONTROL_EVENTS.block);
    onDone();
  };
  return (
    <>
      <button type="button" onClick={() => block("hour")} className={className}>
        <MdBlock className={iconClassName} />
        {t("remoteControl.blockHour")}
      </button>
      <button type="button" onClick={() => block("forever")} className={className}>
        <MdBlock className={iconClassName} />
        {t("remoteControl.blockForever")}
      </button>
    </>
  );
}

// Same look as the group's member menu (see GroupMemberActions.tsx) — one
// person opens one kind of menu, wherever they're found, so it never reads as
// two different products bolted together.
const menuItem =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm text-zinc-700 transition hover:bg-zinc-100 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent dark:text-zinc-200 dark:hover:bg-zinc-900";
const dangerItem =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm text-red-600 transition hover:bg-red-500/10 dark:text-red-400";
const menuIcon = "h-4 w-4 shrink-0 opacity-70";

function MenuDivider() {
  return <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />;
}

export type MemberActions = {
  // The stable user id (see the server's stableUserId) — what every room
  // action is addressed to, and what a ban is recorded against. Never the
  // connection id, which is reissued on every reconnect and would ban a
  // socket rather than a person.
  userId: string;
  name: string;
  isGuest?: boolean;
  verified?: VerifiedTone | boolean;
  flags?: readonly string[] | null;
  bot?: boolean;
  nameColor?: string | null;
  avatarUrl?: string | null;
  isOwner?: boolean;
  // What this viewer may do to them, decided by the caller — which is the
  // only place that knows both who is asking and who the room's owner and
  // admins are. Re-checked server-side either way.
  canKick: boolean;
  canBan: boolean;
  /**
   * Whether this viewer may make them an administrator, or stop them being
   * one. The owner alone — an admin who could grow their own ranks is an admin
   * who can outvote the person whose room it is (see the server's
   * "room-admin-add", which ignores anybody else).
   */
  canPromote: boolean;
  /** Whether they already are one, which is what the one button says. */
  isAdmin: boolean;
  /**
   * Whether this viewer may turn their mic off (and let them turn it back
   * on) — the room's managers, and in a group whoever has "muteMembers". See
   * the server's "room-silence".
   */
  canSilence?: boolean;
  /** Whether a manager already turned their mic off — what the button says. */
  silenced?: boolean;
  // Why they cannot, when they cannot. Shown instead of the buttons, because
  // "the menu opened and did nothing" is the worst of the three outcomes.
  blockedReason?: string | null;
  // The everyday actions, offered to whoever opens the menu regardless of
  // whether they run the room — unlike promote/kick/ban below, which are the
  // room's own business. Absent where there is nothing to do (this is your
  // own row, or the caller has nowhere to put a profile/DM).
  onOpenProfile?: () => void;
  onSendMessage?: () => void;
  // "Dar controle do meu PC" (see lib/remoteControl.ts): only when this
  // viewer shares their screen from the app and the remote control
  // experiment is on. The shell asks again in a window of its own.
  onGiveRemoteControl?: () => void;
  // "Bloquear pedidos de controle" (see lib/remoteControl's blocks): only on
  // a computer that can be controlled, about somebody with an account.
  remoteControlBlock?: { userId: string; name: string | null };
  // This listener's own dial for them — never sent anywhere, just how loud
  // they play locally. Omitted where there is no audio to turn down (your own
  // row, or a peer this client isn't receiving audio from).
  volume?: number;
  muted?: boolean;
  onVolumeChange?: (volume: number) => void;
  onToggleMute?: () => void;
};

export type MemberActionsPopupData = MemberActions;

/** The experiment behind "Silenciar microfone" — and the NewBadge's id. */
export const ROOM_ADMIN_MUTE_FEATURE = "room-admin-mute";

// The room's actions for one person. Two shells, one body:
//
//   - on a desktop it is a panel anchored beside the person it is about (see
//     ParticipantRow and ChatPanel, which open it in a Popover). A menu about
//     somebody belongs next to them — a box in the middle of the screen makes
//     you check twice that it is aimed at who you think;
//   - on a phone it is the popup below, because a panel hanging off a row in
//     a 360px column has nowhere to hang, and a sheet is the gesture that
//     platform already uses for exactly this.
//
// Three actions, and they are different things rather than degrees of one:
// kicking ends this visit, banning ends every future one, and promoting hands
// over the room's own controls.
//
// Only the ban asks again, and the rule behind that is worth stating because
// promoting looks like it deserves a confirmation too: the question is not how
// *big* the action is, it is whether the person doing it can take it back.
// A ban can only be lifted by the room's owner, from a panel two screens away.
// An admin is un-made by pressing the same button again.
export function MemberActionsMenu({
  actions: {
    userId,
    name,
    isGuest,
    verified,
    flags,
    bot,
    nameColor,
    avatarUrl,
    isOwner,
    canKick,
    canBan: canBanRoom,
    canPromote: canPromoteRoom,
    isAdmin,
    canSilence: canSilenceRoom = false,
    silenced = false,
    blockedReason,
    onOpenProfile,
    onSendMessage,
    onGiveRemoteControl,
    remoteControlBlock,
    volume,
    muted,
    onVolumeChange,
    onToggleMute,
  },
  onDone,
  // The phone's shell has a title bar of its own with a close button; the
  // anchored one is titled by the row it is pointing at.
  showHeader = false,
}: {
  actions: MemberActions;
  onDone: () => void;
  showHeader?: boolean;
}) {
  const t = useT();
  const [confirmingBan, setConfirmingBan] = useState(false);
  // In a group's voice room, admins and bans are the group's (see the API's
  // syncGroupRoomManagers) and the server refuses both from inside the room —
  // so neither button is offered there. Kicking out of the call still is.
  const room = useSignalingSelector(selectRoom);
  const inGroupRoom = isActiveGroupVoiceRoom(room);
  const canBan = canBanRoom && !inGroupRoom;
  const canPromote = canPromoteRoom && !inGroupRoom;
  // Behind the experiment — see ROOM_ADMIN_MUTE_FEATURE. Counted as an
  // exposure only where the button would actually show.
  const groupSession = useGroupVoiceSession();
  const groupId = inGroupRoom ? groupSession?.groupId ?? null : null;
  const silenceFeature = useFeature(ROOM_ADMIN_MUTE_FEATURE, { room, group: groupId, track: canSilenceRoom });
  const canSilence = canSilenceRoom && silenceFeature.enabled;

  let body: ReactNode;
  if (confirmingBan) {
    body = (
      <div className="flex flex-col gap-2 p-1.5">
        <p className="text-sm text-zinc-700 dark:text-zinc-200">
          {t("memberActionsModal.banningRemoves")} {name} {t("memberActionsModal.fromTheRoomAndStopsThem")}{" "}
          <span className="font-medium">{t("common.bans")}</span> {t("memberActionsModal.tabOfManageRoom")}
        </p>
        <div className="flex justify-end gap-1.5">
          <button
            type="button"
            onClick={() => setConfirmingBan(false)}
            className="cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={() => {
              signalingClient.banMember(userId);
              onDone();
            }}
            className="cursor-pointer rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-red-700"
          >
            {t("common.ban")}
          </button>
        </div>
      </div>
    );
  } else {
    body = (
      <>
        {onOpenProfile && (
          <button
            type="button"
            onClick={() => {
              onOpenProfile();
              onDone();
            }}
            className={menuItem}
          >
            <MdPersonOutline className={menuIcon} />
            {t("common.viewProfile")}
          </button>
        )}
        {onSendMessage && (
          <button
            type="button"
            onClick={() => {
              onSendMessage();
              onDone();
            }}
            className={menuItem}
          >
            <MdChatBubbleOutline className={menuIcon} />
            {t("groups.memberMenu.sendMessage")}
          </button>
        )}
        {onGiveRemoteControl && (
          <button
            type="button"
            onClick={() => {
              onGiveRemoteControl();
              onDone();
            }}
            className={menuItem}
          >
            <MdMouse className={menuIcon} />
            {t("remoteControl.give")}
          </button>
        )}
        {remoteControlBlock && (
          <RemoteControlBlockRows
            target={remoteControlBlock}
            className={menuItem}
            iconClassName={menuIcon}
            onDone={onDone}
          />
        )}

        {onVolumeChange && (
          <>
            <MenuDivider />
            <p className="px-2 pb-0.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              {t("groups.memberMenu.userVolume")}
            </p>
            <div className="px-2 py-1">
              <VolumeSlider
                value={volume ?? 1}
                label={t("common.nameSAudioVolume", { name })}
                onChange={onVolumeChange}
                muted={muted}
                onToggleMute={onToggleMute}
                className="w-full text-zinc-500 dark:text-zinc-400"
              />
            </div>
            {onToggleMute && (
              <button type="button" role="menuitemcheckbox" aria-checked={muted} onClick={onToggleMute} className={menuItem}>
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                    muted ? "border-emerald-500 bg-emerald-500 text-white" : "border-zinc-300 dark:border-zinc-600"
                  }`}
                >
                  {muted && <MdCheck className="h-3 w-3" />}
                </span>
                {t("groups.memberMenu.muteForMe")}
              </button>
            )}
          </>
        )}

        {!isGuest && !bot && (
          <CameraEffectForOthersRow userId={userId} name={name} className={menuItem} iconClassName={menuIcon} />
        )}
        {(canPromote || canSilence || canKick || canBan) && (
          <>
            <MenuDivider />
            {canPromote && (
              <button
                type="button"
                onClick={() => {
                  if (isAdmin) signalingClient.removeRoomAdmin(userId);
                  else signalingClient.addRoomAdmin(userId);
                  onDone();
                }}
                className={menuItem}
              >
                <FaCrown className={`${menuIcon} text-amber-500 opacity-100`} />
                {isAdmin ? t("memberActionsModal.removeAdministrator") : t("memberActionsModal.makeAdministrator")}
              </button>
            )}
            {canSilence && (
              <button
                type="button"
                onClick={() => {
                  signalingClient.setMemberSilenced(userId, !silenced);
                  markFeatureUsed(ROOM_ADMIN_MUTE_FEATURE);
                  trackFeatureEvent(silenced ? "admin_unmute_member" : "admin_mute_member", {
                    room,
                    group: groupId,
                    feature: ROOM_ADMIN_MUTE_FEATURE,
                  });
                  onDone();
                }}
                className={menuItem}
              >
                {silenced ? (
                  <MdMic className={menuIcon} />
                ) : (
                  <MdMicOff className={`${menuIcon} text-red-500 opacity-100`} />
                )}
                {silenced ? t("memberActionsModal.unmuteMicrophone") : t("memberActionsModal.muteMicrophone")}
                <NewBadge id={ROOM_ADMIN_MUTE_FEATURE} className="ml-auto" />
              </button>
            )}
            {canKick && (
              <button
                type="button"
                onClick={() => {
                  signalingClient.kickMember(userId);
                  onDone();
                }}
                className={dangerItem}
              >
                <MdPersonRemove className="h-4 w-4 shrink-0" />
                {t("memberActionsModal.kickFromTheRoom")}
              </button>
            )}
            {canBan && (
              <button type="button" onClick={() => setConfirmingBan(true)} className={dangerItem}>
                <MdBlock className="h-4 w-4 shrink-0" />
                {t("memberActionsModal.banFromTheRoom")}
              </button>
            )}
          </>
        )}

        {blockedReason && <p className="px-2 pt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">{blockedReason}</p>}
      </>
    );
  }

  return (
    <div
      role="menu"
      className="flex w-60 flex-col gap-0.5 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-950"
    >
      <div className="flex min-w-0 items-center gap-2 px-2 pb-1.5 pt-1">
        <UserAvatar src={avatarUrl} name={name} size={28} userId={isGuest ? null : userId} isGuest={isGuest} />
        <DisplayUserName
          name={name}
          isGuest={isGuest}
          verified={verified}
          flags={flags}
          bot={bot}
          color={nameColor}
          className="min-w-0 truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100"
        />
        {isOwner && <FaCrown className="h-3 w-3 shrink-0 text-amber-500" aria-label={t("common.owner")} />}
        {showHeader && (
          <button
            type="button"
            onClick={onDone}
            aria-label={t("common.close")}
            className="-mr-1 ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-lg leading-none opacity-60 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
          >
            ×
          </button>
        )}
      </div>
      {body}
    </div>
  );
}

// The phone's shell — an ntpopups popup, registered as "member_actions" in
// NtPopups.tsx.
export function MemberActionsModal({
  closePopup,
  data,
}: {
  closePopup: (hasAction?: boolean) => void;
  data: MemberActionsPopupData;
}) {
  // `data` is what was true when the popup opened: the library keeps it as is,
  // so the room's new volume never comes back here. Without a copy of its own,
  // the slider snapped back to the opening value on every step of a drag.
  const [volume, setVolume] = useState(data.volume);
  const [muted, setMuted] = useState(Boolean(data.muted));
  const { onVolumeChange, onToggleMute } = data;
  const actions: MemberActions = {
    ...data,
    volume,
    // Silenced by a manager stays muted whatever this listener picks.
    muted: Boolean(data.silenced) || muted,
    onVolumeChange:
      onVolumeChange &&
      ((next) => {
        setVolume(next);
        onVolumeChange(next);
      }),
    onToggleMute:
      onToggleMute &&
      (() => {
        setMuted((current) => !current);
        onToggleMute();
      }),
  };
  return (
    // The menu is a card already: the library's box goes invisible around it
    // (see data-popup-bare in app/globals.css).
    <div data-popup-bare="">
      <MemberActionsMenu actions={actions} onDone={() => closePopup(true)} showHeader />
    </div>
  );
}
