"use client";

import { useEffect } from "react";
import { VerifiedBadgeIcon } from "./icons";
import { useT } from "@/lib/useI18n";
import { useOpenPro } from "@/lib/proModal";
import { noteProSourceCta } from "@/lib/proSourceAttribution";
import { trackFeatureEvent } from "@/lib/features";
import { turnUpsellRaisedAt, useTurnUpsell } from "@/lib/turnUpsell";
import { secondsSince, TURN_COPY_EVENTS, TURN_COPY_FEATURE } from "@/lib/turnUpsellCopy";

// "Hmm, a transmissão não está chegando bem?", with the way to Pro: shown
// inside the stuck tile when a stream never connected and this account has no
// TURN (see lib/turnUpsell).
const TURN_UPSELL_FEATURE = "pro-turn-notice";
const TURN_UPSELL_EVENTS = {
  shown: "turn_upsell_shown",
  click: "turn_upsell_click",
} as const;

// Once per page, however many tiles are stuck at the same time.
let tileShownCounted = false;

function trackShown() {
  trackFeatureEvent(TURN_UPSELL_EVENTS.shown, { feature: TURN_UPSELL_FEATURE });
  trackFeatureEvent(TURN_COPY_EVENTS.shown, { feature: TURN_COPY_FEATURE });
  trackFeatureEvent(TURN_COPY_EVENTS.shownTile, { feature: TURN_COPY_FEATURE });
}

function trackClick() {
  trackFeatureEvent(TURN_UPSELL_EVENTS.click, { feature: TURN_UPSELL_FEATURE });
  trackFeatureEvent(TURN_COPY_EVENTS.click, { feature: TURN_COPY_FEATURE });
  trackFeatureEvent(TURN_COPY_EVENTS.clickTile, { feature: TURN_COPY_FEATURE });
  const raisedAt = turnUpsellRaisedAt();
  if (raisedAt) trackFeatureEvent(TURN_COPY_EVENTS.clickSecs, { feature: TURN_COPY_FEATURE, value: secondsSince(raisedAt) });
  noteProSourceCta("turnUpsell");
  noteProSourceCta("turnUpsellCopy");
}

/** Under a remote tile's loading spinner. */
export function TurnUpsellTileMessage({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const openPro = useOpenPro();
  const visible = useTurnUpsell();

  useEffect(() => {
    if (!visible || tileShownCounted) return;
    tileShownCounted = true;
    trackShown();
  }, [visible]);

  if (!visible) return null;
  return (
    // Not in the iOS app, which sells nothing (lib/storePolicy.ts).
    <div data-sells="" className="flex max-w-xs flex-col items-center gap-1 px-3 text-center text-white">
      <p className="text-xs font-medium sm:text-sm">{t("turnUpsell.friendly.title")}</p>
      {/* A small tile only has room for the question and the button. */}
      {!compact && <p className="text-xs text-white/70">{t("turnUpsell.friendly.body")}</p>}
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          trackClick();
          openPro("turn_tile");
        }}
        className="mt-1 flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-700"
      >
        {t("turnUpsell.friendly.cta")}
        <VerifiedBadgeIcon className="h-3.5 w-3.5 shrink-0" />
      </button>
    </div>
  );
}
