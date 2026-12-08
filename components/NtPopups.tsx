"use client";

import type { ComponentType, ReactNode } from "react";
import { NtPopupProvider } from "ntpopups";
import { useResolvedTheme } from "@/lib/useTheme";
import "ntpopups/dist/styles.css";
import { PartnerRewardModal } from "@/components/PartnerRewardModal";
import { PartnerPitchModal } from "@/components/PartnerPitchModal";
import { PartnerAdsSettingsModal } from "@/components/PartnerAdsChoice";
import { StreamEndSummaryModal } from "@/components/StreamEndSummaryModal";
import { AddVideoSourceModal } from "@/components/AddVideoSourceModal";
import { ManageRoomModal } from "@/components/ManageRoomModal";
import { AddMusicSourceModal } from "@/components/AddMusicSourceModal";
import { CameraCustomEffectEditor } from "@/components/CameraCustomEffectEditor";
import { CameraEffectWorkshopPopup } from "@/components/CameraEffectBrowser";
import { MemberActionsModal } from "@/components/MemberActionsModal";
import { CosmeticsStoreDialog } from "@/components/CosmeticsStoreDialog";
import { GiftPlanDialog } from "@/components/GiftPlanDialog";
import { ContentReportDialog } from "@/components/ContentReportDialog";
import { GiftClaimDialog } from "@/components/GiftClaimDialog";
import { PlanUnlockPopup } from "@/components/PlanUnlockGuide";
import { NotSoldInAppNotice } from "@/components/NotSoldInApp";
import { useBuysHere } from "@/lib/storePolicy";
import { ThemeEditorDialog } from "@/components/ThemeEditorDialog";
import { ThemeHubDialog } from "@/components/ThemeHubDialog";
import { RoomThemePicker } from "@/components/RoomThemePicker";
import { ThemePreviewBar } from "@/components/ThemePreviewBar";
import {
  AddGroupDialog,
  CreateGroupDialog,
  GroupInviteDialog,
  GroupLocationDialog,
  GroupSettingsDialog,
  JoinGroupDialog,
} from "@/components/groups/GroupDialogs";
import { ChannelSettingsDialog } from "@/components/groups/ChannelSettingsDialog";
import { CategorySettingsDialog } from "@/components/groups/CategorySettingsDialog";
import { RoomToGroupDialog } from "@/components/RoomToGroup";
import { BotExplorerDialog } from "@/components/bots/BotExplorerDialog";
import { MyEmojisDialog } from "@/components/EmojiManager";
import { AddBotDialog, BotAddLinkInterceptor, InviteDialog } from "@/components/bots/AddBotDialog";

// Popup types this app registers with the library, opened by name through
// `useNtPopups().openPopup(...)`. The cast is because the library types
// `customPopups` as a map of prop-less components; each popup component
// actually receives `closePopup`/`popupstyles`/`data` from the library
// itself, which it can't express here.
/**
 * A popup that sells (or redeems a plan bought elsewhere), as the iOS app shows
 * it: a plain "this is part of Pro" — see lib/storePolicy.ts. Everywhere else,
 * the popup itself.
 */
function notInIOSApp(Popup: ComponentType<Record<string, unknown>>): ComponentType {
  function Gated(props: Record<string, unknown>) {
    // With Apple in-app purchase the iOS app sells again (lib/appleStore.ts).
    const sells = useBuysHere();
    if (sells) return <Popup {...props} />;
    const close = props.closePopup as ((hasAction?: boolean) => void) | undefined;
    return <NotSoldInAppNotice onClose={() => close?.(true)} />;
  }
  return Gated as ComponentType;
}

