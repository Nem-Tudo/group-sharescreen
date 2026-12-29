"use client";

import type { PlanSale } from "@/lib/premiumApi";
import { formatCountdown, saleLook, useCountdown, type SaleTheme } from "@/lib/proSale";
import { LOCALE_TAGS } from "@/lib/i18n";
import { useLocale, useT } from "@/lib/useI18n";

// The sale's look for /pro, the Pro popup and the gift popup.
//
// Drawn after a shop window rather than a "dark gradient hero": a strip of
// tape running across the top, something swinging on a string, and a countdown
// in clock digits. The colours are the sale's own in both page themes.
//
// What hangs on the string changes with the sale (lib/proSale.ts picks by id):
// Black Friday has a yellow price tag; the turn of the year has the page of a
// wall calendar, 31 DEZ on night blue, which at midnight becomes 01 JAN on
// white with paper confetti coming down.
//
// Only the look lives here. Every price on the page still comes from the API,
// which is also what ends the sale (see the API's planSale.ts); this hides
// itself when its countdown reaches zero.

type Skin = {
  card: string;
  tape: string;
  accent: string;
  muted: string;
  faint: string;
  rule: string;
  digits: string;
  cell: string;
};

const BLACK_YELLOW: Skin = {
  card: "bg-zinc-950 text-white",
  tape: "border-black bg-[#FFD400] text-black",
  accent: "text-[#FFD400]",
  muted: "text-white/70",
  faint: "text-white/60",
  rule: "border-white/15",
  digits: "text-white",
  cell: "bg-white/10",
};

const SKINS: Record<SaleTheme, Skin> = {
  blackFriday: BLACK_YELLOW,
  plain: BLACK_YELLOW,
  yearEnd: {
    card: "bg-[#14245C] text-white",
    tape: "border-[#0B1538] bg-[#FFC94D] text-[#14245C]",
    accent: "text-[#FFC94D]",
    muted: "text-white/80",
    faint: "text-white/70",
    rule: "border-white/20",
    digits: "text-white",
    cell: "bg-white/10",
  },
  newYear: {
    card: "bg-[#FFFDF6] text-[#1C1B19]",
    tape: "border-[#A82A1C] bg-[#E8412F] text-white",
    accent: "text-[#C9301F]",
    muted: "text-[#1C1B19]/75",
    faint: "text-[#1C1B19]/70",
    rule: "border-[#1C1B19]/20",
    digits: "text-[#1C1B19]",
    cell: "bg-[#1C1B19]/[0.07]",
  },
};

function Tape({ text, skin }: { text: string; skin: Skin }) {
  // Twice the same run, so the loop's seam is never on screen.
  const run = Array.from({ length: 8 }, (_, i) => (
    <span key={i} className="flex shrink-0 items-center gap-3 pr-3">
      {text}
      <span aria-hidden>✦</span>
    </span>
  ));
  return (
    <div
      aria-hidden
      // contain: the running strip is wider than any screen, and without this
      // its width becomes the card's minimum inside a flex column.
      className={`pointer-events-none relative z-10 -mx-3 -rotate-[1.2deg] overflow-hidden [contain:inline-size] border-y-2 py-1 text-[11px] font-black uppercase tracking-[0.18em] shadow-[0_6px_14px_-8px_rgba(0,0,0,0.6)] ${skin.tape}`}
    >
      <div className="golive-bf-tape flex w-max">
        {run}
        {run}
      </div>
    </div>
  );
}

function PriceTag({ percent, small }: { percent: number; small?: boolean }) {
  return (
    <div className={`golive-bf-swing relative shrink-0 origin-top ${small ? "pt-3" : "pt-5"}`} aria-hidden>
      {/* The string, from the nail to the hole. */}
      <span className={`absolute left-1/2 top-0 w-px -translate-x-1/2 bg-zinc-400 ${small ? "h-4" : "h-6"}`} />
      <div
        className={`relative flex flex-col items-center justify-center bg-[#FFD400] text-black ${
          small ? "h-[4.25rem] w-14 pt-3" : "h-24 w-[4.75rem] pt-4"
        }`}
        style={{ clipPath: "polygon(50% 0, 100% 18%, 100% 100%, 0 100%, 0 18%)" }}
      >
        <span className={`absolute left-1/2 top-[11%] -translate-x-1/2 rounded-full bg-zinc-950 ${small ? "h-2 w-2" : "h-2.5 w-2.5"}`} />
        <span className={`font-black leading-none tracking-tighter ${small ? "text-xl" : "text-[1.75rem]"}`}>
          -{percent}%
        </span>
        <span className={`mt-0.5 font-bold uppercase leading-none ${small ? "text-[8px]" : "text-[9px]"} tracking-widest`}>
          off
        </span>
      </div>
    </div>
  );
}

