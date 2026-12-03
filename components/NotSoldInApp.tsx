"use client";

import Link from "next/link";
import { useT } from "@/lib/useI18n";
import { useSellsHere } from "@/lib/storePolicy";
import { appStoreBilling } from "@/lib/appleStore";
import { useSyncExternalStore } from "react";

// What the iOS app shows where the site would sell something (see
// lib/storePolicy.ts). In an app build with Apple in-app purchase the sale
// comes back, paid through Apple (`apple` below); in an older build it is
// this card, which deliberately says nothing about where or how to buy: App
// Store rule 3.1.3(f) allows an app without in-app purchase only while it has
// no purchase and no call to action for one.

/** A whole page: /pro, /gift/…, /redeem and /partner/new inside the iOS app. */
export function NotSoldInAppPage() {
  const t = useT();
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-4 py-16">
      <div className="w-full rounded-2xl border border-black/10 bg-white p-8 text-center shadow-sm dark:border-white/10 dark:bg-zinc-950">
        <p className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{t("storePolicy.pageTitle")}</p>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">{t("storePolicy.pageBody")}</p>
        <Link
          href="/"
          className="mt-6 inline-block rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
        >
          {t("storePolicy.home")}
        </Link>
      </div>
    </main>
  );
}

/** The body of a dialog that would have sold Pro: the Pro modal, a checkout. */
export function NotSoldInAppNotice({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <div className="p-6 text-center">
      <p className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{t("storePolicy.proFeatureTitle")}</p>
      <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">{t("storePolicy.proFeatureBody")}</p>
      <button
        type="button"
        onClick={onClose}
        className="mt-6 cursor-pointer rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
      >
        {t("storePolicy.ok")}
      </button>
    </div>
  );
}

const noopSubscribe = () => () => {};

/** appStoreBilling() for a component: false on the server and during hydration. */
export function useAppStoreBilling(): boolean {
  return useSyncExternalStore(noopSubscribe, appStoreBilling, () => false);
}

/**
 * Wraps a page that sells. Outside the iOS app it is just the page. Inside it:
 *
 *   - with Apple in-app purchase, `apple` — the same sale, paid through Apple
 *     (the Pro page's AppleStorePanel; for a page whose own checkout already
 *     knows Apple, `apple` is the page itself);
 *   - without it, NotSoldInAppPage.
 *
 * CSS picks the right one from the first paint (data-sells-web / data-ios-only
 * / data-iap-only, see app/globals.css), and once hydrated only that one is
 * mounted — so none of the web checkout's effects run in the app.
 */
export function SalesPageGate({
  children,
  apple,
}: {
  children: React.ReactNode;
  /** What the iOS app with in-app purchase shows; "page" when the page itself handles Apple. */
  apple?: React.ReactNode | "page";
}) {
  const sells = useSellsHere();
  const billing = useAppStoreBilling();
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const samePage = apple === "page";
  if (!sells) {
    if (billing && samePage) return <>{children}</>;
    return billing && apple ? <>{apple}</> : <NotSoldInAppPage />;
  }
  // Past hydration outside the iOS app, the page alone (same wrapper, so the
  // page is not remounted).
  return (
    <>
      {samePage ? (
        <div data-sells className="contents">
          {children}
        </div>
      ) : (
        <div data-sells-web className="contents">
          {children}
        </div>
      )}
      {!hydrated && (
        <div data-ios-only>
          <NotSoldInAppPage />
        </div>
      )}
      {!hydrated && apple && !samePage && <div data-iap-only>{apple}</div>}
    </>
  );
}
