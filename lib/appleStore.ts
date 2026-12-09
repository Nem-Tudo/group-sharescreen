"use client";

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { useEffect, useSyncExternalStore } from "react";
import { getAccountToken } from "./accountApi";
import { getSignalingHttpBase } from "./roomsApi";
import { isIOSApp } from "./desktop";
import { trackFeatureEvent } from "./features";
import type { BillingCycle } from "./premiumApi";

// Buying inside the iOS app, with Apple's in-app purchase.
//
// App Store rule 3.1.1: plans, gifts and ads bought inside an iOS app go
// through Apple. The native half is ios/App/App/AppStorePlugin.swift (StoreKit
// 2); the API half is sharescreen-api/server/appleIapRoutes.ts. This file is
// the bridge between them, and the rules it keeps are:
//
//   - The API decides which Apple products this account sees (the price test
//     `ios-price-up`: the site's price, or 15% more) and hands out the token
//     StoreKit signs into each purchase. Prices shown are StoreKit's own
//     displayPrice — Apple's price, in the buyer's currency, is the one charged.
//   - Every transaction StoreKit gives us goes to the API, and is finished only
//     when the API says so. One that could not be delivered (no network, signed
//     out) stays unfinished, and StoreKit hands it back at the next launch.
//   - Renewals, refunds and late approvals (Ask to Buy) come on the plugin's
//     "transaction" event, which is listened to for the whole session
//     (useAppleStoreSync, mounted once in CapacitorBridge).

/** The experiment: target user, iOS app. "on" = the `.p15` products (+15%). */
export const IOS_PRICE_FEATURE = "ios-price-up";

/** Site events of the iOS store. Declared on the `ios-price-up` feature. */
export const APPLE_STORE_EVENTS = {
  /** The Apple paywall (or gift/ad checkout) was shown, with prices. */
  view: "ios_iap_view",
  /** A buy button was pressed. value = Apple price in cents. */
  buyClick: "ios_iap_buy",
  /** StoreKit said success and the API accepted it. value = Apple price in cents. */
  purchase: "ios_iap_purchase",
  /** The person closed Apple's sheet. */
  cancel: "ios_iap_cancel",
  /** StoreKit or the API failed. */
  fail: "ios_iap_fail",
  /** Ask to Buy / bank approval: it arrives later. */
  pending: "ios_iap_pending",
  /** "Restaurar compras" was pressed. */
  restore: "ios_iap_restore",
} as const;

export type StoreKitProduct = {
  id: string;
  title: string;
  description: string;
  displayPrice: string;
  price: number;
  currency: string;
  type: "subscription" | "consumable" | "nonConsumable" | "nonRenewing" | "unknown";
  period?: { unit: "day" | "week" | "month" | "year" | "unknown"; value: number };
  introOffer?: { displayPrice: string; periodUnit: string; periodValue: number; periodCount: number; free: boolean };
  introEligible?: boolean;
};

type StoreKitTransaction = {
  jws: string;
  id: string;
  originalId: string;
  productId: string;
  source?: string;
  unverified?: string;
};

type PurchaseOutcome = { status: "success" | "pending" | "cancelled" | "unknown" } & Partial<StoreKitTransaction>;

interface AppStorePlugin {
  canPay(): Promise<{ value: boolean }>;
  products(options: { ids: string[] }): Promise<{ products: StoreKitProduct[] }>;
  purchase(options: { productId: string; appAccountToken: string }): Promise<PurchaseOutcome>;
  finish(options: { id: string }): Promise<{ finished: boolean }>;
  pending(): Promise<{ transactions: StoreKitTransaction[] }>;
  entitlements(options: { sync?: boolean }): Promise<{ transactions: StoreKitTransaction[] }>;
  manageSubscriptions(): Promise<void>;
  addListener(event: "transaction", listener: (transaction: StoreKitTransaction) => void): Promise<PluginListenerHandle>;
}

const AppStore = registerPlugin<AppStorePlugin>("AppStore");

