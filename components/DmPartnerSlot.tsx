"use client";

import { PartnerCard } from "@/components/PartnerCard";
import { usePartnerAd } from "@/lib/usePartnerAd";

// The ad square under the conversations in the expanded messages — the same
// slot a group has under its rooms (see GroupPartnerSlot).

// What the list above keeps from lg up: its header, search box and about four
// conversations. The ad gives way below that, and scrolls.
const RESERVED_FOR_CONVERSATIONS_PX = 360;

export function DmPartnerSlot() {
  const { rawPartner, loaded, hidden } = usePartnerAd();
  // A Pro subscriber who turned partner ads off: the list takes the column.
  if (hidden) return null;
  return <PartnerCard partner={rawPartner} loaded={loaded} reservedAbove={RESERVED_FOR_CONVERSATIONS_PX} />;
}
