"use client";

import { PointsShopDialog } from "@/components/PointsShopDialog";

export type CosmeticsStorePopupData = Record<string, never>;

// The cosmetics store — an ntpopups popup, registered as "cosmetics_store" in
// NtPopups.tsx, opened from RoomAccountCard's shop button or user profile.
export function CosmeticsStoreDialog({ closePopup }: { closePopup: (hasAction?: boolean) => void }) {
  return <PointsShopDialog closePopup={closePopup} />;
}
