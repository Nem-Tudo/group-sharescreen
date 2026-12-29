"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/AuthContext";
import { trackFeatureEvent, useFeature } from "@/lib/features";
import { isPremiumActive } from "@/lib/premiumApi";
import { useOpenPro } from "@/lib/proModal";
import { nextSaleChange, scheduledSale } from "@/lib/saleSchedule";
import { useSellsHere } from "@/lib/storePolicy";

// The animated bar at the top of every page while a sale on the plans runs
// (experiment sale-topbar), after the "3 meses" one (AnniversaryBanner). It
// changes from year end to new year by itself at midnight, and goes away by
// itself when the last sale ends. The ✕ hides it until the next sale.
//
// This part only decides; the bar is a separate chunk.

const SaleTopBarStrip = dynamic(() => import("./SaleTopBarStrip").then((m) => m.SaleTopBarStrip), { ssr: false });

export const SALE_BAR_FEATURE = "sale-topbar";
export const SALE_BAR_EVENTS = { show: "sale_bar_show", click: "sale_bar_click", close: "sale_bar_close" } as const;

/** Holds the id of the last sale whose bar was closed. */
const CLOSED_KEY = "sharescreen:saleBar:closed";
/** /pro has the big banner; the rest are sign-in, admin, and pages OBS or another window shows. */
const EXCLUDED = ["/pro", "/login", "/obs", "/stream", "/oauth", "/oauth2", "/cam", "/admin", "/ad"];

function readClosed(): string | null {
  try {
    return window.localStorage.getItem(CLOSED_KEY);
  } catch {
    return null;
  }
}

export function SaleTopBar() {
  const pathname = usePathname();
  const openPro = useOpenPro();
  const sells = useSellsHere();
  const { account, loading } = useAuth();
  /** Null until the clock and the storage are read, after hydration. */
  const [now, setNow] = useState<number | null>(null);
  const [closed, setClosed] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setClosed(readClosed());
    setNow(Date.now());
  }, []);

  // Looks at the clock again when a sale starts or ends.
  useEffect(() => {
    if (now === null) return;
    const next = nextSaleChange(now);
    if (next === null) return;
    // Capped: setTimeout overflows past ~24.8 days.
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(0, next - Date.now()) + 250, 2_000_000_000));
    return () => clearTimeout(timer);
  }, [now]);

  const sale = now === null ? null : scheduledSale(now);
  const routeOk = pathname !== null && !EXCLUDED.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  // On the top plan there is nothing left to buy for oneself.
  const onTop = account?.premium?.plan === "pro_ultra" && isPremiumActive(account.premium);
  const candidate = sale !== null && closed !== sale.id && routeOk && sells && !loading && !onTop;
  // Counted only for somebody who would actually get the bar.
  const { enabled } = useFeature(SALE_BAR_FEATURE, { track: candidate });
  const show = candidate && enabled;
  const saleId = sale?.id ?? null;

  const [shownFor, setShownFor] = useState<string | null>(null);
  useEffect(() => {
    if (!show || saleId === null || shownFor === saleId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShownFor(saleId);
    trackFeatureEvent(SALE_BAR_EVENTS.show, { feature: SALE_BAR_FEATURE, tags: { sale: saleId } });
  }, [show, saleId, shownFor]);

  if (!show || !sale) return null;
  return (
    <SaleTopBarStrip
      // A new sale slides in as a new bar.
      key={sale.id}
      sale={sale}
      onOpen={() => {
        trackFeatureEvent(SALE_BAR_EVENTS.click, { feature: SALE_BAR_FEATURE, tags: { sale: sale.id } });
        // The page, or the popup inside a room, where a link would end the call.
        openPro("sale_bar");
      }}
      onClose={() => {
        trackFeatureEvent(SALE_BAR_EVENTS.close, { feature: SALE_BAR_FEATURE, tags: { sale: sale.id } });
        try {
          window.localStorage.setItem(CLOSED_KEY, sale.id);
        } catch {
          // Closed for this page load at least.
        }
        setClosed(sale.id);
      }}
    />
  );
}
