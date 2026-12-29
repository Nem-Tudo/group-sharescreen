"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { PlanSale, PremiumPlan } from "@/lib/premiumApi";

// The sale on the Pro plans, for the page and its popups.
//
// The prices themselves always come from the API (see its planSale.ts) — this
// only decides how the page *looks* while one runs, and counts down to its end.
// The API sends the end time with the plans, so the two cannot disagree about
// when it is over.

/** The sale on any of these plans, or null. */
export function saleOf(plans: readonly PremiumPlan[]): PlanSale | null {
  return plans.find((plan) => plan.sale && plan.sale.endsAt > 0)?.sale ?? null;
}

/** Which clothes a sale wears. The API names the sale; the site dresses it. */
export type SaleTheme = "blackFriday" | "yearEnd" | "newYear" | "plain";

export type SaleLook = {
  theme: SaleTheme;
  /** Locale key for what the sale is called: the tape, the badge beside the price, the label. */
  name: string;
  /** The badge beside the price on /pro. */
  badge: string;
};

const LOOKS: Record<string, SaleLook> = {
  bf2026: {
    theme: "blackFriday",
    name: "proSale.name.blackFriday",
    badge: "bg-zinc-950 text-[#FFD400] dark:bg-[#FFD400] dark:text-black",
  },
  fimdeano2026: {
    theme: "yearEnd",
    name: "proSale.name.yearEnd",
    badge: "bg-[#14245C] text-[#FFC94D] dark:bg-[#FFC94D] dark:text-[#14245C]",
  },
  anonovo2027: {
    theme: "newYear",
    name: "proSale.name.newYear",
    badge: "bg-[#E8412F] text-white",
  },
};

/** A sale this build has never heard of still gets a name that is true. */
const PLAIN_LOOK: SaleLook = {
  theme: "plain",
  name: "proSale.name.plain",
  badge: "bg-zinc-950 text-[#FFD400] dark:bg-[#FFD400] dark:text-black",
};

export function saleLook(id: string): SaleLook {
  return LOOKS[id] ?? PLAIN_LOOK;
}

/** How long to wait before asking again when the API still names an ended sale. */
const SALE_RETRY_MS = 60_000;

/**
 * A number that goes up when the running sale ends, for whoever loaded the
 * plans to load them again: the prices go back to normal, or the next sale
 * takes over (year end into new year, at midnight).
 */
export function useSaleEpoch(endsAt: number | null): number {
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    if (endsAt === null) return;
    const left = endsAt - Date.now();
    // A couple of seconds past the end, so this clock and the API's agree that
    // it is over. Still the same sale after that means this device's clock is
    // ahead: ask again, slowly, until the API moves on. Capped: setTimeout
    // overflows past ~24.8 days.
    const wait = left > 0 ? Math.min(left + 2000, 2_000_000_000) : SALE_RETRY_MS;
    const timer = setTimeout(() => setEpoch((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [endsAt, epoch]);
  return epoch;
}

// One clock for every countdown on screen, ticking once a second while any is
// mounted.
function subscribeSecond(onTick: () => void): () => void {
  const timer = setInterval(onTick, 1000);
  return () => clearInterval(timer);
}
const nowSecond = () => Math.floor(Date.now() / 1000);
const noSecond = () => null;

/**
 * Milliseconds left until `endsAt`, ticking once a second; null on the server
 * and during hydration (so both render the same markup) and 0 once it is over.
 */
export function useCountdown(endsAt: number | null): number | null {
  const second = useSyncExternalStore(subscribeSecond, nowSecond, noSecond);
  if (endsAt === null || second === null) return null;
  return Math.max(0, endsAt - second * 1000);
}

/** "2", "07:42:05" — whole days apart, null when less than one is left. */
export function formatCountdown(ms: number): { d: string | null; h: string; m: string; s: string } {
  const total = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const days = Math.floor(total / 86_400);
  return {
    d: days > 0 ? String(days) : null,
    h: pad(Math.floor((total % 86_400) / 3600)),
    m: pad(Math.floor((total % 3600) / 60)),
    s: pad(total % 60),
  };
}