/** The wall calendar's page: the last one of the year, then the first. */
function CalendarPage({ percent, newYear, small }: { percent: number; newYear: boolean; small?: boolean }) {
  const locale = useLocale();
  const month = new Intl.DateTimeFormat(LOCALE_TAGS[locale], { month: "short", timeZone: "UTC" })
    .format(newYear ? Date.UTC(2027, 0, 1) : Date.UTC(2026, 11, 31))
    .replace(".", "");
  return (
    <div className={`golive-bf-swing relative shrink-0 origin-top ${small ? "pt-3" : "pt-5"}`} aria-hidden>
      {/* The string: from the nail out to both corners of the page. */}
      <svg
        className={`absolute inset-x-0 top-0 w-full ${newYear ? "text-[#1C1B19]/45" : "text-white/50"} ${small ? "h-3" : "h-5"}`}
        viewBox="0 0 100 20"
        preserveAspectRatio="none"
        fill="none"
        stroke="currentColor"
      >
        <path d="M18 20 50 1 82 20" vectorEffect="non-scaling-stroke" />
      </svg>
      <div
        className={`flex flex-col overflow-hidden rounded-[5px] bg-white text-center text-[#1C1B19] shadow-[0_3px_0_#d9d4c6,0_5px_0_#bdb8aa] ${
          newYear ? "ring-1 ring-[#1C1B19]/15" : ""
        } ${small ? "w-[4.25rem]" : "w-[5.5rem]"}`}
      >
        <span
          className={`font-black uppercase leading-none tracking-[0.16em] text-white ${
            newYear ? "bg-[#0B7A4B]" : "bg-[#D7372A]"
          } ${small ? "py-1 text-[9px]" : "py-1.5 text-[11px]"}`}
        >
          {month}
        </span>
        <span className={`font-black leading-none tracking-tighter tabular-nums ${small ? "pt-1 text-[1.75rem]" : "pt-1.5 text-[2.5rem]"}`}>
          {newYear ? "01" : "31"}
        </span>
        <span
          className={`mx-auto font-black leading-none tracking-tight ${newYear ? "text-[#0B7A4B]" : "text-[#D7372A]"} ${
            small ? "pb-1.5 pt-0.5 text-[11px]" : "pb-2 pt-1 text-sm"
          }`}
        >
          -{percent}%
        </span>
      </div>
    </div>
  );
}

// Cut paper, by hand rather than at random: the server and the browser have to
// draw the same pieces. [left %, width, height, colour, seconds, delay]
const PAPER: readonly [number, number, number, string, number, number][] = [
  [4, 6, 10, "#E8412F", 9, -1],
  [13, 8, 5, "#0B7A4B", 11, -6],
  [24, 5, 9, "#FFC94D", 8, -3],
  [36, 9, 5, "#2F5BD8", 12, -9],
  [47, 6, 6, "#E8412F", 10, -4.5],
  [58, 5, 10, "#0B7A4B", 9.5, -7.5],
  [68, 8, 5, "#FFC94D", 11.5, -2],
  [79, 6, 9, "#2F5BD8", 8.5, -5.5],
  [88, 5, 8, "#E8412F", 10.5, -8],
  [95, 8, 5, "#FFC94D", 9, -0.5],
];

function Confetti() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden opacity-60">
      {PAPER.map(([left, width, height, color, seconds, delay]) => (
        <span
          key={left}
          className="golive-ny-paper absolute top-0"
          style={{
            left: `${left}%`,
            width,
            height,
            backgroundColor: color,
            animationDuration: `${seconds}s`,
            animationDelay: `${delay}s`,
          }}
        />
      ))}
    </div>
  );
}

