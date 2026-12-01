"use client";

import { useState } from "react";
import { MdCheck, MdContentCopy } from "react-icons/md";
import { useT } from "@/lib/useI18n";
import { copyText, countdownParts, formatMoney, splitPrice, useNow } from "@/lib/storefront";

// The flyer's small parts, shared by every card on /store.

const PRICE_SIZES = {
  sm: { symbol: "text-[11px]", whole: "text-[1.7rem]", cents: "text-[13px]" },
  md: { symbol: "text-xs", whole: "text-4xl", cents: "text-base" },
  lg: { symbol: "text-base", whole: "text-6xl sm:text-7xl", cents: "text-2xl sm:text-3xl" },
} as const;

/** The flyer price: the symbol small, the whole part big, the cents raised. */
export function Price({
  value,
  currency,
  size = "md",
  className = "",
}: {
  value: number;
  currency: string;
  size?: keyof typeof PRICE_SIZES;
  className?: string;
}) {
  const { symbol, whole, decimal, cents } = splitPrice(value, currency);
  const s = PRICE_SIZES[size];
  return (
    <span className={`st-display inline-flex items-start tabular-nums ${className}`} aria-label={formatMoney(value, currency)}>
      <span aria-hidden className={`${s.symbol} mr-0.5 mt-[0.35em] font-extrabold`}>
        {symbol}
      </span>
      <span aria-hidden className={s.whole}>
        {whole}
      </span>
      {cents && (
        <span aria-hidden className={`${s.cents} mt-[0.12em]`}>
          {decimal}
          {cents}
        </span>
      )}
    </span>
  );
}

// A 16-point starburst, the flyer's "explosão" — computed once.
const BURST_POINTS = (() => {
  const points: string[] = [];
  const tips = 16;
  for (let i = 0; i < tips * 2; i++) {
    const r = i % 2 === 0 ? 49 : 39;
    const a = (Math.PI * i) / tips - Math.PI / 2;
    points.push(`${(50 + r * Math.cos(a)).toFixed(2)},${(50 + r * Math.sin(a)).toFixed(2)}`);
  }
  return points.join(" ");
})();

/** The discount, in a red starburst. `size` in px. */
export function Burst({ percent, size = 58, className = "" }: { percent: number; size?: number; className?: string }) {
  const t = useT();
  return (
    <span className={`st-burst pointer-events-none inline-block ${className}`} style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden>
        <polygon points={BURST_POINTS} fill="var(--st-red)" stroke="#17140f" strokeWidth="2.5" strokeLinejoin="round" />
      </svg>
      <span className="st-display relative flex h-full w-full flex-col items-center justify-center text-white">
        <span style={{ fontSize: size * 0.3 }}>-{percent}%</span>
        <span style={{ fontSize: size * 0.15 }} className="mt-[0.1em] tracking-wide">
          {t("store.off")}
        </span>
      </span>
    </span>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A countdown to a real end. "boxes" is the flyer's black digit blocks;
 * "inline" is plain text for tight spots. Draws dashes until the clock is
 * known (the server never renders a time).
 */
export function Countdown({
  endsAt,
  variant = "boxes",
  className = "",
}: {
  endsAt: number;
  variant?: "boxes" | "inline";
  className?: string;
}) {
  const now = useNow();
  if (now === 0) return <span className={className}>--:--:--</span>;
  const p = countdownParts(endsAt, now);
  const units = [
    ...(p.days > 0 ? [`${p.days}d`] : []),
    pad(p.hours),
    pad(p.minutes),
    pad(p.seconds),
  ];
  if (variant === "inline") {
    return (
      <span className={`tabular-nums ${className}`}>
        {p.days > 0 ? `${p.days}d ` : ""}
        {pad(p.hours)}:{pad(p.minutes)}:{pad(p.seconds)}
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center gap-0.5 font-bold ${className}`} role="timer">
      {units.map((unit, i) => (
        <span key={i} className="inline-flex items-center gap-0.5">
          {i > 0 && (i > 1 || p.days === 0) && <span aria-hidden>:</span>}
          {/* Keyed by value: a digit that changes re-mounts and ticks in. */}
          <span key={unit} className="st-timer-digit st-tick px-1 py-0.5">
            {unit}
          </span>
        </span>
      ))}
    </span>
  );
}

/** A coupon as a torn-off ticket; pressing it copies the code. */
export function CouponTicket({ code, onCopy }: { code: string; onCopy?: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (await copyText(code)) {
          setCopied(true);
          onCopy?.();
          window.setTimeout(() => setCopied(false), 1800);
        }
      }}
      aria-label={t("store.copyCoupon", { code })}
      className="st-coupon st-above flex w-full items-center gap-2 rounded-md px-3.5 py-1.5 text-left"
    >
      <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider">{t("store.coupon")}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-bold">{code}</span>
      <span className="flex shrink-0 items-center gap-1 text-[11px] font-semibold">
        {copied ? (
          <>
            <MdCheck className="h-3.5 w-3.5" />
            {t("store.copied")}
          </>
        ) : (
          <MdContentCopy className="h-3.5 w-3.5" />
        )}
      </span>
    </button>
  );
}

/** The last 30 days of price, as a line: lowest points down, today's dot at the end. */
export function Sparkline({ values, className = "" }: { values: number[]; className?: string }) {
  if (values.length < 2) return null;
  const width = 64;
  const height = 18;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((v, i) => [
    (i / (values.length - 1)) * (width - 4) + 2,
    height - 3 - ((v - min) / span) * (height - 6),
  ]);
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className={className} aria-hidden>
      <polyline
        points={points.map((p) => p.join(",")).join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
        opacity="0.55"
      />
      <circle cx={last[0]} cy={last[1]} r="2.6" fill="currentColor" />
    </svg>
  );
}
