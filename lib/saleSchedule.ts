// When the sales run, for the bar at the top of every page (components/SaleTopBar).
//
// A copy of the windows in the API's planSale.ts, which is what actually sets
// the prices: keep the two equal. Copied because the bar is on every page for
// everybody, and asking the API for the plans there would be one more database
// read per page load just to learn a date. /pro and the popups, which do load
// the plans, keep taking the sale from the API.

export type ScheduledSale = {
  id: "fimdeano2026" | "anonovo2027";
  percentOff: number;
  /** Epoch ms, inclusive. */
  startsAt: number;
  /** Epoch ms, exclusive. */
  endsAt: number;
};

export const SALE_SCHEDULE: readonly ScheduledSale[] = [
  { id: "fimdeano2026", percentOff: 50, startsAt: Date.UTC(2026, 11, 29, 3), endsAt: Date.UTC(2027, 0, 1, 3) },
  { id: "anonovo2027", percentOff: 50, startsAt: Date.UTC(2027, 0, 1, 3), endsAt: Date.UTC(2027, 0, 4, 3) },
];

/** The sale on at `now`, or null. */
export function scheduledSale(now: number): ScheduledSale | null {
  return SALE_SCHEDULE.find((sale) => now >= sale.startsAt && now < sale.endsAt) ?? null;
}

/** The next moment scheduledSale() changes its answer, or null when it never will. */
export function nextSaleChange(now: number): number | null {
  const edges = SALE_SCHEDULE.flatMap((sale) => [sale.startsAt, sale.endsAt]).filter((at) => at > now);
  return edges.length > 0 ? Math.min(...edges) : null;
}
