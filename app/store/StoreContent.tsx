"use client";

import "./store.css";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import type { IconType } from "react-icons";
import { IoGameController } from "react-icons/io5";
import {
  MdArrowBack,
  MdArrowForward,
  MdBolt,
  MdBrush,
  MdChair,
  MdClose,
  MdComputer,
  MdFitnessCenter,
  MdHandshake,
  MdHeadphones,
  MdHistory,
  MdLocalFireDepartment,
  MdMenuBook,
  MdNewReleases,
  MdSearch,
  MdSettings,
  MdTrendingDown,
  MdTv,
  MdVerified,
  MdVideocam,
} from "react-icons/md";
import { useAuth } from "@/lib/AuthContext";
import { trackFeatureEvent } from "@/lib/features";
import { interestShares } from "@/lib/affiliateInterests";
import { useT, useTCount } from "@/lib/useI18n";
import { markFeatureUsed } from "@/components/NewBadge";
import {
  STORE_CATEGORIES,
  STORE_EVENTS,
  STORE_FEATURE,
  copyText,
  fetchStorefront,
  formatMoney,
  noteStoreClick,
  relativeTime,
  shopSlug,
  type StoreCategory,
  type StoreProduct,
  type StoreSection,
  type Storefront,
} from "@/lib/storefront";
import { Countdown } from "./StoreBits";
import { StoreHeroSlide, StoreProductCard } from "./StoreProductCard";

// The store page. The API sends the catalogue best-first and the sections it
// filled (see the API's storefront.ts); this draws them as a shop flyer and
// adds the browser's own parts: the "for you" shelf from the interest profile
// kept in this browser, filters and search (kept in the address, so a link
// to /store?c=gameplay opens on games).

const REFRESH_MS = 5 * 60 * 1000;
const HERO_ADVANCE_MS = 6000;
const GRID_PAGE = 24;
const CATEGORY_ROWS_MAX = 6;
const CATEGORY_ROW_MIN = 3;
const CHEAP_LIMITS = [50, 100];
const CHEAP_ROW_MIN = 4;

const CATEGORY_ICONS: Record<StoreCategory, IconType> = {
  gameplay: IoGameController,
  programacao: MdComputer,
  conversa: MdVideocam,
  musica: MdHeadphones,
  filmes: MdTv,
  trabalho: MdChair,
  estudos: MdMenuBook,
  esportes: MdFitnessCenter,
  arte: MdBrush,
};

const QUICKS = ["flash", "coupon", "shipping", "cheap"] as const;
type Quick = (typeof QUICKS)[number];
const SORTS = ["relevance", "discount", "price", "trending", "new"] as const;
type Sort = (typeof SORTS)[number];

type Filters = { category: StoreCategory | null; quick: Quick | null; q: string; sort: Sort; shop: string | null };
const NO_FILTERS: Filters = { category: null, quick: null, q: "", sort: "relevance", shop: null };

function isFiltered(f: Filters): boolean {
  return Boolean(f.category || f.quick || f.q.trim() || f.shop || f.sort !== "relevance");
}

function readUrlFilters(): Filters {
  const params = new URLSearchParams(window.location.search);
  const c = params.get("c");
  const f = params.get("f");
  const s = params.get("s");
  return {
    category: (STORE_CATEGORIES as readonly string[]).includes(c ?? "") ? (c as StoreCategory) : null,
    quick: (QUICKS as readonly string[]).includes(f ?? "") ? (f as Quick) : null,
    q: (params.get("q") ?? "").slice(0, 80),
    sort: (SORTS as readonly string[]).includes(s ?? "") ? (s as Sort) : "relevance",
    shop: params.get("loja")?.slice(0, 40) || null,
  };
}

