"use client";

import { useAuth } from "@/lib/AuthContext";
import { hasClaimedPartnerReward, type PartnerCardData } from "@/lib/partner";

// Which partner ads a Pro subscriber is shown, in one place.
//
// Pro already takes the ad networks and the broadcast ad gate away (the
// `no_ads` entitlement, see lib/useAdsAllowed and BroadcastAdGateModal); the
// partner ads stayed, because they are also where points come from. This
// lets the subscriber decide: every ad (the default, and what everybody else
// has), only the ones that still pay them points, or none at all.
//
// Saved on the account (PATCH /account/profile), so it follows them to every
// device and into the apps. The setting lives on /me ("Gerenciar conta").

/** The feature's key in the admin panel. Target: user. */
export const PARTNER_ADS_MODE_FEATURE = "hide-partner-ads";

/** The card's own way into the setting (see PartnerAdsSettingsButton). Target: user. */
export const PARTNER_ADS_CARD_FEATURE = "partner-ads-card-settings";

export const PARTNER_ADS_CARD_EVENTS = {
  open: "partner_ads_card_open",
  change: "partner_ads_card_change",
};

/** The id the blue "NOVO" badge is tracked by — the feature's key. */
export const PARTNER_ADS_MODE_BADGE = PARTNER_ADS_MODE_FEATURE;

export type PartnerAdsMode = "always" | "rewards" | "never";

/** In the order the setting lists them. */
export const PARTNER_ADS_MODES: readonly PartnerAdsMode[] = ["never", "rewards", "always"];

/**
 * One event per choice, sent when it is picked. Each has to be registered as a
 * "site event" on the feature in the admin panel or it will not be counted.
 */
export const PARTNER_ADS_MODE_EVENTS: Record<PartnerAdsMode, string> = {
  always: "partner_ads_always",
  rewards: "partner_ads_rewards",
  never: "partner_ads_never",
};

/**
 * The choice in force for whoever is here, or null while it cannot be known
 * yet (the account still loading) — a slot shows its placeholder until then rather than flashing an ad
 * at somebody who turned them off.
 *
 * Only a Pro subscriber ever gets anything but "always": the setting is theirs.
 */
export function usePartnerAdsMode(): PartnerAdsMode | null {
  const { account, loading } = useAuth();
  if (loading) return null;
  if (!account?.features?.includes("no_ads")) return "always";
  return account.partnerAdsMode ?? "always";
}

/** Whether this ad still has points in it for whoever is here. */
export function hasUnclaimedPartnerReward(partner: PartnerCardData | null | undefined): boolean {
  const id = partner?.id;
  if (!id) return false;
  const video = Boolean(partner.rewardPoints && partner.rewardVideoUrl) && !hasClaimedPartnerReward(id, "video");
  const click = Boolean(partner.clickRewardPoints) && !hasClaimedPartnerReward(id, "click");
  return video || click;
}
