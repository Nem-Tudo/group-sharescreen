import type { Metadata } from "next";
import { Archivo } from "next/font/google";
import { pageMetadata } from "@/lib/seo";
import { translate } from "@/lib/i18n";
import { SiteHeader } from "@/components/SiteHeader";
import { StoreContent } from "./StoreContent";

// The store: affiliate deals laid out as a shop flyer. See StoreContent for
// the page and the API's storefront.ts for how the sections fill themselves.

// Loaded on this route alone. Archivo's width axis gives the condensed,
// heavy flyer lettering (OFERTAS, the prices).
const display = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-store-display",
  display: "swap",
});

export const metadata: Metadata = pageMetadata({
  path: "/store",
  title: translate("store.meta.title"),
  description: translate("store.meta.description"),
  keywords: ["ofertas", "promoções", "cupom de desconto", "mercado livre ofertas", "shopee ofertas", "ofertas do dia"],
  card: {
    get title() {
      return translate("store.meta.cardTitle");
    },
    get subtitle() {
      return translate("store.meta.cardSubtitle");
    },
    get badge() {
      return translate("store.meta.cardBadge");
    },
  },
});

export default function StorePage() {
  return (
    <div className={`${display.variable} flex flex-1 flex-col`}>
      <SiteHeader />
      <StoreContent />
    </div>
  );
}