function writeUrlFilters(f: Filters) {
  const params = new URLSearchParams();
  if (f.category) params.set("c", f.category);
  if (f.quick) params.set("f", f.quick);
  if (f.q.trim()) params.set("q", f.q.trim());
  if (f.sort !== "relevance") params.set("s", f.sort);
  if (f.shop) params.set("loja", f.shop);
  const query = params.toString();
  window.history.replaceState(window.history.state, "", query ? `?${query}` : window.location.pathname);
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
const FREE_SHIPPING_RE = /gr[aá]tis|free|gratuito/i;

function cheapLimit(products: StoreProduct[]): number {
  for (const limit of CHEAP_LIMITS) {
    if (products.filter((p) => p.price !== null && p.price <= limit).length >= CHEAP_ROW_MIN) return limit;
  }
  return CHEAP_LIMITS[CHEAP_LIMITS.length - 1];
}

function sortProducts(list: StoreProduct[], sort: Sort): StoreProduct[] {
  const out = list.slice();
  if (sort === "discount") out.sort((a, b) => (b.discountPercent ?? 0) - (a.discountPercent ?? 0));
  else if (sort === "price") out.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  else if (sort === "trending") out.sort((a, b) => b.clicksToday - a.clicksToday);
  else if (sort === "new") out.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

export function StoreContent() {
  const t = useT();
  const tc = useTCount();
  const { account } = useAuth();
  const [data, setData] = useState<Storefront | null>(null);
  const [failed, setFailed] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [shown, setShown] = useState(GRID_PAGE);
  const [profile, setProfile] = useState<[string, number][] | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // The time the list was last cut at: set on every fetch and when a deadline
  // passes, so ended offers drop off without waiting for the next fetch.
  const [now, setNow] = useState(() => Date.now());
  const toastTimer = useRef<number | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const fresh = await fetchStorefront(signal);
      setData(fresh);
      setNow(Date.now());
      setFailed(false);
    } catch (err) {
      if ((err as Error).name !== "AbortError") setFailed(true);
    }
  }, []);

  useEffect(() => {
    // The address and this browser's profile exist only here, after
    // hydration: reading them during render would draw the server's page
    // differently from the browser's first one.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFilters(readUrlFilters());
    setProfile(interestShares());
    const controller = new AbortController();
    void load(controller.signal);
    trackFeatureEvent(STORE_EVENTS.view);
    // Here, the menu's "NOVO" has done its job.
    markFeatureUsed(STORE_FEATURE);
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [load]);

  // At the next deadline (an offer ending, or the daily selection turning
  // over) drop what ended and fetch the new state.
  useEffect(() => {
    if (!data) return;
    const current = Date.now();
    const ends = [data.dailyEndsAt, ...data.products.map((p) => p.dealEndsAt ?? Infinity)].filter((at) => at > current);
    if (ends.length === 0) return;
    const wait = Math.min(Math.min(...ends) - current + 1000, 2 ** 31 - 1);
    const timer = window.setTimeout(() => {
      setNow(Date.now());
      void load();
    }, wait);
    return () => window.clearTimeout(timer);
  }, [data, load]);

  const updateFilters = useCallback((next: Partial<Filters>) => {
    setFilters((prev) => {
      const merged = { ...prev, ...next };
      writeUrlFilters(merged);
      return merged;
    });
    setShown(GRID_PAGE);
  }, []);

  // A search counts once it has settled for a moment, once per term.
  const lastSearch = useRef("");
  useEffect(() => {
    const term = filters.q.trim();
    if (!term || term === lastSearch.current) return;
    const timer = window.setTimeout(() => {
      lastSearch.current = term;
      trackFeatureEvent(STORE_EVENTS.search);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [filters.q]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const onCouponCopy = useCallback(
    (product: StoreProduct) => {
      if (!product.coupon) return;
      trackFeatureEvent(STORE_EVENTS.coupon, { tags: { shop: shopSlug(product.shop) } });
      showToast(t("store.couponCopiedToast", { code: product.coupon }));
    },
    [showToast, t]
  );

  // Opening a product: counted, and its coupon goes to the clipboard on the
  // way out, so it is there to paste at the store's checkout.
  const onOpen = useCallback(
    (product: StoreProduct, section: StoreSection) => {
      noteStoreClick(product, section);
      if (product.coupon) {
        void copyText(product.coupon).then((ok) => {
          if (ok) onCouponCopy(product);
        });
      }
    },
    [onCouponCopy]
  );

  // Everything still on offer (a deadline may have passed since the fetch).
  const products = useMemo(
    () => (data ? data.products.filter((p) => !p.dealEndsAt || p.dealEndsAt > now) : []),
    [data, now]
  );

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const pick = useCallback(
    (ids: string[] | undefined) => (ids ?? []).map((id) => byId.get(id)).filter((p): p is StoreProduct => Boolean(p)),
    [byId]
  );

  const cheap = useMemo(() => cheapLimit(products), [products]);
  const shops = useMemo(() => [...new Set(products.map((p) => p.shop).filter(Boolean))].sort(), [products]);
  const categoryCounts = useMemo(() => {
    const counts = new Map<StoreCategory, number>();
    for (const p of products) {
      for (const c of p.categories) {
        if ((STORE_CATEGORIES as readonly string[]).includes(c)) counts.set(c as StoreCategory, (counts.get(c as StoreCategory) ?? 0) + 1);
      }
    }
    return counts;
  }, [products]);
  // Categories in this person's order (the interest profile), then by size.
  const categories = useMemo(() => {
    const rank = new Map((profile ?? []).map(([id], i) => [id, i]));
    return [...categoryCounts.keys()].sort(
      (a, b) => (rank.get(a) ?? 99) - (rank.get(b) ?? 99) || (categoryCounts.get(b) ?? 0) - (categoryCounts.get(a) ?? 0)
    );
  }, [categoryCounts, profile]);

  const filtered = useMemo(() => {
    const term = fold(filters.q.trim());
    const list = products.filter((p) => {
      if (filters.category && !p.categories.includes(filters.category)) return false;
      if (filters.shop && p.shop !== filters.shop) return false;
      if (filters.quick === "flash" && !p.dealEndsAt) return false;
      if (filters.quick === "coupon" && !p.coupon) return false;
      if (filters.quick === "shipping" && !FREE_SHIPPING_RE.test(p.shipping)) return false;
      if (filters.quick === "cheap" && (p.price === null || p.price > cheap)) return false;
      if (term) {
        const haystack = fold(`${p.title} ${p.shop} ${p.categories.map((c) => t(`store.category.${c}`)).join(" ")}`);
        if (!term.split(/\s+/).every((word) => haystack.includes(word))) return false;
      }
      return true;
    });
    return sortProducts(list, filters.sort);
  }, [products, filters, cheap, t]);

  const filtering = isFiltered(filters);
  const maxDiscount = Math.max(0, ...products.map((p) => p.discountPercent ?? 0));
  const lastChecked = Math.max(0, ...products.map((p) => p.priceSeenAt ?? 0));
  const isAdmin = Boolean(account?.flags.includes("ADMIN"));

  const featured = pick(data?.sections.featured);
  const flash = pick(data?.sections.flash);
  const daily = pick(data?.sections.daily);
  const lowest = pick(data?.sections.lowest);
  const trending = pick(data?.sections.trending);
  const fresh = pick(data?.sections.fresh);
  const topInterest = (profile ?? []).map(([id]) => id).find((id) => categoryCounts.has(id as StoreCategory));
  const forYou = topInterest ? products.filter((p) => p.categories.includes(topInterest)).slice(0, 12) : [];
  const cheapRow = products
    .filter((p) => p.price !== null && p.price <= cheap)
    .sort((a, b) => (b.discountPercent ?? 0) - (a.discountPercent ?? 0))
    .slice(0, 12);
  const cheapLabel = formatMoney(cheap, products[0]?.currency || "BRL").replace(/[.,]00$/, "");

  const cardProps = { onOpen, onCouponCopy };

  function pickCategory(category: StoreCategory | null) {
    updateFilters({ category, quick: null });
    if (category) trackFeatureEvent(STORE_EVENTS.filter, { tags: { category } });
    document.getElementById("store-shelves")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function pickQuick(quick: Quick | null) {
    updateFilters({ quick, category: null });
    if (quick) trackFeatureEvent(STORE_EVENTS.filter, { tags: { category: quick } });
    document.getElementById("store-shelves")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="store-root flex flex-1 flex-col">
      <Masthead
        data={data}
        featured={featured}
        count={products.length}
        maxDiscount={maxDiscount}
        lastChecked={lastChecked}
        {...cardProps}
      />
      {products.length > 0 && <Ticker products={products} />}

      {/* The filters stay under the site's header while scrolling. */}
      <div className="sticky top-14 z-20 border-b border-[var(--st-line)] bg-[var(--st-paper)]/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 px-4 py-2.5">
          <div className="flex gap-2">
            <label className="st-chip flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-2">
              <MdSearch className="st-muted h-5 w-5 shrink-0" aria-hidden />
              <input
                type="search"
                value={filters.q}
                onChange={(e) => updateFilters({ q: e.target.value.slice(0, 80) })}
                placeholder={t("store.searchPlaceholder")}
                aria-label={t("store.searchPlaceholder")}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-[var(--st-muted)]"
              />
              {filters.q && (
                <button type="button" onClick={() => updateFilters({ q: "" })} aria-label={t("store.clearSearch")}>
                  <MdClose className="st-muted h-4 w-4" />
                </button>
              )}
            </label>
            <select
              value={filters.sort}
              onChange={(e) => updateFilters({ sort: e.target.value as Sort })}
              aria-label={t("store.sort.label")}
              className="st-chip w-28 shrink-0 rounded-xl px-2 text-sm font-semibold sm:w-auto sm:px-3"
            >
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t(`store.sort.${s}`)}
                </option>
              ))}
            </select>
            {shops.length > 1 && (
              <select
                value={filters.shop ?? ""}
                onChange={(e) => updateFilters({ shop: e.target.value || null })}
                aria-label={t("store.allShops")}
                className="st-chip hidden shrink-0 rounded-xl px-3 text-sm font-semibold sm:block"
              >
                <option value="">{t("store.allShops")}</option>
                {shops.map((shop) => (
                  <option key={shop} value={shop}>
                    {shop}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="st-row -mx-4 flex gap-1.5 overflow-x-auto px-4">
            <Chip pressed={!filters.category && !filters.quick} onClick={() => pickCategory(null)}>
              {t("store.filter.all")}
            </Chip>
            {flash.length > 0 && (
              <Chip pressed={filters.quick === "flash"} onClick={() => pickQuick(filters.quick === "flash" ? null : "flash")}>
                <MdBolt className="h-4 w-4 text-[var(--st-red)]" aria-hidden />
                {t("store.filter.flash")}
              </Chip>
            )}
            {products.some((p) => p.coupon) && (
              <Chip pressed={filters.quick === "coupon"} onClick={() => pickQuick(filters.quick === "coupon" ? null : "coupon")}>
                {t("store.filter.coupon")}
              </Chip>
            )}
            {products.some((p) => FREE_SHIPPING_RE.test(p.shipping)) && (
              <Chip
                pressed={filters.quick === "shipping"}
                onClick={() => pickQuick(filters.quick === "shipping" ? null : "shipping")}
              >
                {t("store.filter.freeShipping")}
              </Chip>
            )}
            <Chip pressed={filters.quick === "cheap"} onClick={() => pickQuick(filters.quick === "cheap" ? null : "cheap")}>
              {t("store.filter.cheap", { price: cheapLabel })}
            </Chip>
            {categories.map((c) => {
              const Icon = CATEGORY_ICONS[c];
              return (
                <Chip key={c} pressed={filters.category === c} onClick={() => pickCategory(filters.category === c ? null : c)}>
                  <Icon className="h-4 w-4" aria-hidden />
                  {t(`store.category.${c}`)}
                </Chip>
              );
            })}
          </div>
        </div>
      </div>

      <main id="store-shelves" className="mx-auto flex w-full max-w-6xl scroll-mt-32 flex-col gap-10 px-4 pb-16 pt-6">
        {failed && !data ? (
          <div className="st-card items-center gap-3 p-8 text-center">
            <p className="font-semibold">{t("store.loadError")}</p>
            <button type="button" onClick={() => void load()} className="st-cta rounded-lg px-4 py-2 text-sm font-bold">
              {t("store.retry")}
            </button>
          </div>
        ) : !data ? (
          <SkeletonShelf />
        ) : products.length === 0 ? (
          <p className="st-card p-8 text-center font-semibold">{t("store.empty")}</p>
        ) : filtering ? (
          <section>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="st-display text-3xl">{tc("store.results", filtered.length)}</h2>
              <button
                type="button"
                onClick={() => updateFilters(NO_FILTERS)}
                className="text-sm font-semibold underline underline-offset-2"
              >
                {t("store.clearFilters")}
              </button>
            </div>
            {filtered.length === 0 ? (
              <p className="st-card p-8 text-center font-semibold">{t("store.noResults")}</p>
            ) : (
              <Grid
                products={filtered.slice(0, shown)}
                section={filters.q.trim() ? "search" : "grid"}
                more={filtered.length > shown ? () => setShown((n) => n + GRID_PAGE) : null}
                {...cardProps}
              />
            )}
          </section>
        ) : (
          <>
            {flash.length > 0 && (
              <section className="st-flash -mx-4 px-4 py-6 text-white sm:mx-0 sm:rounded-2xl sm:px-6">
                <ShelfHeading
                  icon={MdBolt}
                  title={t("store.section.flash")}
                  hint={t("store.section.flashHint")}
                  tone="light"
                  action={flash.length > 4 ? { label: t("store.seeAll"), onClick: () => pickQuick("flash") } : undefined}
                />
                <Row products={flash} section="flash" {...cardProps} />
              </section>
            )}

            {daily.length > 0 && (
              <section>
                <ShelfHeading
                  icon={MdLocalFireDepartment}
                  title={t("store.section.daily")}
                  right={
                    <span className="flex items-center gap-2 text-xs font-bold uppercase">
                      <span className="st-muted hidden sm:inline">{t("store.section.dailyNext")}</span>
                      <Countdown endsAt={data.dailyEndsAt} className="text-sm" />
                    </span>
                  }
                />
                {/* Eight picks: four columns at most, so they make two full rows. */}
                <Grid products={daily} section="daily" maxColumns={4} {...cardProps} />
              </section>
            )}

            {lowest.length > 0 && (
              <Shelf
                icon={MdTrendingDown}
                title={t("store.section.lowest")}
                hint={t("store.section.lowestHint")}
                products={lowest}
                section="lowest"
                {...cardProps}
              />
            )}

            {trending.length > 0 && (
              <Shelf
                icon={MdLocalFireDepartment}
                title={t("store.section.trending")}
                hint={t("store.section.trendingHint")}
                products={trending}
                section="trending"
                {...cardProps}
              />
            )}

            {forYou.length >= CATEGORY_ROW_MIN && (
              <Shelf
                icon={MdVerified}
                title={t("store.section.forYou")}
                hint={t("store.section.forYouHint")}
                products={forYou}
                section="foryou"
                {...cardProps}
              />
            )}

            {cheapRow.length >= CHEAP_ROW_MIN && (
              <Shelf
                title={t("store.section.cheap", { price: cheapLabel })}
                hint={t("store.section.cheapHint")}
                products={cheapRow}
                section="cheap"
                action={{ label: t("store.seeAll"), onClick: () => pickQuick("cheap") }}
                {...cardProps}
              />
            )}

            {categories
              .filter((c) => (categoryCounts.get(c) ?? 0) >= CATEGORY_ROW_MIN)
              .slice(0, CATEGORY_ROWS_MAX)
              .map((c) => (
                <Shelf
                  key={c}
                  icon={CATEGORY_ICONS[c]}
                  title={t(`store.category.${c}`)}
                  products={products.filter((p) => p.categories.includes(c)).slice(0, 12)}
                  section="category"
                  action={{ label: t("store.seeAll"), onClick: () => pickCategory(c) }}
                  {...cardProps}
                />
              ))}

            {fresh.length > 0 && (
              <Shelf
                icon={MdNewReleases}
                title={t("store.section.fresh")}
                products={fresh}
                section="fresh"
                {...cardProps}
              />
            )}

            <section>
              <ShelfHeading title={t("store.section.all")} />
              <Grid
                products={products.slice(0, shown)}
                section="grid"
                more={products.length > shown ? () => setShown((n) => n + GRID_PAGE) : null}
                {...cardProps}
              />
            </section>
          </>
        )}

        <HowItWorks />
      </main>

      {isAdmin && (
        <Link
          href="/admin?tab=store"
          className="st-cta fixed bottom-20 right-4 z-30 flex items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-bold shadow-lg lg:bottom-6"
        >
          <MdSettings className="h-4 w-4" aria-hidden />
          {t("store.manage")}
        </Link>
      )}

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center px-4 lg:bottom-8">
          <p role="status" className="st-toast st-tag-black rounded-xl px-4 py-3 text-sm font-semibold shadow-lg">
            {toast}
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function Masthead({
  data,
  featured,
  count,
  maxDiscount,
  lastChecked,
  onOpen,
  onCouponCopy,
}: {
  data: Storefront | null;
  featured: StoreProduct[];
  count: number;
  maxDiscount: number;
  lastChecked: number;
  onOpen: (product: StoreProduct, section: StoreSection) => void;
  onCouponCopy: (product: StoreProduct) => void;
}) {
  const t = useT();
  const tc = useTCount();
  const word = t("store.title");
  const campaign = data?.campaign ?? null;
  const [now] = useState(() => Date.now());
  return (
    <section className="st-masthead">
      <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 pb-12 pt-7 sm:pt-10 lg:grid-cols-[1fr_1.2fr] lg:items-center">
        <div className="min-w-0">
          <span className="st-tag-black inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-extrabold">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.png" alt="" className="h-4 w-4" />
            {t("common.golive")}
          </span>
          <h1 className="st-display st-word mt-3 text-[clamp(4.2rem,17vw,8.5rem)]" aria-label={word}>
            {[...word].map((ch, i) => (
              <span key={i} aria-hidden style={{ animationDelay: `${i * 55}ms` }}>
                {ch}
              </span>
            ))}
          </h1>
          <p className="mt-4 max-w-md text-base font-medium text-white sm:text-lg">{t("store.subtitle")}</p>

          {data && count > 0 && (
            <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-white/90">
              <span>{tc("store.statOffers", count)}</span>
              {maxDiscount > 0 && (
                <span className="rounded bg-[var(--st-yellow)] px-1.5 py-0.5 font-extrabold text-[#17140f]">
                  {t("store.statUpTo", { percent: maxDiscount })}
                </span>
              )}
              {lastChecked > 0 && (
                <span className="flex items-center gap-1">
                  <MdHistory className="h-4 w-4" aria-hidden />
                  {t("store.statChecked", { when: relativeTime(lastChecked, now) })}
                </span>
              )}
            </p>
          )}

          {campaign && (
            <div className="mt-5 inline-flex max-w-full flex-col gap-1.5 rounded-xl border-2 border-[#17140f] bg-[var(--st-yellow)] px-4 py-3 text-[#17140f] shadow-[5px_5px_0_#17140f]">
              <p className="st-display text-3xl uppercase">{campaign.title}</p>
              {campaign.subtitle && <p className="text-sm font-semibold">{campaign.subtitle}</p>}
              {campaign.endsAt && (
                <p className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase">
                  {t("store.campaignEndsIn")}
                  <Countdown endsAt={campaign.endsAt} className="text-sm" />
                </p>
              )}
            </div>
          )}
        </div>

        {!data ? (
          <div className="st-skeleton h-[28rem] rounded-2xl sm:h-80" />
        ) : featured.length > 0 ? (
          <HeroCarousel products={featured} onOpen={onOpen} onCouponCopy={onCouponCopy} />
        ) : null}
      </div>
    </section>
  );
}

function HeroCarousel({
  products,
  onOpen,
  onCouponCopy,
}: {
  products: StoreProduct[];
  onOpen: (product: StoreProduct, section: StoreSection) => void;
  onCouponCopy: (product: StoreProduct) => void;
}) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  // Stops advancing for good once the person takes over (a swipe, the
  // arrows, a dot), and for as long as a mouse rests on it.
  const [held, setHeld] = useState(false);
  const [hovered, setHovered] = useState(false);

  const go = useCallback((i: number) => {
    const el = track.current;
    if (!el) return;
    const next = (i + products.length) % products.length;
    el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
  }, [products.length]);

  useEffect(() => {
    if (held || hovered || products.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") go(index + 1);
    }, HERO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [held, hovered, index, go, products.length]);

  return (
    <div
      className="relative min-w-0"
      onPointerEnter={(e) => e.pointerType === "mouse" && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onTouchStart={() => setHeld(true)}
    >
      <div
        ref={track}
        onScroll={(e) => {
          const el = e.currentTarget;
          setIndex(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
        }}
        className="st-row flex overflow-x-auto rounded-2xl"
        aria-roledescription="carousel"
      >
        {products.map((p, i) => (
          <div
            key={p.id}
            className="w-full shrink-0 px-0.5 py-0.5"
            aria-roledescription="slide"
            aria-label={t("store.slide", { index: i + 1, total: products.length })}
          >
            <StoreHeroSlide product={p} active={i === index} onOpen={onOpen} onCouponCopy={onCouponCopy} />
          </div>
        ))}
      </div>
      {products.length > 1 && (
        <div className="mt-4 flex items-center justify-between gap-3">
          <div className="flex gap-1.5">
            {products.map((p, i) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setHeld(true);
                  go(i);
                }}
                aria-label={t("store.slide", { index: i + 1, total: products.length })}
                aria-current={i === index}
                className={`h-2.5 rounded-full border-2 border-[#17140f] transition-all ${
                  i === index ? "w-7 bg-[var(--st-yellow)]" : "w-2.5 bg-white/70"
                }`}
              />
            ))}
          </div>
          <div className="flex gap-2">
            {[
              { label: t("store.prev"), Icon: MdArrowBack, step: -1 },
              { label: t("store.next"), Icon: MdArrowForward, step: 1 },
            ].map(({ label, Icon, step }) => (
              <button
                key={step}
                type="button"
                onClick={() => {
                  setHeld(true);
                  go(index + step);
                }}
                aria-label={label}
                className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-[#17140f] bg-[var(--st-yellow)] text-[#17140f] shadow-[3px_3px_0_#17140f] transition active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
              >
                <Icon className="h-5 w-5" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The yellow strip of real deals running across the page, like a flyer's banner. */
function Ticker({ products }: { products: StoreProduct[] }) {
  const t = useT();
  const items = useMemo(() => {
    const out: string[] = [];
    for (const p of products.slice(0, 16)) {
      const name = p.title.split(/\s+/).slice(0, 5).join(" ");
      if (p.discountPercent) out.push(`${name} ${t("store.ticker.off", { percent: p.discountPercent })}`);
      else if (p.price !== null) out.push(`${name} ${formatMoney(p.price, p.currency)}`);
      if (p.coupon) out.push(t("store.ticker.coupon", { code: p.coupon }));
    }
    return out;
  }, [products, t]);
  if (items.length === 0) return null;
  const run = (hidden: boolean) => (
    <div aria-hidden={hidden} className="flex shrink-0 items-center">
      {items.map((item, i) => (
        <span key={i} className="st-condensed flex items-center whitespace-nowrap px-4 py-2 text-sm font-extrabold uppercase">
          {item}
          <span className="ml-8 text-[var(--st-red)]" aria-hidden>
            ✦
          </span>
        </span>
      ))}
    </div>
  );
  return (
    <div
      className="st-ticker"
      style={{ "--st-ticker-duration": `${Math.max(20, items.length * 4)}s` } as React.CSSProperties}
    >
      <div className="st-ticker-track">
        {run(false)}
        {run(true)}
      </div>
    </div>
  );
}

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className="st-chip flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-semibold transition"
    >
      {children}
    </button>
  );
}

function ShelfHeading({
  icon: Icon,
  title,
  hint,
  right,
  action,
  tone = "ink",
}: {
  icon?: IconType;
  title: string;
  hint?: string;
  right?: ReactNode;
  action?: { label: string; onClick: () => void };
  tone?: "ink" | "light";
}) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="st-display flex items-center gap-2 text-[2rem] uppercase sm:text-[2.5rem]">
          {Icon && (
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                tone === "light" ? "bg-[var(--st-yellow)] text-[#17140f]" : "bg-[var(--st-red)] text-white"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden />
            </span>
          )}
          <span className="min-w-0">{title}</span>
        </h2>
        {hint && <p className={`mt-1 text-sm ${tone === "light" ? "text-white/90" : "st-muted"}`}>{hint}</p>}
      </div>
      {right}
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className={`flex shrink-0 items-center gap-1 text-sm font-bold underline underline-offset-4 ${
            tone === "light" ? "text-white" : ""
          }`}
        >
          {action.label}
          <MdArrowForward className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

type CardHandlers = {
  onOpen: (product: StoreProduct, section: StoreSection) => void;
  onCouponCopy: (product: StoreProduct) => void;
};

function Row({ products, section, onOpen, onCouponCopy }: { products: StoreProduct[]; section: StoreSection } & CardHandlers) {
  return (
    <div className="st-row -mx-4 flex gap-3 overflow-x-auto px-4 pb-2 pt-1 sm:mx-0 sm:px-0">
      {products.map((p) => (
        <div key={p.id} className="w-[46%] shrink-0 sm:w-[31%] lg:w-[19%]">
          <StoreProductCard product={p} section={section} onOpen={onOpen} onCouponCopy={onCouponCopy} />
        </div>
      ))}
    </div>
  );
}

function Shelf({
  icon,
  title,
  hint,
  products,
  section,
  action,
  onOpen,
  onCouponCopy,
}: {
  icon?: IconType;
  title: string;
  hint?: string;
  products: StoreProduct[];
  section: StoreSection;
  action?: { label: string; onClick: () => void };
} & CardHandlers) {
  return (
    <section>
      <ShelfHeading icon={icon} title={title} hint={hint} action={action} />
      <Row products={products} section={section} onOpen={onOpen} onCouponCopy={onCouponCopy} />
    </section>
  );
}

function Grid({
  products,
  section,
  more,
  maxColumns = 5,
  onOpen,
  onCouponCopy,
}: {
  products: StoreProduct[];
  section: StoreSection;
  more?: (() => void) | null;
  maxColumns?: 4 | 5;
} & CardHandlers) {
  const t = useT();
  return (
    <>
      <div
        className={`grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 ${maxColumns === 5 ? "xl:grid-cols-5" : ""}`}
      >
        {products.map((p) => (
          <StoreProductCard key={p.id} product={p} section={section} onOpen={onOpen} onCouponCopy={onCouponCopy} />
        ))}
      </div>
      {more && (
        <div className="mt-6 flex justify-center">
          <button type="button" onClick={more} className="st-cta rounded-xl px-6 py-3 text-sm font-bold">
            {t("store.seeMore")}
          </button>
        </div>
      )}
    </>
  );
}

function SkeletonShelf() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-hidden>
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="st-skeleton aspect-[3/5] rounded-[14px]" />
      ))}
    </div>
  );
}

function HowItWorks() {
  const t = useT();
  const items: { icon: IconType; title: string; text: string }[] = [
    { icon: MdHistory, title: t("store.how.checkedTitle"), text: t("store.how.checkedText") },
    { icon: MdTrendingDown, title: t("store.how.realTitle"), text: t("store.how.realText") },
    { icon: MdHandshake, title: t("store.how.affiliateTitle"), text: t("store.how.affiliateText") },
  ];
  return (
    <section className="mt-4 border-t-2 border-dashed border-[var(--st-line)] pt-8">
      <h2 className="st-display text-3xl uppercase">{t("store.how.title")}</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        {items.map(({ icon: Icon, title, text }, i) => (
          <div key={title} className="flex gap-3">
            <span className="st-display flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[var(--st-ink)] text-xl">
              {i + 1}
            </span>
            <div>
              <p className="flex items-center gap-1.5 font-bold">
                <Icon className="h-4 w-4" aria-hidden />
                {title}
              </p>
              <p className="st-muted mt-1 text-sm leading-relaxed">{text}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
