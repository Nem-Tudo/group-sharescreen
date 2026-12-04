"use client";

import { trackFeatureEvent } from "@/lib/features";

// Experiment `share-2k-free` (admin panel, "Features"): sharing in 2K
// (1440p) without a plan. 4K, 120/240 fps and the top bitrates stay paid.
//
// The resolution gate lives only in the client (the API never checks what a
// share is sent at — see the API's entitlements.ts, "name the option in the
// picker, not a video mode the server understands"), so granting it is adding
// `quality_1440p` to the feature list the pickers read. Nothing else changes:
// the picker unlocks the option, and the "lapsed plan" check in WatchRoom
// stops demoting a stored 1440p back to 1080p.
//
// Target `user`, so it reaches guests too when the feature includes them.
export const SHARE_2K_FREE_FEATURE = "share-2k-free";

export const SHARE_2K_FREE_EVENTS = {
  /** Picked 2K in the resolution picker while it was free for them. */
  pick: "share2k_pick",
  /** Started a screen share at 2K while it was free for them. */
  share: "share2k_share",
} as const;

/** The feature list with 2K added, when the experiment grants it. */
export function withFree2k(features: readonly string[], free: boolean): readonly string[] {
  if (!free || features.includes("quality_1440p")) return features;
  return [...features, "quality_1440p"];
}

/** Whether 2K is free *for this person* — on the experiment and not already paying for it. */
export function isFree2k(features: readonly string[], free: boolean): boolean {
  return free && !features.includes("quality_1440p");
}

export function trackFree2k(event: keyof typeof SHARE_2K_FREE_EVENTS) {
  trackFeatureEvent(SHARE_2K_FREE_EVENTS[event], { feature: SHARE_2K_FREE_FEATURE });
}