const customPopups: Record<string, ComponentType> = {
  partner_reward: PartnerRewardModal as ComponentType,
  // "Anuncie aqui também!" — see components/PartnerPitchModal.tsx.
  partner_pitch: notInIOSApp(PartnerPitchModal as ComponentType<Record<string, unknown>>),
  // Which partner ads a Pro subscriber sees, from the ad card itself.
  partner_ads_settings: PartnerAdsSettingsModal as ComponentType,
  // After a long broadcast ends — see lib/useStreamEndSummary.
  stream_summary: StreamEndSummaryModal as ComponentType,
  add_video_source: AddVideoSourceModal as ComponentType,
  manage_room: ManageRoomModal as ComponentType,
  add_music_source: AddMusicSourceModal as ComponentType,
  // "Criar efeito" — see components/CameraCustomEffectEditor.tsx.
  camera_custom_effect: CameraCustomEffectEditor as ComponentType,
  camera_effect_workshop: CameraEffectWorkshopPopup as ComponentType,
  member_actions: MemberActionsModal as ComponentType,
  cosmetics_store: CosmeticsStoreDialog as ComponentType,
  // "Denunciar" a person or a message — see lib/contentReport.ts.
  report: ContentReportDialog as ComponentType,
  gift_plan: notInIOSApp(GiftPlanDialog as ComponentType<Record<string, unknown>>),
  gift_claim: notInIOSApp(GiftClaimDialog as ComponentType<Record<string, unknown>>),
  // What a plan that just arrived unlocked — see components/PlanUnlockGuide.
  plan_unlocks: PlanUnlockPopup as ComponentType,
  theme_editor: ThemeEditorDialog as ComponentType,
  theme_hub: ThemeHubDialog as ComponentType,
  room_theme: RoomThemePicker as ComponentType,
  // Groups — see components/groups/GroupDialogs.tsx.
  add_group: AddGroupDialog as ComponentType,
  create_group: CreateGroupDialog as ComponentType,
  join_group: JoinGroupDialog as ComponentType,
  group_invite: GroupInviteDialog as ComponentType,
  group_settings: GroupSettingsDialog as ComponentType,
  group_location: GroupLocationDialog as ComponentType,
  group_channel: ChannelSettingsDialog as ComponentType,
  group_category: CategorySettingsDialog as ComponentType,
  // An ordinary room becoming a group — see components/RoomToGroup.tsx.
  room_to_group: RoomToGroupDialog as ComponentType,
  // A group's "Explorar bots" — see components/bots/BotExplorerDialog.tsx.
  bot_explorer: BotExplorerDialog as ComponentType,
  // An account's own custom emoji — see EmojiManager.
  my_emojis: MyEmojisDialog as ComponentType,
  // Adding a bot to a group, from any /bots/:id/add link — see AddBotDialog.
  add_bot: AddBotDialog as ComponentType,
  // A group's invite, from any invite link — see InviteDialog.
  join_invite: InviteDialog as ComponentType,
};

// Mounted once in app/layout.tsx, inside AuthProvider — the popups it renders
// (the partner reward video, for one) use the account. It renders nothing at
// all until something opens a popup.
export function NtPopups({ children }: { children: ReactNode }) {
  // The theme the person actually chose, not the OS preference this used to
  // read directly — with a switch in the UI (see lib/theme.ts) those are two
  // different things, and a popup opening in the opposite theme to the page
  // behind it is the most visible place that could go wrong. Still backed by
  // useSyncExternalStore, so the server render has a defined answer ("white")
  // and the client corrects it during hydration rather than after a paint.
  const resolvedTheme = useResolvedTheme();

  return (
    <NtPopupProvider
      language="ptbr"
      theme={resolvedTheme === "dark" ? "dark" : "white"}
      customPopups={customPopups}
    >
      {children}
      {/* A theme being tried on — inside the provider, since its way back
          reopens the dialog it came from. See lib/themeChoice. */}
      <ThemePreviewBar />
      {/* Every link to a bot's add page or a group's invite opens it here
          instead of navigating. */}
      <BotAddLinkInterceptor />
    </NtPopupProvider>
  );
}