/**
 * True inside an iOS app build that has the store. An older build (before the
 * plugin) answers false, and the site keeps hiding every sale there, as it did.
 */
export function appStoreBilling(): boolean {
  if (typeof window === "undefined") return false;
  return isIOSApp() && Capacitor.isPluginAvailable("AppStore");
}

// ---------------------------------------------------------------------------
// The API

export type AppleCatalog = {
  priced: "base" | "p15";
  appAccountToken: string | null;
  plans: { planId: string; cycle: BillingCycle; productId: string | null; giftProductId: string | null; periodDays: number }[];
  partner: { packageId: string; hours: number; productId: string | null }[];
  /** "web_subscription": a card subscription from the website is live; selling a plan here would charge twice. */
  blocked: "web_subscription" | null;
  premium: { plan: string; provider: string; status: string; currentPeriodEnd: number; cycle?: string | null } | null;
};

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getAccountToken();
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra };
}

async function api<T>(path: string, init: RequestInit = {}): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  try {
    const res = await fetch(`${getSignalingHttpBase()}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...authHeaders(), ...(init.headers as Record<string, string> | undefined) },
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { ok: false, status: res.status, error: data.error ?? `HTTP ${res.status}` };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, status: 0, error: (err as Error).message };
  }
}

type TransactionResult = { transactionId: string | null; ok: boolean; finish: boolean; error?: string };

/**
 * Hands transactions to the API and finishes the ones it accepted (or refused
 * for good). Without a session nothing is sent and nothing finished: StoreKit
 * keeps them for later.
 */
async function deliver(transactions: StoreKitTransaction[]): Promise<TransactionResult[] | null> {
  if (transactions.length === 0 || !getAccountToken()) return null;
  const response = await api<{ results: TransactionResult[] }>("/premium/apple/transactions", {
    method: "POST",
    body: JSON.stringify({ transactions: transactions.map((t) => t.jws) }),
  });
  if (!response.ok) return null;
  const results = response.data.results;
  await Promise.all(
    results.map((result, index) =>
      result.finish ? AppStore.finish({ id: transactions[index].id }).catch(() => undefined) : undefined
    )
  );
  if (results.some((result) => result.ok)) notifyChanged();
  return results;
}

// ---------------------------------------------------------------------------
// State shared by every component that shows the store

type StoreState = {
  status: "idle" | "loading" | "ready" | "unavailable";
  catalog: AppleCatalog | null;
  products: Record<string, StoreKitProduct>;
  /**
   * What the last load saw, in one short line, for the "store did not
   * answer" box: which step failed (the API's catalog or StoreKit) and how.
   */
  diag?: string;
};

let state: StoreState = { status: "idle", catalog: null, products: {} };
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;
const changeListeners = new Set<() => void>();

function setState(next: StoreState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Something about the account's plan changed (a purchase landed). */
function notifyChanged() {
  for (const listener of changeListeners) listener();
  // The catalog carries the account's premium state; read it again.
  void loadStore(true);
}

/** Reads the catalog from the API and the prices from StoreKit. */
export function loadStore(force = false): Promise<void> {
  if (!appStoreBilling()) {
    if (state.status !== "unavailable") setState({ ...state, status: "unavailable" });
    return Promise.resolve();
  }
  if (loading) return loading;
  if (!force && state.status === "ready") return Promise.resolve();
  if (state.status !== "ready") setState({ ...state, status: "loading" });
  loading = (async () => {
    const response = await api<AppleCatalog>("/premium/apple/catalog");
    if (!response.ok) {
      setState({ ...state, status: state.catalog ? "ready" : "unavailable", diag: `catalog ${response.status} ${response.error}`.slice(0, 160) });
      return;
    }
    const catalog = response.data;
    const ids = [
      ...catalog.plans.flatMap((p) => [p.productId, p.giftProductId]),
      ...catalog.partner.map((p) => p.productId),
    ].filter((id): id is string => Boolean(id));
    let products = state.products;
    let diag: string;
    try {
      const listed = await AppStore.products({ ids });
      products = Object.fromEntries(listed.products.map((product) => [product.id, product]));
      diag = `storekit ${listed.products.length}/${ids.length} (${catalog.priced})`;
    } catch (err) {
      // Keep the last prices; a product with no price is simply not offered.
      diag = `storekit error: ${(err as Error)?.message ?? String(err)}`.slice(0, 160);
    }
    setState({ status: "ready", catalog, products, diag });
  })().finally(() => {
    loading = null;
  });
  return loading;
}

const SERVER_STATE: StoreState = { status: "idle", catalog: null, products: {} };

/** The store for a component: catalog, Apple prices, status. Loads on first use. */
export function useAppleStore(enabled = true): StoreState {
  const snapshot = useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => state,
    () => SERVER_STATE
  );
  useEffect(() => {
    if (enabled) void loadStore();
  }, [enabled]);
  return snapshot;
}

export function productFor(store: StoreState, productId: string | null | undefined): StoreKitProduct | null {
  return productId ? store.products[productId] ?? null : null;
}

export function planEntry(store: StoreState, planId: string, cycle: BillingCycle) {
  return store.catalog?.plans.find((p) => p.planId === planId && p.cycle === cycle) ?? null;
}

function cents(product: StoreKitProduct | null): number {
  return product ? Math.round(product.price * 100) : 0;
}

// ---------------------------------------------------------------------------
// Buying

export type AppleBuyResult =
  | { ok: true; transactionId: string }
  | { ok: false; reason: "cancelled" | "pending" | "unavailable" | "other_account" | "blocked" | "failed"; error?: string };

async function buy(productId: string, appAccountToken: string, feature: { kind: string; planId?: string }): Promise<AppleBuyResult> {
  const product = productFor(state, productId);
  const value = cents(product);
  const tags = { kind: feature.kind, ...(feature.planId ? { plan: feature.planId } : {}) };
  trackFeatureEvent(APPLE_STORE_EVENTS.buyClick, { feature: IOS_PRICE_FEATURE, value, tags });
  let outcome: PurchaseOutcome;
  try {
    outcome = await AppStore.purchase({ productId, appAccountToken });
  } catch (err) {
    trackFeatureEvent(APPLE_STORE_EVENTS.fail, { feature: IOS_PRICE_FEATURE, tags });
    return { ok: false, reason: "failed", error: (err as Error).message };
  }
  if (outcome.status === "cancelled") {
    trackFeatureEvent(APPLE_STORE_EVENTS.cancel, { feature: IOS_PRICE_FEATURE, tags });
    return { ok: false, reason: "cancelled" };
  }
  if (outcome.status === "pending") {
    trackFeatureEvent(APPLE_STORE_EVENTS.pending, { feature: IOS_PRICE_FEATURE, tags });
    return { ok: false, reason: "pending" };
  }
  if (outcome.status !== "success" || !outcome.jws || !outcome.id) {
    trackFeatureEvent(APPLE_STORE_EVENTS.fail, { feature: IOS_PRICE_FEATURE, tags });
    return { ok: false, reason: "failed" };
  }
  const transaction = outcome as StoreKitTransaction;
  const results = await deliver([transaction]);
  const result = results?.[0];
  if (!result) {
    // Paid, not delivered yet (network). StoreKit keeps it; the next launch
    // or the next sync delivers it. Not a failure the person can act on.
    return { ok: false, reason: "pending" };
  }
  if (!result.ok) {
    trackFeatureEvent(APPLE_STORE_EVENTS.fail, { feature: IOS_PRICE_FEATURE, tags });
    return { ok: false, reason: result.error === "other_account" ? "other_account" : "failed", error: result.error };
  }
  trackFeatureEvent(APPLE_STORE_EVENTS.purchase, { feature: IOS_PRICE_FEATURE, value, tags });
  return { ok: true, transactionId: transaction.id };
}

/** Subscribes (or upgrades/downgrades — Apple handles it within the group). */
export async function buyApplePlan(planId: string, cycle: BillingCycle): Promise<AppleBuyResult> {
  await loadStore();
  const entry = planEntry(state, planId, cycle);
  const token = state.catalog?.appAccountToken;
  if (!entry?.productId || !token || !productFor(state, entry.productId)) return { ok: false, reason: "unavailable" };
  if (state.catalog?.blocked) return { ok: false, reason: "blocked" };
  return buy(entry.productId, token, { kind: "plan", planId });
}

/** A gift: the API prepares it, Apple charges, the API delivers. */
export async function buyAppleGift(options: {
  planId: string;
  cycle: BillingCycle;
  toUserId?: string;
}): Promise<AppleBuyResult & { giftId?: string }> {
  await loadStore();
  const prepared = await api<{ giftId: string; productId: string; appAccountToken: string }>("/premium/apple/gift", {
    method: "POST",
    body: JSON.stringify(options),
  });
  if (!prepared.ok) return { ok: false, reason: "failed", error: prepared.error };
  const result = await buy(prepared.data.productId, prepared.data.appAccountToken, { kind: "gift", planId: options.planId });
  return { ...result, giftId: prepared.data.giftId };
}

/** Pays for a partner ad order. */
export async function buyApplePartnerOrder(orderId: string, orderKey?: string | null): Promise<AppleBuyResult> {
  await loadStore();
  const prepared = await api<{ productId: string; appAccountToken: string }>(
    `/partner-orders/${encodeURIComponent(orderId)}/apple`,
    { method: "POST", body: "{}", headers: orderKey ? { "x-partner-order-key": orderKey } : {} }
  );
  if (!prepared.ok) return { ok: false, reason: "failed", error: prepared.error };
  return buy(prepared.data.productId, prepared.data.appAccountToken, { kind: "partner" });
}

/** "Restaurar compras": asks the App Store and re-links what this Apple ID holds. */
export async function restoreApplePurchases(): Promise<{ ok: boolean; restored: number; error?: string }> {
  trackFeatureEvent(APPLE_STORE_EVENTS.restore, { feature: IOS_PRICE_FEATURE });
  try {
    const { transactions } = await AppStore.entitlements({ sync: true });
    const results = (await deliver(transactions)) ?? [];
    await loadStore(true);
    return { ok: true, restored: results.filter((r) => r.ok).length };
  } catch (err) {
    return { ok: false, restored: 0, error: (err as Error).message };
  }
}

/** Apple's sheet to change plan or cancel. */
export async function manageAppleSubscriptions(): Promise<void> {
  try {
    await AppStore.manageSubscriptions();
  } finally {
    void loadStore(true);
  }
}

/** Counts the view of a priced Apple screen (the experiment's denominator for clicks). */
export function trackAppleStoreView(kind: string): void {
  trackFeatureEvent(APPLE_STORE_EVENTS.view, { feature: IOS_PRICE_FEATURE, tags: { kind } });
}

// ---------------------------------------------------------------------------
// The session-long sync

let syncStarted = false;

/**
 * Listens to StoreKit for the whole session and delivers whatever it holds.
 * Mounted once (CapacitorBridge). `token` is the session, so signing in
 * delivers what waited for an account; `onChanged` refreshes the account.
 */
export function useAppleStoreSync(token: string | null, onChanged: () => void): void {
  useEffect(() => {
    changeListeners.add(onChanged);
    return () => {
      changeListeners.delete(onChanged);
    };
  }, [onChanged]);

  useEffect(() => {
    if (!appStoreBilling() || syncStarted) return;
    syncStarted = true;
    void AppStore.addListener("transaction", (transaction) => {
      void deliver([transaction]);
    });
  }, []);

  useEffect(() => {
    if (!token || !appStoreBilling()) return;
    void AppStore.pending()
      .then(({ transactions }) => deliver(transactions))
      .catch(() => undefined);
  }, [token]);
}

/** Apple's price for a partner ad package, once the store is loaded. */
export function applePartnerPrice(packageId: string): string | null {
  const entry = state.catalog?.partner.find((p) => p.packageId === packageId);
  return productFor(state, entry?.productId)?.displayPrice ?? null;
}
