"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import useNtPopups from "ntpopups";
import { MdCardGiftcard, MdCheckCircle, MdClose } from "react-icons/md";
import { useAuth } from "@/lib/AuthContext";
import { useT } from "@/lib/useI18n";
import { AccountModal, type AccountModalMode } from "@/components/AccountModal";
import { planIcon } from "@/components/planIcons";
import { fetchPremiumPlans, isPremiumActive, RECOMMENDED_PLAN_ID, type BillingCycle, type PremiumPlan } from "@/lib/premiumApi";
import { perksOf, usePerkGates } from "@/lib/planPerks";
import { planTierOf, tierAtLeast } from "@/lib/entitlements";
import {
  buyApplePlan,
  loadStore,
  manageAppleSubscriptions,
  planEntry,
  productFor,
  restoreApplePurchases,
  trackAppleStoreView,
  useAppleStore,
  type AppleBuyResult,
} from "@/lib/appleStore";

// The Pro page inside the iOS app: the same plans, bought with Apple's in-app
// purchase (lib/appleStore.ts). Shown in place of ProPanel on /pro and in the
// Pro modal, because the web panel's checkouts (Pix, card) may not run there.
//
// What App Review checks on a subscription screen (rule 3.1.2), all here:
// the price and period of each plan as Apple will charge them (StoreKit's
// displayPrice), that it renews on its own and how to cancel, a way to
// restore purchases, and links to the terms of use and the privacy policy.

const APPLE_EULA = "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/";

type Notice = { tone: "ok" | "info" | "error"; text: string } | null;

