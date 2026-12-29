"use client";

import { trackFeatureEvent } from "./features";
import type { WorkshopSort } from "./roomThemes";

// The orderings of the theme workshop. "Em alta" is where the grid starts:
// scored on the server from popularity, what happened lately, whether it is
// climbing and how new it is (see the API's themeTrending).

export const THEME_TRENDING_FEATURE = "theme-trending";

export const THEME_TRENDING_EVENTS = {
  /** Chose "Em alta" by hand in the sort control. */
  pick: "theme_trending_pick",
  /** Put on (or set for the room/group) a theme found in the shop. */
  apply: "theme_shop_apply",
  buy: "theme_shop_buy",
  like: "theme_shop_like",
} as const;

export function trackThemeShopEvent(name: (typeof THEME_TRENDING_EVENTS)[keyof typeof THEME_TRENDING_EVENTS]) {
  trackFeatureEvent(name, { feature: THEME_TRENDING_FEATURE });
}

/** The sorts on offer, and the one a fresh grid starts on. */
export const WORKSHOP_SORTS: WorkshopSort[] = ["trending", "popular", "liked", "recent"];
export const DEFAULT_WORKSHOP_SORT: WorkshopSort = "trending";

export const WORKSHOP_SORT_LABELS: Record<WorkshopSort, string> = {
  trending: "workshop.workshopPanel.trending",
  popular: "workshop.workshopPanel.mostUsed",
  liked: "workshop.workshopPanel.mostLiked",
  recent: "workshop.workshopPanel.recent",
};
