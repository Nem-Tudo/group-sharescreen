"use client";

import { MdArrowForward, MdLocalFireDepartment, MdStar, MdTrendingDown } from "react-icons/md";
import { useT, useTCount } from "@/lib/useI18n";
import { productStoreColors } from "@/lib/affiliateProducts";
import { compactCount, formatMoney, type StoreProduct, type StoreSection } from "@/lib/storefront";
import { Burst, Countdown, CouponTicket, Price, Sparkline } from "./StoreBits";

// "N pessoas foram ver hoje" only from this many: below it the number is
// noise, and a "1 pessoa" under a deal argues against it.
const SEEN_TODAY_MIN = 5;

export type OpenProduct = (product: StoreProduct, section: StoreSection) => void;

function ShopChip({ shop }: { shop: string }) {
  if (!shop) return null;
  const colors = productStoreColors(shop);
  return (
    <span
      className={`max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-bold ${colors ? "" : "bg-zinc-900 text-white"}`}
      style={colors ?? undefined}
    >
      {shop}
    </span>
  );
}

function Proof({ product }: { product: StoreProduct }) {
  const t = useT();
  if (product.rating === null && product.sales === null) return null;
  return (
    <p className="st-muted mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px]">
      {product.rating !== null && (
        <span className="inline-flex items-center gap-0.5 font-semibold text-[var(--st-ink)]">
          <MdStar className="h-3.5 w-3.5 text-amber-500" aria-hidden />
          {product.rating.toFixed(1)}
          {product.ratingCount ? <span className="st-muted font-normal">({compactCount(product.ratingCount)})</span> : null}
        </span>
      )}
      {product.sales !== null && <span>{t("store.sold", { count: compactCount(product.sales) })}</span>}
    </p>
  );
}

/** The line that says why this price is good, from this side's own history. */
function PriceEvidence({ product }: { product: StoreProduct }) {
  const t = useT();
  if (product.lowest30) {
    return (
      <p className="st-green mt-1 flex items-center gap-1.5 text-[11px] font-bold">
        <Sparkline values={product.history} className="shrink-0" />
        <span>{t("store.lowest30")}</span>
      </p>
    );
  }
  if (product.usualPrice !== null) {
    return (
      <p className="st-green mt-1 flex items-center gap-1 text-[11px] font-semibold">
        <MdTrendingDown className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>{t("store.usually", { price: formatMoney(product.usualPrice, product.currency) })}</span>
      </p>
    );
  }
  return null;
}

