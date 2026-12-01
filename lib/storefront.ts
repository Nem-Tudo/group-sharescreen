"use client";

import { useSyncExternalStore } from "react";
import { getSignalingHttpBase } from "./roomsApi";
import { trackFeatureEvent, useFeature } from "./features";
import { formatLocale } from "./i18n";

// The store page (/store): the affiliate catalogue laid out as a shop. The
// API (storefront.ts) sends every product in the store, best first, plus the
// sections it filled by itself; this side draws them and adds what only the
// browser knows (the interest profile, filters, search).
//
// The page is public — a link to it can be posted anywhere. What sits behind
// the experiment "store" is the way in from the site's own menus (the header
// and the Você screen): exposure is counted where that link is drawn, so the
// two sides compare how many people reach the store and open a product.

export const STORE_FEATURE = "store";

export const STORE_EVENTS = {
  /** The store page opened (once per visit). */
  view: "store_view",
  /** A product's link opened. tags: section, shop. */
  click: "store_click",
  /** A coupon code copied (by its button, or by opening a product that has one). */
  coupon: "store_coupon_copy",
  /** A category or quick filter picked. tags: category. */
  filter: "store_filter",
  /** A search typed (once per settled term). */
  search: "store_search",
  /** The menu link to the store clicked (only drawn on the experiment's side). */
  navClick: "store_nav_click",
} as const;

/** `track` only where the menu link is actually drawn. */
export function useStoreFeature(options: { track?: boolean } = {}) {
  return useFeature(STORE_FEATURE, { track: options.track ?? false });
}

export type StoreProduct = {
  id: string;
  title: string;
  description: string;
  imageUrl: string | null;
  url: string;
  shop: string;
  price: number | null;
  originalPrice: number | null;
  currency: string;
  discountPercent: number | null;
  badge: string;
  note: string;
  shipping: string;
  buttonLabel: string;
  categories: string[];
  featured: boolean;
  dealEndsAt: number | null;
  coupon: string | null;
  rating: number | null;
  ratingCount: number | null;
  sales: number | null;
  createdAt: number;
  usualPrice: number | null;
  lowest30: boolean;
  history: number[];
  priceSeenAt: number | null;
  clicksToday: number;
};

export type StorefrontCampaign = { title: string; subtitle: string; endsAt: number | null };

export type Storefront = {
  products: StoreProduct[];
  sections: {
    featured: string[];
    flash: string[];
    daily: string[];
    lowest: string[];
    trending: string[];
    fresh: string[];
  };
  dailyEndsAt: number;
  campaign: StorefrontCampaign | null;
  generatedAt: number;
};

export async function fetchStorefront(signal?: AbortSignal): Promise<Storefront> {
  const res = await fetch(`${getSignalingHttpBase()}/store`, { signal });
  if (!res.ok) throw new Error(`store ${res.status}`);
  return (await res.json()) as Storefront;
}

// ---------------------------------------------------------------------------
// Where a click came from, for the numbers.

export type StoreSection =
  | "hero"
  | "flash"
  | "daily"
  | "lowest"
  | "trending"
  | "foryou"
  | "cheap"
  | "category"
  | "fresh"
  | "grid"
  | "search";

/** The store's name as an event attribute: a known slug, or "other". */
export function shopSlug(shop: string): string {
  if (/mercado\s*(livre|libre)/i.test(shop)) return "mercadolivre";
  if (/shopee/i.test(shop)) return "shopee";
  if (/amazon/i.test(shop)) return "amazon";
  if (/magalu|magazine/i.test(shop)) return "magalu";
  if (/aliexpress/i.test(shop)) return "aliexpress";
  if (/kabum/i.test(shop)) return "kabum";
  return "other";
}

// One click per product per browser per day reaches the API's counter, which
// is what makes "N pessoas foram ver hoje" close to people rather than presses.
const CLICKED_KEY = "golive.store.clicked.v1";

