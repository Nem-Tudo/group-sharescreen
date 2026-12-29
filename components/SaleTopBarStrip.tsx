"use client";

import type { ScheduledSale } from "@/lib/saleSchedule";
import { formatCountdown, saleLook, useCountdown } from "@/lib/proSale";
import { LOCALE_TAGS } from "@/lib/i18n";
import { useLocale, useT } from "@/lib/useI18n";

// The bar itself (SaleTopBar decides whether it shows). ProSaleBanner's look in
// one strip: the wall calendar losing a page over and over (30 to 31 at year
// end, 31 DEZ to 01 JAN at new year), a clock counting down, and an edge of
// coloured paper that keeps running underneath.

const KEYFRAMES = `
@keyframes sale-tb-in { from { transform: translateY(-100%); } to { transform: none; } }
@keyframes sale-tb-text { from { opacity: 0; transform: translateX(-12px); } to { opacity: 1; transform: none; } }
@keyframes sale-tb-tear {
  0%, 38% { transform: none; opacity: 1; }
  46% { transform: rotate(-9deg) translateY(1px); opacity: 1; }
  64% { transform: rotate(28deg) translate(16px, 46px); opacity: 0; }
  65%, 96% { transform: none; opacity: 0; }
  100% { transform: none; opacity: 1; }
}
@keyframes sale-tb-pop { 0%, 60%, 100% { transform: rotate(-4deg) scale(1); } 68% { transform: rotate(3deg) scale(1.16); } 78% { transform: rotate(-4deg) scale(1); } }
@keyframes sale-tb-edge { to { background-position: 160px 0; } }
@keyframes sale-tb-shine { 0% { transform: translateX(-120%) skewX(-20deg); } 60%, 100% { transform: translateX(320%) skewX(-20deg); } }
.sale-tb { animation: sale-tb-in 0.45s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
.sale-tb-text { animation: sale-tb-text 0.4s 0.35s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
.sale-tb-tear { transform-origin: 0 0; animation: sale-tb-tear 4.5s 0.8s ease-in infinite; }
.sale-tb-pop { transform: rotate(-4deg); animation: sale-tb-pop 4.5s 0.8s ease-in-out infinite; }
.sale-tb-edge { background-size: 160px 100%; animation: sale-tb-edge 4s linear infinite; }
.sale-tb-cta { position: relative; overflow: hidden; }
.sale-tb-cta::after {
  content: ""; position: absolute; inset: 0 auto 0 0; width: 35%;
  background: linear-gradient(90deg, transparent, rgba(255,255,255,0.55), transparent);
  animation: sale-tb-shine 2.8s 1.2s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .sale-tb, .sale-tb-text, .sale-tb-pop, .sale-tb-edge { animation: none; }
  .sale-tb-tear, .sale-tb-cta::after { display: none; }
}
`;

const SKINS = {
  fimdeano2026: {
    bar: "bg-[#14245C] text-white",
    accent: "text-[#FFC94D]",
    muted: "text-white/80",
    percent: "bg-[#FFC94D] text-[#14245C]",
    cell: "bg-white/10",
    cta: "bg-[#FFC94D] text-[#14245C]",
    close: "text-white/75 hover:bg-white/10 hover:text-white",
    edge: "linear-gradient(90deg, #FFC94D 0 40px, #ffffff 0 80px, #D7372A 0 120px, #ffffff 0 160px)",
  },
  anonovo2027: {
    bar: "bg-[#FFFDF6] text-[#1C1B19]",
    accent: "text-[#C9301F]",
    muted: "text-[#1C1B19]/75",
    percent: "bg-[#E8412F] text-white",
    cell: "bg-[#1C1B19]/[0.07]",
    cta: "bg-[#C9301F] text-white",
    close: "text-[#1C1B19]/70 hover:bg-[#1C1B19]/10 hover:text-[#1C1B19]",
    edge: "linear-gradient(90deg, #E8412F 0 40px, #0B7A4B 0 80px, #FFC94D 0 120px, #2F5BD8 0 160px)",
  },
} as const;