/** A product on a shelf: photo on white, the burst, the price, the way to it. */
export function StoreProductCard({
  product,
  section,
  onOpen,
  onCouponCopy,
}: {
  product: StoreProduct;
  section: StoreSection;
  onOpen: OpenProduct;
  onCouponCopy: (product: StoreProduct) => void;
}) {
  const t = useT();
  const tc = useTCount();
  const percent = product.discountPercent;
  return (
    <article className="st-card h-full">
      <div className="st-photo aspect-square w-full">
        {product.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={product.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-contain p-3"
          />
        ) : (
          <div className="flex h-full items-center justify-center p-4 text-center text-sm font-semibold text-zinc-500">
            {product.shop}
          </div>
        )}
        {percent ? <Burst percent={percent} size={54} className="absolute left-1.5 top-1.5" /> : null}
        {!percent && product.badge ? (
          <span className="absolute left-2 top-2 max-w-[80%] truncate rounded-md bg-[var(--st-red)] px-2 py-0.5 text-[10px] font-bold text-white">
            {product.badge}
          </span>
        ) : null}
        {/* Top right: the burst has the left corner, the timer the bottom edge. */}
        <span className="absolute right-2 top-2 flex max-w-[58%]">
          <ShopChip shop={product.shop} />
        </span>
        {product.dealEndsAt && (
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-[#17140f] px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-[var(--st-yellow)]">
            <span>{t("store.endsIn")}</span>
            <Countdown endsAt={product.dealEndsAt} variant="inline" className="text-[11px] text-white" />
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col p-3">
        <h3 className="line-clamp-2 text-[13px] font-semibold leading-snug">
          <a
            href={product.url}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={() => onOpen(product, section)}
            className="st-stretched outline-none"
          >
            {product.title}
          </a>
        </h3>
        <Proof product={product} />

        {product.price !== null && (
          <div className="mt-2">
            {product.originalPrice !== null && (
              <p className="st-muted text-[11px] leading-none">
                {t("store.was")} <span className="line-through">{formatMoney(product.originalPrice, product.currency)}</span>
              </p>
            )}
            <div className="mt-0.5 flex items-end gap-1.5">
              <Price value={product.price} currency={product.currency} size="sm" />
              {percent ? <span className="st-red st-display mb-1 text-sm">-{percent}%</span> : null}
            </div>
          </div>
        )}
        {product.note && <p className="st-muted mt-0.5 line-clamp-1 text-[11px]">{product.note}</p>}
        <PriceEvidence product={product} />
        {product.shipping && <p className="st-green mt-0.5 text-[11px] font-semibold">{product.shipping}</p>}

        <div className="mt-auto flex flex-col gap-2 pt-3">
          {product.clicksToday >= SEEN_TODAY_MIN && (
            <p className="flex items-center gap-1 text-[11px] font-semibold text-orange-600 dark:text-orange-400">
              <MdLocalFireDepartment className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {tc("store.seenToday", product.clicksToday)}
            </p>
          )}
          {product.coupon && <CouponTicket code={product.coupon} onCopy={() => onCouponCopy(product)} />}
          <span aria-hidden className="st-cta flex items-center justify-center gap-1 rounded-lg px-3 py-2 text-sm font-bold transition">
            {product.buttonLabel || t("store.cta")}
            <MdArrowForward className="h-4 w-4" />
          </span>
        </div>
      </div>
    </article>
  );
}

/** One of the masthead's big slides: the yellow price sticker stamps in when shown. */
export function StoreHeroSlide({
  product,
  active,
  onOpen,
  onCouponCopy,
}: {
  product: StoreProduct;
  active: boolean;
  onOpen: OpenProduct;
  onCouponCopy: (product: StoreProduct) => void;
}) {
  const t = useT();
  const percent = product.discountPercent;
  return (
    <article className="st-card h-full border-[#17140f] text-[var(--st-ink)] sm:flex-row">
      <div className="st-photo h-56 w-full shrink-0 sm:h-auto sm:min-h-80 sm:w-[52%]">
        {product.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={product.imageUrl} alt="" decoding="async" className="h-full w-full object-contain p-5" />
        )}
        {percent ? <Burst percent={percent} size={78} className="absolute left-3 top-3" /> : null}
        <span className="absolute bottom-3 left-3 flex max-w-[calc(100%-1.5rem)]">
          <ShopChip shop={product.shop} />
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col p-4 sm:p-5">
        <h3 className="line-clamp-3 text-base font-bold leading-snug sm:text-lg">
          <a
            href={product.url}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={() => onOpen(product, "hero")}
            className="st-stretched outline-none"
          >
            {product.title}
          </a>
        </h3>
        <Proof product={product} />
        {product.price !== null && (
          // Re-keyed when the slide comes in, so the sticker stamps every time.
          <div key={active ? "on" : "off"} className={`mt-4 self-start ${active ? "st-stamp" : ""}`}>
            <div className="st-price-tag rounded-lg px-3 pb-1.5 pt-2">
              {product.originalPrice !== null && (
                <p className="text-[11px] font-semibold leading-none">
                  {t("store.was")} <span className="line-through">{formatMoney(product.originalPrice, product.currency)}</span>
                </p>
              )}
              <Price value={product.price} currency={product.currency} size="md" className="mt-1" />
            </div>
          </div>
        )}
        {product.note && <p className="st-muted mt-3 line-clamp-1 text-xs">{product.note}</p>}
        <PriceEvidence product={product} />
        {product.shipping && <p className="st-green mt-0.5 text-xs font-semibold">{product.shipping}</p>}
        <div className="mt-auto flex flex-col gap-2 pt-4">
          {product.dealEndsAt && (
            <p className="flex items-center justify-between gap-2 text-xs font-bold uppercase">
              <span className="st-red">{t("store.endsIn")}</span>
              <Countdown endsAt={product.dealEndsAt} className="text-sm" />
            </p>
          )}
          {product.coupon && <CouponTicket code={product.coupon} onCopy={() => onCouponCopy(product)} />}
          <span
            aria-hidden
            className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--st-red)] px-4 py-3 text-base font-extrabold text-white"
          >
            {product.buttonLabel || t("store.cta")}
            <MdArrowForward className="h-5 w-5" />
          </span>
        </div>
      </div>
    </article>
  );
}