export function AppleStorePanel({
  initialPlanId,
  onClose,
}: {
  initialPlanId?: string | null;
  onClose?: () => void;
}) {
  const t = useT();
  const { account, refresh } = useAuth();
  const { openPopup } = useNtPopups();
  const store = useAppleStore(Boolean(account));
  const gates = usePerkGates();
  const [plans, setPlans] = useState<PremiumPlan[]>([]);
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [accountModal, setAccountModal] = useState<AccountModalMode | null>(null);
  const viewed = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetchPremiumPlans(controller.signal).then((list) => setPlans(list.filter((plan) => plan.available)));
    return () => controller.abort();
  }, []);

  const ready = store.status === "ready" && store.catalog;
  useEffect(() => {
    if (ready && !viewed.current) {
      viewed.current = true;
      trackAppleStoreView("plans");
    }
  }, [ready]);

  const premium = account?.premium ?? null;
  const active = isPremiumActive(premium);
  const appleSub = active && premium?.provider === "apple" ? premium : null;
  const blocked = store.catalog?.blocked === "web_subscription";

  // Each plan's perks beyond the plan below it, so three cards do not repeat
  // the same list three times.
  const extras = useMemo(() => {
    const out = new Map<string, string[]>();
    let below = new Set<string>();
    for (const plan of plans) {
      const perks = [...perksOf(plan, gates).values()];
      out.set(plan.id, perks.filter((perk) => !below.has(perk.key)).map((perk) => perk.label).slice(0, 5));
      below = new Set(perks.map((perk) => perk.key));
    }
    return out;
  }, [plans, gates]);

  function explain(result: AppleBuyResult, planTitle: string) {
    if (result.ok) {
      setNotice({ tone: "ok", text: t("appleStore.purchased", { plan: planTitle }) });
      void refresh();
      return;
    }
    switch (result.reason) {
      case "cancelled":
        setNotice(null);
        return;
      case "pending":
        setNotice({ tone: "info", text: t("appleStore.pending") });
        return;
      case "other_account":
        setNotice({ tone: "error", text: t("appleStore.otherAccount") });
        return;
      case "blocked":
        setNotice({ tone: "error", text: t("appleStore.blocked") });
        return;
      default:
        setNotice({ tone: "error", text: t("appleStore.failed") });
    }
  }

  async function subscribe(plan: PremiumPlan) {
    if (busy) return;
    if (!account) {
      setAccountModal("login");
      return;
    }
    setBusy(plan.id);
    setNotice(null);
    const result = await buyApplePlan(plan.id, cycle);
    setBusy(null);
    explain(result, plan.title);
  }

  async function restore() {
    if (busy) return;
    if (!account) {
      setAccountModal("login");
      return;
    }
    setBusy("restore");
    setNotice(null);
    const result = await restoreApplePurchases();
    setBusy(null);
    void refresh();
    setNotice(
      result.ok
        ? { tone: result.restored > 0 ? "ok" : "info", text: t(result.restored > 0 ? "appleStore.restored" : "appleStore.nothingToRestore") }
        : { tone: "error", text: t("appleStore.failed") }
    );
  }

  const shownPlans = plans.filter((plan) => {
    const entry = planEntry(store, plan.id, cycle);
    return Boolean(productFor(store, entry?.productId));
  });

  return (
    <div className="flex w-full flex-col gap-5 px-4 py-6 sm:px-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">{t("common.golivePro")}</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{t("appleStore.subtitle")}</p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-black/5 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-zinc-200"
          >
            <MdClose className="h-5 w-5" />
          </button>
        )}
      </div>

      {blocked ? (
        <p className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
          {t("appleStore.webSubscription")}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1 self-start rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900" role="tablist">
            {(["monthly", "yearly"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={cycle === option}
                onClick={() => setCycle(option)}
                className={`rounded-lg px-4 py-1.5 text-sm font-medium transition ${
                  cycle === option
                    ? "bg-white text-zinc-950 shadow-sm dark:bg-zinc-800 dark:text-zinc-50"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                {t(option === "monthly" ? "appleStore.monthly" : "appleStore.yearly")}
              </button>
            ))}
          </div>

          {account && (store.status === "unavailable" || (ready && plans.length > 0 && shownPlans.length === 0)) ? (
            // The store did not answer, or answered with no prices: say so
            // and offer a retry, never an empty page.
            <div className="flex flex-col items-start gap-3 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
              <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("appleStore.unavailable")}</p>
              {/* For support: which step failed (API catalog or StoreKit). */}
              {store.diag && <p className="font-mono text-[10px] text-zinc-400 dark:text-zinc-500">{store.diag}</p>}
              <button
                type="button"
                onClick={() => void loadStore(true)}
                className="rounded-xl bg-zinc-950 px-4 py-2 text-sm font-semibold text-white transition hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-white"
              >
                {t("appleStore.retry")}
              </button>
            </div>
          ) : account && !ready ? (
            <div className="grid gap-3 sm:grid-cols-3" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-56 animate-pulse rounded-2xl bg-zinc-200/70 dark:bg-zinc-800/60" />
              ))}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              {(account ? shownPlans : plans).map((plan) => {
                const entry = planEntry(store, plan.id, cycle);
                const product = productFor(store, entry?.productId);
                const mark = planIcon(plan.iconId);
                const current = Boolean(appleSub && appleSub.plan === plan.id && (appleSub.cycle ?? "monthly") === cycle);
                const lower = Boolean(active && !appleSub && !tierAtLeast(planTierOf(plan.id), planTierOf(premium!.plan)));
                // The plan the door asked about (a lock on a Max feature), else the usual pick.
                const recommended = plan.id === (initialPlanId && plans.some((p) => p.id === initialPlanId) ? initialPlanId : RECOMMENDED_PLAN_ID);
                return (
                  <div
                    key={plan.id}
                    className={`relative flex flex-col gap-3 rounded-2xl border-2 bg-white p-4 dark:bg-zinc-950 ${
                      current ? "border-emerald-500" : recommended ? "border-amber-400/70" : "border-zinc-200 dark:border-zinc-800"
                    }`}
                  >
                    {recommended && !current && (
                      <span className="absolute -top-2.5 left-4 rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-semibold text-white">
                        {t("pro.proPanel.recommended")}
                      </span>
                    )}
                    <div className="flex items-center gap-2">
                      <mark.Icon className={`h-6 w-6 shrink-0 ${mark.className}`} />
                      <span className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
                        {plan.title.replace(/^Go\s*Live\s+/i, "")}
                      </span>
                    </div>
                    <p className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
                      {product ? product.displayPrice : "—"}
                      <span className="ml-1 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                        {t(cycle === "monthly" ? "appleStore.perMonth" : "appleStore.perYear")}
                      </span>
                    </p>
                    <ul className="flex flex-1 flex-col gap-1.5 text-sm text-zinc-600 dark:text-zinc-300">
                      {(extras.get(plan.id) ?? []).map((label) => (
                        <li key={label} className="flex items-start gap-1.5">
                          <MdCheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                          <span>{label}</span>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      disabled={Boolean(busy) || current || lower || (Boolean(account) && !product)}
                      onClick={() => void subscribe(plan)}
                      className="w-full rounded-xl bg-zinc-950 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-white"
                    >
                      {busy === plan.id
                        ? t("appleStore.buying")
                        : current
                          ? t("appleStore.currentPlan")
                          : appleSub
                            ? t("appleStore.switch")
                            : t("appleStore.subscribe")}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {notice && (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={`rounded-xl px-4 py-3 text-sm ${
            notice.tone === "ok"
              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : notice.tone === "info"
                ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                : "bg-red-500/10 text-red-700 dark:text-red-300"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void openPopup("gift_plan", { data: {} })}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-900"
        >
          <MdCardGiftcard className="h-4 w-4 text-emerald-500" />
          {t("appleStore.gift")}
        </button>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void restore()}
          className="rounded-lg border border-zinc-200 px-3 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-900"
        >
          {busy === "restore" ? t("appleStore.restoring") : t("appleStore.restore")}
        </button>
        {appleSub && (
          <button
            type="button"
            onClick={() => void manageAppleSubscriptions().then(() => refresh())}
            className="rounded-lg border border-zinc-200 px-3 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-900"
          >
            {t("appleStore.manage")}
          </button>
        )}
      </div>

      <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
        {t("appleStore.legal")}{" "}
        {/* The site's one legal page holds both the terms and the privacy policy. */}
        <a href="/terms" className="underline">
          {t("appleStore.privacy")}
        </a>
        {" · "}
        <a href={APPLE_EULA} target="_blank" rel="noopener" className="underline">
          {t("appleStore.eula")}
        </a>
      </p>

      <AccountModal mode={accountModal} onModeChange={setAccountModal} />
    </div>
  );
}