function Clock({ ms, skin, dayUnit }: { ms: number; skin: Skin; dayUnit: string }) {
  const { d, h, m, s } = formatCountdown(ms);
  const cell = `rounded-md px-1.5 py-0.5 tabular-nums ${skin.cell}`;
  return (
    <span className={`inline-flex items-center gap-1 font-mono text-base font-bold sm:text-lg ${skin.digits}`}>
      {d !== null && (
        <span className={`mr-1 ${cell}`}>
          {d}
          {dayUnit}
        </span>
      )}
      <span className={cell}>{h}</span>
      <span className="opacity-50">:</span>
      <span className={cell}>{m}</span>
      <span className="opacity-50">:</span>
      <span className={`${cell} ${skin.accent}`}>{s}</span>
    </span>
  );
}

export function ProSaleBanner({
  sale,
  compact = false,
  gift = false,
  className = "",
}: {
  sale: PlanSale;
  /** The popups: smaller, same pieces. */
  compact?: boolean;
  /** The gift popup: a gift is a single charge, so the subscription line is left out. */
  gift?: boolean;
  className?: string;
}) {
  const t = useT();
  const locale = useLocale();
  const left = useCountdown(sale.endsAt);
  if (left === 0) return null;

  const { theme, name: nameKey } = saleLook(sale.id);
  const skin = SKINS[theme];
  const name = t(nameKey);
  const yearEnd = theme === "yearEnd";
  const newYear = theme === "newYear";

  // The last second it is on, not the first it is off: a sale that runs through
  // the 3rd says "the 3rd, 23:59" rather than "the 4th, 00:00".
  const until = new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(sale.endsAt - 1000);
  const title =
    sale.percentOff !== 50
      ? t("proSale.title", { percent: sale.percentOff })
      : t(yearEnd ? "proSale.titleYearEnd" : newYear ? "proSale.titleNewYear" : "proSale.titleHalf");
  const subtitle = t(gift ? "proSale.subtitleGift" : "proSale.subtitle", { until });
  const fine = gift
    ? t("proSale.finePrintGift")
    : sale.onSubscription
      ? t("proSale.finePrint")
      : t("proSale.finePrintPixOnly");

  return (
    <section
      aria-label={t("proSale.label", { name, percent: sale.percentOff })}
      className={`relative min-w-0 overflow-hidden rounded-2xl ring-1 ring-black/5 dark:ring-white/10 ${skin.card} ${className}`}
    >
      {newYear && <Confetti />}
      <Tape skin={skin} text={`${name} · ${t("proSale.off", { percent: sale.percentOff })}`} />
      <div className={`relative flex items-start gap-4 ${compact ? "px-4 pb-4 pt-3" : "px-5 pb-5 pt-4 sm:px-6"}`}>
        <div className="min-w-0 flex-1">
          <p className={`text-[11px] font-bold uppercase tracking-[0.2em] ${skin.accent}`}>
            {t("proSale.kicker", { name })}
          </p>
          <h2
            className={`mt-1 font-black leading-[1.05] tracking-tight ${compact ? "text-xl" : "text-3xl sm:text-4xl"}`}
          >
            {title}
          </h2>
          <p className={`mt-1.5 ${skin.muted} ${compact ? "text-xs" : "text-sm"}`}>{subtitle}</p>
          <div className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 ${compact ? "mt-2.5" : "mt-4"}`}>
            <span className={`text-xs font-semibold uppercase tracking-wider ${skin.faint}`}>
              {t("proSale.endsIn")}
            </span>
            {left !== null ? <Clock ms={left} skin={skin} dayUnit={t("proSale.dayUnit")} /> : <span className="h-7" />}
          </div>
        </div>
        {yearEnd || newYear ? (
          <CalendarPage percent={sale.percentOff} newYear={newYear} small={compact} />
        ) : (
          <PriceTag percent={sale.percentOff} small={compact} />
        )}
      </div>
      <p
        className={`relative border-t border-dashed ${skin.rule} ${skin.faint} ${
          compact ? "px-4 py-2 text-[11px]" : "px-5 py-2.5 text-xs sm:px-6"
        }`}
      >
        {fine}
      </p>
    </section>
  );
}