function Page({ month, day, green, className = "" }: { month: string; day: string; green: boolean; className?: string }) {
  return (
    <span
      className={`absolute inset-0 flex flex-col overflow-hidden rounded-[4px] bg-white text-center text-[#1C1B19] ring-1 ring-black/15 ${className}`}
    >
      <span
        className={`py-[3px] text-[7px] font-black uppercase leading-none tracking-[0.14em] text-white ${green ? "bg-[#0B7A4B]" : "bg-[#D7372A]"}`}
      >
        {month}
      </span>
      <span className="flex flex-1 items-center justify-center text-lg font-black leading-none tracking-tighter tabular-nums">
        {day}
      </span>
    </span>
  );
}

export function SaleTopBarStrip({
  sale,
  onOpen,
  onClose,
}: {
  sale: ScheduledSale;
  onOpen: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const left = useCountdown(sale.endsAt);
  if (left === 0) return null;

  const skin = SKINS[sale.id];
  const newYear = sale.id === "anonovo2027";
  const name = t(saleLook(sale.id).name);
  const month = (at: number) =>
    new Intl.DateTimeFormat(LOCALE_TAGS[locale], { month: "short", timeZone: "UTC" }).format(at).replace(".", "");
  const december = month(Date.UTC(2026, 11, 1));
  const clock = left === null ? null : formatCountdown(left);

  return (
    <div
      // data-sells: never on screen in the iOS app, from the first paint.
      data-sells
      role="region"
      aria-label={t("proSale.label", { name, percent: sale.percentOff })}
      className={`sale-tb relative z-[60] shrink-0 overflow-hidden ${skin.bar}`}
    >
      <style>{KEYFRAMES}</style>
      <div className="flex items-center gap-3 py-2 pl-[max(12px,env(safe-area-inset-left,0px))] pr-[max(8px,env(safe-area-inset-right,0px))] sm:gap-4">
        <span className="relative block h-10 w-9 shrink-0" aria-hidden="true">
          <Page month={newYear ? month(Date.UTC(2027, 0, 1)) : december} day={newYear ? "01" : "31"} green={newYear} />
          <Page month={december} day={newYear ? "31" : "30"} green={false} className="sale-tb-tear" />
        </span>

        <div className="sale-tb-text flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <span
            className={`sale-tb-pop hidden shrink-0 rounded-[4px] px-1.5 py-1 text-sm font-black leading-none tracking-tight sm:inline-block ${skin.percent}`}
            aria-hidden="true"
          >
            -{sale.percentOff}%
          </span>
          <p className="min-w-0 text-sm leading-snug">
            <strong className="font-bold">{t(newYear ? "proSale.titleNewYear" : "proSale.titleYearEnd")}</strong>{" "}
            <span className={`hidden md:inline ${skin.muted}`}>{t("saleBar.text", { percent: sale.percentOff })}</span>
          </p>
          {clock && (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-bold">
              <span className={`font-semibold ${skin.muted}`}>{t("proSale.endsIn")}</span>
              <span className={`rounded px-1.5 py-0.5 font-mono tabular-nums ${skin.cell}`}>
                {clock.d !== null && `${clock.d}${t("proSale.dayUnit")} `}
                {clock.h}:{clock.m}:<span className={skin.accent}>{clock.s}</span>
              </span>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onOpen}
          className={`sale-tb-cta shrink-0 cursor-pointer rounded-md px-3 py-2 text-xs font-black transition hover:brightness-110 sm:px-4 ${skin.cta}`}
        >
          {t("saleBar.cta")}
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.closeNotice")}
          className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-lg leading-none transition ${skin.close}`}
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <div className="sale-tb-edge h-[3px]" style={{ backgroundImage: skin.edge }} aria-hidden="true" />
    </div>
  );
}