function brtDay(now = Date.now()): string {
  return new Date(now - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function alreadyCounted(id: string): boolean {
  try {
    const raw = window.localStorage.getItem(CLICKED_KEY);
    const stored = raw ? (JSON.parse(raw) as { day?: string; ids?: string[] }) : {};
    const today = brtDay();
    const ids = stored.day === today && Array.isArray(stored.ids) ? stored.ids : [];
    if (ids.includes(id)) return true;
    window.localStorage.setItem(CLICKED_KEY, JSON.stringify({ day: today, ids: [...ids, id].slice(-200) }));
    return false;
  } catch {
    return false;
  }
}

export function noteStoreClick(product: StoreProduct, section: StoreSection) {
  trackFeatureEvent(STORE_EVENTS.click, { tags: { section, shop: shopSlug(product.shop) } });
  if (alreadyCounted(product.id)) return;
  // keepalive: the click opens a new tab, and on a phone that can freeze this
  // one before an ordinary request leaves.
  void fetch(`${getSignalingHttpBase()}/store/click`, {
    method: "POST",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: product.id }),
  }).catch(() => {
    // A lost count is not worth anything more.
  });
}

// ---------------------------------------------------------------------------
// Categories: the room categories the catalogue is already tagged with
// (AffiliateProduct.interests), named the way a shop names its aisles.

export const STORE_CATEGORIES = [
  "gameplay",
  "programacao",
  "conversa",
  "musica",
  "filmes",
  "trabalho",
  "estudos",
  "esportes",
  "arte",
] as const;
export type StoreCategory = (typeof STORE_CATEGORIES)[number];

// ---------------------------------------------------------------------------
// Prices, numbers, time.

/** "R$", "89", ",", "90" — the flyer price: whole part big, cents raised and small. */
export function splitPrice(
  value: number,
  currency: string
): { symbol: string; whole: string; decimal: string; cents: string } {
  try {
    const parts = new Intl.NumberFormat(formatLocale(), { style: "currency", currency: currency || "BRL" }).formatToParts(value);
    const symbol = parts.find((p) => p.type === "currency")?.value ?? "";
    const whole = parts
      .filter((p) => p.type === "integer" || p.type === "group")
      .map((p) => p.value)
      .join("");
    const decimal = parts.find((p) => p.type === "decimal")?.value ?? ",";
    const cents = parts.find((p) => p.type === "fraction")?.value ?? "";
    return { symbol, whole, decimal, cents };
  } catch {
    const [whole, cents = ""] = value.toFixed(2).split(".");
    return { symbol: currency, whole, decimal: ".", cents };
  }
}

/** "há 2 horas" — for "preço conferido há 2 horas". */
export function relativeTime(at: number, now: number): string {
  const minutes = Math.round((at - now) / 60000);
  try {
    const rtf = new Intl.RelativeTimeFormat(formatLocale(), { numeric: "auto" });
    if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 48) return rtf.format(hours, "hour");
    return rtf.format(Math.round(hours / 24), "day");
  } catch {
    return new Date(at).toLocaleString();
  }
}

/** Writes text to the clipboard, with the old textarea way where the API is missing. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function formatMoney(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat(formatLocale(), { style: "currency", currency: currency || "BRL" }).format(value);
  } catch {
    return value.toFixed(2);
  }
}

/** "10 mil", "2,3 mil" */
export function compactCount(n: number): string {
  try {
    return new Intl.NumberFormat(formatLocale(), { notation: "compact", maximumFractionDigits: 1 }).format(n);
  } catch {
    return String(n);
  }
}

export type CountdownParts = { days: number; hours: number; minutes: number; seconds: number; done: boolean };

export function countdownParts(endsAt: number, now: number): CountdownParts {
  const left = Math.max(0, endsAt - now);
  const total = Math.floor(left / 1000);
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
    done: left <= 0,
  };
}

// One shared one-second clock for every countdown on the page: forty cards
// with a timer each are one interval, not forty.
let clockNow = Date.now();
let clockTimer: number | null = null;
const clockListeners = new Set<() => void>();

function subscribeClock(listener: () => void) {
  clockListeners.add(listener);
  if (clockTimer === null) {
    clockNow = Date.now();
    clockTimer = window.setInterval(() => {
      clockNow = Date.now();
      for (const l of clockListeners) l();
    }, 1000);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockTimer !== null) {
      window.clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}

/** The current time, ticking every second while anything on the page reads it. 0 on the server. */
export function useNow(): number {
  return useSyncExternalStore(
    subscribeClock,
    () => clockNow,
    () => 0
  );
}
