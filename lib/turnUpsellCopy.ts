// Statistics of the "Pro relays" notice (lib/turnUpsell, components/TurnUpsellNotice).
//
// Sales: the generic pro_* funnel is counted per group on its own (it is
// listed in the feature's site events); tcopy_checkout / tcopy_purchase* are
// the sales the notice itself led to (the API's proSourceStats).

export const TURN_COPY_FEATURE = "turn-upsell-copy";

export const TURN_COPY_EVENTS = {
  /** The notice was shown (once per page). */
  shown: "tcopy_shown",
  shownTile: "tcopy_shown.tile",
  /** The Pro button was pressed. */
  click: "tcopy_click",
  clickTile: "tcopy_click.tile",
  /** value = seconds between the notice going up and the click. */
  clickSecs: "tcopy_click_secs",
  /** A stream connected after all (no Pro needed); value = seconds after. */
  recovered: "tcopy_recovered",
  /** Left the page with the notice still up; value = seconds it was up. */
  leftStuck: "tcopy_left_stuck",
  /** A pay button pressed within a week of clicking the notice (proSourceAttribution). */
  checkout: "tcopy_checkout",
} as const;

/** Whole seconds since `at`, at least 1 (a value of 0 is not sent). */
export function secondsSince(at: number): number {
  return Math.max(1, Math.round((Date.now() - at) / 1000));
}
