"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSignalingHttpBase } from "@/lib/roomsApi";
import { usePeopleOnline } from "@/lib/peopleOnline";
import { trackEvent } from "@/lib/analytics";
import { useSignalingSelector, shallow } from "@/lib/useSignalingSelector";
import { selectPartnerPush } from "@/lib/signalingSelectors";
import { signalingClient } from "@/lib/signalingClient";
import { isPageHidden, onPageHiddenChange } from "@/lib/pageHidden";
import { ArrowLeftIcon, ChartIcon, ChevronUpIcon } from "@/components/icons";
import { BsCoin } from "react-icons/bs";
import { CUSTOMIZER_STARTING_POINT, PartnerAdCustomizer } from "@/components/PartnerAdCustomizer";
import { partnerRewardPopupSize } from "@/components/PartnerRewardModal";
import useNtPopups from "ntpopups";
import {
  claimPartnerClickReward,
  clickRewardAppliesTo,
  hasClaimedPartnerReward,
  markPartnerRewardClaimed,
  usePartnerRewardStatus,
  type PartnerClickRewardPlacement,
  type PartnerCardData,
  fetchPartner,
  partnerSquareImage,
  partnerWideImage,
  FALLBACK_PARTNER,
  EXAMPLE_PARTNER,
} from "@/lib/partner";
import { useAuth } from "@/lib/AuthContext";
import { useFeature } from "@/lib/features";
import {
  SELF_SERVE_PARTNER_EVENTS,
  SELF_SERVE_PARTNER_FEATURE,
  trackPartnerOrderEvent,
} from "@/lib/partnerOrders";
import { useVideoDurationLabel } from "@/lib/useVideoDuration";
import { Popover } from "@/components/Tooltip";
import { PartnerAdsSettingsButton, usePartnerAdsSettingsAvailable } from "@/components/PartnerAdsChoice";
import { useT } from "@/lib/useI18n";
import { formatLocale } from "@/lib/i18n";
import {
  trackPartnerClick,
  trackPartnerClickReward,
  trackPartnerVideoOpen,
  usePartnerExperiment,
  type PartnerClickSpot,
} from "@/lib/partnerExperiment";
import { PartnerClickRewardHint, PartnerClickRewardPill } from "@/components/PartnerClickReward";
import {
  PARTNER_PITCH_POPUP_SIZE,
  type PartnerPitchPopupData,
  type PartnerPitchSource,
} from "@/components/PartnerPitchModal";
import { usePartnerCreative } from "@/lib/partnerSchedule";
import { AffiliateProductCard } from "@/components/AffiliateProductCard";
import { trackProductClick, trackProductVideoOpen } from "@/lib/affiliateProducts";

const STATS_DASHBOARD_URL = process.env.NEXT_PUBLIC_STATS_DASHBOARD_URL;

// How often the slot asks the server for a different ad. Long on purpose: an
// ad that changes while someone is still reading it is worse than no rotation
// at all, and a room is often open for hours, so this is about not showing
// the same thing for the whole session rather than about churn.
//
// Kept in step with usePartnerAd's constant of the same name — that is the
// one the room actually runs on (it renders this card *controlled*, so every
// timer in this file sits idle there), and two rotation intervals that
// disagree would be a bug nobody sees until the card is used on its own.
const ROTATE_INTERVAL_MS = 3 * 60 * 1000;

// How long "Resgatado!" stays in the CTA after a click reward is collected,
// before the button goes back to its ordinary label.
const CLICK_REWARD_CLAIMED_MS = 4000;

// Room the participant list keeps no matter what an ad's description says:
// four rows plus the "Participantes" heading above them. Measured off
// ParticipantRow's own markup (px-3 py-2 text-sm) and the list's gap-1.5 —
// an estimate on purpose, since reading the real rows would couple this card
// to a list it doesn't own and that may not even be mounted (below lg the
// drawer shows chat instead).
const PARTICIPANT_ROW_PX = 36;
const PARTICIPANT_LIST_GAP_PX = 6;
const PARTICIPANT_LIST_HEADING_PX = 28;
const MIN_VISIBLE_PARTICIPANTS = 2;
const RESERVED_FOR_LIST_PX =
  MIN_VISIBLE_PARTICIPANTS * PARTICIPANT_ROW_PX +
  (MIN_VISIBLE_PARTICIPANTS - 1) * PARTICIPANT_LIST_GAP_PX +
  PARTICIPANT_LIST_HEADING_PX;
// Floor: a column too short to hold both still leaves the ad something to be.
export const MIN_CARD_HEIGHT_PX = 150;
// Below lg the card shares one drawer with the list *and* chat, and that
// drawer's height is content-driven — measuring it to size the card would be
// measuring something the card is part of, which is a feedback loop. A share
// of the viewport instead, matching the drawer's own max-h-[60dvh].
const SMALL_SCREEN_CARD_HEIGHT_FRACTION = 0.33;
// Same boundary WatchRoom's isWideLayout uses to give this card its own
// column instead of the shared drawer.
const WIDE_LAYOUT_QUERY = "(min-width: 1024px)";


// Docked at the bottom of the sidebar (participants/chat) column, not a
// floating overlay — deliberately named "partner" everywhere (component,
// api, props, tracked events) rather than "ad" so it doesn't get swept up by
// ad-blocker filter lists that key off that word.
export function PartnerCard({
  partner: externalPartner,
  loaded: externalLoaded,
  reservedAbove = RESERVED_FOR_LIST_PX,
  onDismiss,
  startWithHouseAd = false,
  onLeaveHouseAd,
  layout = "sidebar",
}: {
  /**
   * "stage": the card in a room's empty pane, under the "start" buttons (the
   * partner-ctr experiment, see WatchRoom). Nothing there to share a column
   * with, so none of the sidebar's sizing applies — no height cap, no clamped
   * description, no folding down to a bar below lg.
   */
  layout?: "sidebar" | "stage";
  partner?: PartnerCardData | null;
  loaded?: boolean;
  /**
   * Draws a button on the ad that calls this — for the places a subscriber may
   * put the ad away, which folds it down to PartnerCardMinimized (see
   * GroupPartnerSlot). Absent, there is no button.
   */
  onDismiss?: () => void;
  /**
   * Opens on the "anuncie aqui" house ad instead of whatever is served — for
   * the minimized strip's own "Anuncie aqui você também!" (see
   * PartnerCardMinimized), which is asking for exactly that.
   */
  startWithHouseAd?: boolean;
  /**
   * Told when somebody leaves the house ad with "Voltar". Given, "Voltar" is
   * offered even with no real ad behind it — the slot that forced the house ad
   * on (see startWithHouseAd) is what goes back to its ordinary turn.
   */
  onLeaveHouseAd?: () => void;
  /**
   * From lg up, how much of its column the list above it keeps. The room's
   * participant rows by default; a group's rooms column passes its first five
   * rooms (see GroupPartnerSlot).
   */
  reservedAbove?: number;
} = {}) {
  const t = useT();
  // The self-serve ad dashboard (/partner): with it, the house ad's button
  // opens the ad builder instead of the Discord ticket. Not counted as an
  // exposure here — the pitch popup and the builder itself count it.
  const selfServe = useFeature(SELF_SERVE_PARTNER_FEATURE, { track: false }).enabled;
  const adsSettings = usePartnerAdsSettingsAvailable();
  const isControlled = externalLoaded !== undefined;
  const signalingState = useSignalingSelector(selectPartnerPush, shallow);
  const [internalPartner, setInternalPartner] = useState<PartnerCardData | null>(null);
  const [internalLoaded, setInternalLoaded] = useState(false);

  const servedPartner = isControlled ? (externalPartner ?? null) : internalPartner;
  // The daypart running right now (see lib/partnerSchedule). Harmless on the
  // controlled path, where usePartnerAd has already resolved it: a resolved ad
  // carries no windows, so this hands it straight back and sets no timer.
  const partner = usePartnerCreative(servedPartner);
  const loaded = isControlled ? externalLoaded : internalLoaded;
  // Shared with the landing page's own readout instead of polling separately
  // for the same number — see lib/peopleOnline.ts.
  const peopleOnline = usePeopleOnline();
  const [statsOpen, setStatsOpen] = useState(false);
  const [showingExample, setShowingExample] = useState(false);
  // Lets someone looking at a real, paid ad discover they could buy this
  // slot too — toggled by the "Anuncie aqui você também!" header shown over
  // a real ad below, and swaps the card to the same house ad that's shown
  // by default when no real partner is active (FALLBACK_PARTNER).
  const [showingHouseAd, setShowingHouseAd] = useState(startWithHouseAd);
  const [customizerOpen, setCustomizerOpen] = useState(false);
  // The watch-to-earn popup (see PartnerRewardModal.tsx) is opened through
  // ntpopups rather than rendered here, so there's no open/closed state for
  // it on this side. The ad's data is handed over at open time, which is
  // also what keeps it playing the same ad's video if a rotation swaps
  // `partner` underneath it while the popup is up.
  const { openPopup } = useNtPopups();
  // Bumped when the popup reports a claim or closes, purely to force the
  // rewardClaimedLocally read below to happen again — it reads localStorage,
  // which React has no way to observe on its own.
  const [, bumpRewardState] = useState(0);
  // Always deferred, never called straight from the popup callbacks: ntpopups
  // fires its `onClose` from inside a setPopups updater (see
  // removePopupFromState in the library), which React runs during
  // NtPopupProvider's render — a setState on this component from in there is
  // the "Cannot update a component while rendering a different component"
  // warning. Nothing about this bump is urgent: it re-reads a localStorage
  // flag, so it can wait for that render to finish.
  const bumpRewardStateSoon = useCallback(() => {
    queueMicrotask(() => bumpRewardState((n) => n + 1));
  }, []);
  // What to say under the CTA after a click-reward attempt on this card —
  // null while there's nothing to report. Guests earn these too now (their
  // guest token is the identity credited, see lib/partner.ts); what still
  // lands here is a repeat claim, or a visitor who hasn't chosen a name yet
  // and so has no identity to pay at all. Either way the button never
  // withholds the click itself.
  const [clickRewardError, setClickRewardError] = useState<string | null>(null);
  // Success is reported inside the button instead (see CLICK_REWARD_CLAIMED_MS
  // and the CTA below) — a line of text under it would push the rest of the
  // card down for four seconds, on a card that is already fighting the room
  // for vertical space.
  const [clickRewardJustClaimed, setClickRewardJustClaimed] = useState(false);

  // Sizing (see the measuring effect below). The card is capped at whatever
  // its column can spare after the participant list's four rows, and the
  // description is clamped only when the card wouldn't fit in that — a short
  // ad in a tall column is never truncated.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const descriptionRef = useRef<HTMLParagraphElement | null>(null);
  const [maxCardHeight, setMaxCardHeight] = useState<number | null>(null);
  const [descriptionTruncated, setDescriptionTruncated] = useState(false);
  // Which description text the reader asked to see in full — the text itself
  // rather than a boolean, so a rotation onto a different ad (or a switch to
  // the house ad) starts collapsed again without anything having to reset it.
  const [expandedDescription, setExpandedDescription] = useState<string | null>(null);
  // Only for the points total in the app's own header — the claim itself is
  // server-side. Re-resolves whichever identity is here, account or guest
  // (see AuthContext's refresh).
  const { refresh: refreshIdentity } = useAuth();
  // Below lg, this starts collapsed to just a slim title bar — full-size,
  // it was eating a big enough chunk of a phone's height (image, multi-line
  // description, two buttons) to fight the room's own video/chat for space.
  // Tapping the bar expands it back to the full card. Ignored (always
  // expanded) from lg: on, same as the participants/chat drawer in
  // WatchRoom.tsx — see its collapsed/expanded reasoning for why this
  // pattern beats just shrinking things responsively: a phone screen is
  // short enough that even a "compact" card still costs real space by
  // default, so it should cost none until asked for.
  const [collapsedState, setCollapsed] = useState(true);
  const isStage = layout === "stage";
  const collapsed = !isStage && collapsedState;
  // The partner-ctr treatment: the bar's own CTA and the "earn" look for click
  // points. Exposure is counted by usePartnerAd, where the slot is known to be
  // on screen, so this only reads the answer.
  const inExperiment = usePartnerExperiment();

  // Every path that puts a *served* ad on screen goes through here, so each
  // one is one impression. See the impression effect below, which keys off
  // this object's identity: a fresh object means the server served the slot
  // again, even if it happened to serve the same ad.
  const applyServedPartner = useCallback((next: PartnerCardData | null) => {
    if (!isControlled) {
      setInternalPartner(next);
      setInternalLoaded(true);
    }
  }, [isControlled]);

  // Initial value, over plain HTTP — respects the server's "show nothing
  // X% of the time" roll (see server/signaling.ts's GET /partner and
  // partnerStore.ts's emptyPercent). A live socket update (the effect
  // below) always overrides this once one arrives, since that path
  // deliberately never rolls that percentage — see its own comment.
  useEffect(() => {
    if (isControlled) return;
    const controller = new AbortController();
    fetchPartner(controller.signal)
      .then(applyServedPartner)
      .catch(() => {
        // Treated the same as "no partner configured" — a broken /partner
        // endpoint shouldn't take the house ad down with it.
        applyServedPartner(null);
      });
    return () => controller.abort();
  }, [isControlled, applyServedPartner]);

  // Read by the rotation timer below. Refs rather than deps so that timer is
  // installed once and never torn down and rebuilt — rebuilding it on every
  // hover or state change would restart its three-minute countdown each time,
  // which in a card the mouse passes over regularly means it never fires.
  const hoveredRef = useRef(false);
  const currentIdRef = useRef<string | null>(null);
  useEffect(() => {
    currentIdRef.current = partner?.id ?? null;
  }, [partner]);
  // "The person is doing something with this card": reading the example ad,
  // browsing the house ad, or in the customizer. Swapping the slot underneath
  // any of those is the same interruption as swapping it under the cursor.
  const interactingRef = useRef(false);
  useEffect(() => {
    interactingRef.current = showingExample || showingHouseAd || customizerOpen || statsOpen;
  }, [showingExample, showingHouseAd, customizerOpen, statsOpen]);

  // Rotation. Skipped — not deferred — whenever the person is on the card:
  // the next tick three minutes later tries again. Retrying the instant the
  // mouse leaves would technically honour the interval better, at the cost of
  // the ad appearing to change *because* they moved away, which reads as the
  // page reacting to them rather than to a clock.
  useEffect(() => {
    if (isControlled) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (hoveredRef.current || interactingRef.current) return;
      // A hidden tab has nobody to show an ad to. Rotating there would burn
      // a serve — and, once the tab came back, an impression — on a slot
      // nobody was looking at.
      if (isPageHidden()) return;
      fetchPartner(controller.signal, currentIdRef.current)
        .then(applyServedPartner)
        .catch(() => {
          // Keep whatever is already on screen: a failed rotation is not a
          // reason to blank the slot.
        });
    }, ROTATE_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [isControlled, applyServedPartner]);

  // Live updates while this card stays mounted — pushed by the server after
  // every admin create/edit/delete (see broadcastPartnerUpdate), so an
  // already-open tab updates immediately instead of only on its next
  // reload. `partnerSeq` (see signalingClient.ts) is what tells "a live
  // update actually arrived, and it's authoritative" apart from "nothing's
  // arrived yet, the HTTP fetch above is still the freshest thing we know"
  // — both would otherwise look identical as a bare `partner: null`.
  const lastHandledPartnerSeq = useRef(0);
  useEffect(() => {
    if (isControlled) return;
    if (signalingState.partnerSeq === 0 || signalingState.partnerSeq === lastHandledPartnerSeq.current) {
      return;
    }
    lastHandledPartnerSeq.current = signalingState.partnerSeq;
    applyServedPartner(signalingState.partner);
  }, [isControlled, signalingState.partnerSeq, signalingState.partner, applyServedPartner]);

  // Removes an expired ad the instant it expires, without waiting for a
  // reload or a live update to do it — falls back to the house ad exactly
  // like any other "no partner active" state.
  useEffect(() => {
    if (isControlled || !partner?.expiresAt) return;
    // Already-expired (remaining <= 0) still goes through setTimeout rather
    // than calling setPartner synchronously right here — deferring it to a
    // callback (even a same-tick one) keeps this a pure "schedule a
    // reaction," not a synchronous state write during the effect itself.
    const remaining = Math.max(0, partner.expiresAt - Date.now());
    const timer = setTimeout(() => setInternalPartner(null), remaining);
    return () => clearTimeout(timer);
  }, [isControlled, partner]);

  // One impression per serve.
  //
  // Impressions only count for a genuinely visible tab — same reasoning as
  // AnnouncementBanner.tsx's identical guard — and only for a real,
  // backend-sourced ad (never the fallback/example ones, which have no id
  // and aren't things the admin is tracking engagement for).
  //
  // The guard is the served object's *identity*, not its id. That is what
  // makes rotation countable: this used to remember which ids it had already
  // reported for the whole session, so an ad shown again an hour later was
  // silently not counted — fine when a slot was filled once per page load,
  // wrong now that it refills every few minutes. Identity also still absorbs
  // a double-invoked effect in development, since that re-runs with the same
  // object.
  const reportedServeRef = useRef<PartnerCardData | null>(null);
  // The second counter, and the one that survived from before rotation
  // existed: at most one report per ad id for as long as this card stays
  // mounted. Its own dedupe rather than a mode of the one above, because the
  // two answer different questions and neither can be derived from the other
  // — impressions cannot be divided down into sessions, and sessions cannot
  // be multiplied up into impressions.
  const reportedSessionIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (isControlled) return;
    // The *served* object, never the daypart-resolved one: a window turning
    // over at 19:01 redraws the card but is not the server serving the slot
    // again, and counting it as one would inflate impressions by however many
    // windows the ad happens to have.
    const serve = servedPartner;
    const id = serve?.id;
    if (!serve || !id) return;
    function maybeReport() {
      if (isPageHidden()) return;
      if (!reportedSessionIds.current.has(id!)) {
        reportedSessionIds.current.add(id!);
        signalingClient.reportPartnerSessionView(id!);
      }
      if (reportedServeRef.current === serve) return;
      reportedServeRef.current = serve;
      signalingClient.reportPartnerView(id!);
    }
    maybeReport();
    return onPageHiddenChange(maybeReport);
  }, [isControlled, servedPartner]);

  // Badge on the reward button — the ad carries no duration field, so it's
  // read off the video itself (see the hook).
  const rewardDurationLabel = useVideoDurationLabel(partner?.rewardVideoUrl);

  // Everything about how tall this card may be, and whether the description
  // has to be cut to stay that way.
  //
  // All of it runs from the ResizeObserver callback (which fires once as soon
  // as it observes, so the first measurement needs no separate pass) rather
  // than from the effect body — a setState there would be a cascading render.
  useEffect(() => {
    if (!loaded || isStage) return;
    const root = rootRef.current;
    if (!root) return;

    function measure() {
      const card = rootRef.current;
      const description = descriptionRef.current;
      if (!card) return;
      const column = card.parentElement;
      const wide = window.matchMedia(WIDE_LAYOUT_QUERY).matches;
      const available = Math.max(
        MIN_CARD_HEIGHT_PX,
        wide && column
          ? column.clientHeight - reservedAbove
          : Math.round(window.innerHeight * SMALL_SCREEN_CARD_HEIGHT_FRACTION)
      );
      setMaxCardHeight(available);
      if (!description) {
        setDescriptionTruncated(false);
        return;
      }
      // How tall the card *would* be with the description shown in full.
      // Computed the same way whether it's currently clamped or not — which
      // is what stops the answer from flip-flopping, since clamping changes
      // the very height that decided to clamp.
      const naturalHeight =
        card.scrollHeight - description.clientHeight + description.scrollHeight;
      setDescriptionTruncated(naturalHeight > available);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(root);
    // The column, for how much space there is...
    if (root.parentElement) observer.observe(root.parentElement);
    // ...and the card's own content, for how much it needs: the root itself
    // stops growing at the cap, so it alone would report nothing once the ad
    // is over it.
    if (contentRef.current) observer.observe(contentRef.current);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [loaded, reservedAbove, isStage]);

  // Whether this identity already collected this ad's points — the server's
  // word, asked once per ad (see lib/partner's usePartnerRewardStatus).
  usePartnerRewardStatus(partner?.product && !partner.rewardVideoUrl ? null : partner?.id);

  useEffect(() => {
    if (!clickRewardJustClaimed) return;
    const timer = setTimeout(() => setClickRewardJustClaimed(false), CLICK_REWARD_CLAIMED_MS);
    return () => clearTimeout(timer);
  }, [clickRewardJustClaimed]);

  if (!loaded) return null;

  const data = partner ?? FALLBACK_PARTNER;
  const isFallback = partner === null;
  // Whether this identity already collected each reward — the server's answer
  // once it has come, this browser's flag until then (see
  // hasClaimedPartnerReward). Recomputed on every render, so it stays current
  // across a rotation landing back on an ad already collected, and right after
  // the reward popup closes having just claimed one.
  const rewardClaimedLocally = Boolean(data.id && hasClaimedPartnerReward(data.id, "video"));
  const clickRewardClaimedLocally = Boolean(data.id && hasClaimedPartnerReward(data.id, "click"));
  // True only when the real ad is what's actually on screen — false for the
  // plain house ad, the "ver exemplo" preview, and a real ad temporarily
  // swapped out for the house ad via showingHouseAd below. Drives both the
  // header above the card and what counts as a click on the real ad.
  const showingRealAd = !isFallback && !showingHouseAd;
  // True whenever FALLBACK_PARTNER is what's on screen — the plain default
  // (no real ad configured) as much as a real ad temporarily swapped out via
  // showingHouseAd. Everything that's specific to the house ad (the online
  // counter, the "ver exemplo" button) keys off this, not off isFallback
  // alone, so toggling into the house ad from a real one gets the full
  // experience instead of a stripped-down version of it.
  const showingHouseAdContent = !showingRealAd && !showingExample;
  // Whether the online-count popover has a trigger to anchor to anywhere on
  // the card right now — one renders inside the house ad, another sits next
  // to "Anuncie aqui você também!" over a real ad (see below), but never
  // during showingExample: the whole point of the example is to be a
  // faithful preview of a real ad slot, which never has this site's own
  // counter riding inside it.
  const showOnlineWidget = !showingExample && peopleOnline !== null;
  const displayData = showingRealAd ? data : showingExample ? EXAMPLE_PARTNER : FALLBACK_PARTNER;
  // The house ad selling a slot, with the self-serve builder on: its button
  // goes to the builder rather than to Discord.
  const selfServeHouseAd = selfServe && showingHouseAdContent;
  // "Ler mais" is per-text, so this is false again the moment the slot
  // rotates onto another ad. Expanding doesn't uncap the card — the extra
  // lines scroll inside it, so the participant list keeps its room either
  // way; the reader just chose to scroll for them.
  const showFullDescription = expandedDescription === displayData.description;
  // The picture at the head of the card. A banner when there is one — this is
  // a wide slot and that is the shape it was made for — and otherwise the
  // square mark, which beats leaving the head of the card blank. When the mark
  // is standing in, it is drawn as a square rather than stretched across the
  // slot, and the title below drops its own copy of it (see partnerWideImage).
  const heroImage = partnerWideImage(displayData);
  const heroIsIcon = Boolean(heroImage) && heroImage === displayData.iconUrl;
  // Whether the CTA below should advertise (and pay) click points right now:
  // a real ad, configured to offer them on the card, not already collected by
  // this browser. Once collected the button quietly goes back to being a
  // plain CTA rather than promising points it can no longer give.
  const cardClickRewardActive =
    showingRealAd &&
    Boolean(data.id) &&
    clickRewardAppliesTo(data, "card") &&
    !clickRewardClaimedLocally;

  function claimCardClickReward() {
    const id = data.id;
    if (!id) return;
    claimPartnerClickReward(id)
      .then(() => {
        markPartnerRewardClaimed(id, "click");
        setClickRewardError(null);
        setClickRewardJustClaimed(true);
        trackEvent("partner_click_reward_claimed", { partnerId: id });
        trackPartnerClickReward(data.clickRewardPoints);
        // Re-resolves the current identity so the header's total updates
        // without a reload, same as the video reward does.
        void refreshIdentity();
      })
      .catch((err: unknown) => {
        setClickRewardError(err instanceof Error ? err.message : t("common.couldNotRedeemThePoints"));
      });
  }
  // The ad's link opened — from the card's own button, or from the slim bar's
  // copy of it below lg (the experiment's). Same counting either way.
  function handleCtaClick(spot: PartnerClickSpot) {
    // Only counts as a click on the real ad while it's actually the thing
    // being shown — not while a real advertiser's slot is temporarily
    // swapped out for the house ad via showingHouseAd.
    if (showingRealAd && data.id) {
      signalingClient.reportPartnerClick(data.id);
      if (data.product) trackProductClick(data.product.interests);
      else trackPartnerClick(spot);
    }
    // Fire-and-forget alongside the navigation: the link opens in a new tab,
    // so this request isn't racing a page unload.
    if (cardClickRewardActive) claimCardClickReward();
    trackEvent("partner_card_clicked", {
      fallback: isFallback,
      example: showingExample,
      houseAd: !isFallback && showingHouseAd,
      spot,
    });
  }
  const cardSpot: PartnerClickSpot = isStage ? "stage" : "sidebar";
  // Click points in the experiment's "earn" look (see PartnerClickReward).
  const earnLook = inExperiment && cardClickRewardActive && Boolean(data.clickRewardPoints);

  // The watch-to-earn button, in whichever card is on screen: an ad's or a product's.
  const rewardButton = showingRealAd && data.id && data.rewardVideoUrl && data.rewardPoints ? (
    <button
      type="button"
      onClick={() => {
        trackEvent("partner_reward_video_opened", { partnerId: data.id });
        if (data.product) trackProductVideoOpen();
        else trackPartnerVideoOpen();
        openPopup("partner_reward", {
          // Sized to give the video roughly the room it had back when
          // this was a full-screen takeover, without becoming one: the
          // backdrop stays translucent and the call keeps running
          // behind it.
          // Wider when the ad has a long description beside the video.
          ...partnerRewardPopupSize(data.hasExtendedDescription),
          // The popup's own × is deliberately the only way out —
          // losing an almost-finished video to a stray backdrop click
          // or Escape means watching the whole thing again.
          closeOnEscape: false,
          closeOnClickOutside: false,
          requireAction: true,
          onClose: bumpRewardStateSoon,
          data: {
            partnerId: data.id,
            videoUrl: data.rewardVideoUrl,
            points: data.rewardPoints,
            title: data.title,
            description: data.description,
            hasExtendedDescription: data.hasExtendedDescription,
            imageUrl: data.imageUrl,
            buttonLabel: data.buttonLabel,
            buttonUrl: data.buttonUrl,
            buttonBackgroundColor: data.buttonBackgroundColor,
            buttonTextColor: data.buttonTextColor,
            isProduct: Boolean(data.product),
            productInterests: data.product?.interests,
            clickRewardPoints: clickRewardAppliesTo(data, "video")
              ? data.clickRewardPoints
              : null,
            onClaimed: bumpRewardStateSoon,
          },
        });
      }}
      // Glows in the main CTA's own color (same trick, same reason as
      // PartnerRewardModal's --partner-cta-glow-color): this button is
      // an outline sitting under that solid one, and sharing its color
      // is what makes the two read as one offer.
      style={{
        ["--partner-reward-glow-color" as string]: data.product
          ? "#059669"
          : (displayData.buttonBackgroundColor ?? "#18181b"),
      }}
      // The glow (see globals.css) runs only while there are still
      // points on the table. Once this browser has collected them the
      // button is a plain "assistir de novo" — animating it then would
      // be advertising a reward it can no longer pay.
      className={`mt-2 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-current px-3 py-1.5 text-xs font-semibold opacity-90 transition hover:opacity-100 ${
        rewardClaimedLocally ? "" : "partner-reward-glow"
      }`}
    >
      {/* The glow's streak, clipped to the button (see .partner-reward-sheen). */}
      {rewardClaimedLocally ? null : <span aria-hidden className="partner-reward-sheen" />}
      {/* The whole deal in one line: how long it takes and what it
          pays. The length used to be a badge off at the far end,
          which read as a detail about the button rather than as half
          of what is being offered — and it is the half somebody
          decides on. It is measured off the video itself (see the
          hook), so a video that has not answered yet falls back to
          the plain "Resgatar".

          Rewatching is always allowed — only the reward itself is
          one-time (see PartnerRewardModal, which knows not to let a
          rewatch pay out again). */}
      {rewardClaimedLocally ? (
        <span className="truncate">{t("partnerCard.watchAgain")}</span>
      ) : (
        <>
          <span className="truncate">
            {rewardDurationLabel
              ? t("partnerCard.watchAndRedeem", { duration: rewardDurationLabel })
              : t("common.redeem")}
          </span>
          <BsCoin className="h-3.5 w-3.5 shrink-0" />
          <span className="shrink-0 tabular-nums">{data.rewardPoints}</span>
        </>
      )}
    </button>
  ) : null;

  // One panel, two possible triggers (the counter inside the house ad, and
  // the one next to "Anuncie aqui também!" over a real ad) — only ever one of
  // them is on screen at a time, so they share both this markup and the
  // statsOpen state.
  const statsPanel = <PeopleOnlineStatsPanel />;

  return (
    <div
      // Height-capped everywhere, with its own scroll past the cap. The card
      // sits at the bottom of a column it shares with the participant list —
      // its own `w-64` aside from lg up, one drawer with the list *and* chat
      // below that (see WatchRoom) — and in both the list is the flexible
      // one: a `flex-1` next to this `shrink-0` shrinks to nothing, so an ad
      // with a long description used to take the entire column and leave the
      // list with no room at all. The cap is what makes that impossible
      // regardless of what an advertiser writes; the clamps below are what
      // keep it from being reached in the first place.
      ref={rootRef}
      // The measured cap (see the effect above) wins once it exists; the
      // classes are what hold the line on the very first paint, before
      // anything has been measured.
      style={isStage || maxCardHeight === null ? undefined : { maxHeight: maxCardHeight }}
      className={
        isStage
          ? "relative w-full max-w-xl shrink-0 text-left lg:max-w-2xl"
          : "relative mt-auto max-h-[33dvh] w-full shrink-0 overflow-y-auto lg:max-h-[45dvh]"
      }
      // Pointer events rather than mouse ones so a pen or a hovering trackpad
      // counts too; a touch device never hovers, so there the rotation simply
      // always proceeds.
      onPointerEnter={() => {
        hoveredRef.current = true;
      }}
      onPointerLeave={() => {
        hoveredRef.current = false;
      }}
      // Keyboard equivalent: someone tabbing through the card's buttons is
      // just as much "on it" as someone pointing at it.
      onFocusCapture={() => {
        hoveredRef.current = true;
      }}
      onBlurCapture={() => {
        hoveredRef.current = false;
      }}
    >
      {!isStage && (
        <div className="mb-1.5 flex items-stretch gap-1.5 lg:hidden">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg bg-zinc-100 px-3 py-1.5 text-left text-xs font-medium text-zinc-600 transition hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-full bg-black/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide dark:bg-white/10">
                {t("common.sponsored")}
              </span>
              <span className="truncate">{displayData.title}</span>
            </span>
            <ChevronUpIcon
              className={`h-3.5 w-3.5 shrink-0 transition-transform ${collapsed ? "rotate-180" : ""}`}
            />
          </button>
          {/* The experiment's: the ad's own button on the folded bar, so the
              one line a phone shows by default can be acted on without
              opening the card first. Only while folded — open, the card's
              own button is right there. */}
          {inExperiment && collapsed && (
            <a
              href={displayData.buttonUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handleCtaClick("bar")}
              className="flex max-w-[45%] shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition hover:opacity-90"
              style={{
                backgroundColor: displayData.buttonBackgroundColor ?? "#18181b",
                color: displayData.buttonTextColor ?? "#ffffff",
              }}
            >
              <span className="truncate">
                {selfServeHouseAd
                  ? t("partnerOrders.createMyAd")
                  : displayData.buttonLabel || t("affiliateProduct.seeOffer")}
              </span>
              {earnLook && <PartnerClickRewardPill points={data.clickRewardPoints!} size="sm" />}
            </a>
          )}
        </div>
      )}

      <div ref={contentRef} className={`${collapsed ? "hidden" : "block"} lg:block`}>
      {showingExample && (
        <div className="mb-2">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowingExample(false)}
              className="flex items-center gap-1 text-xs font-medium text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              <ArrowLeftIcon className="h-3 w-3" />
              {t("common.back")}
            </button>
            <span className="text-[10px] font-medium uppercase tracking-wide text-zinc-400 dark:text-zinc-600">
              {t("partnerCard.exampleAd")}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              trackEvent("partner_customizer_opened");
              setCustomizerOpen(true);
            }}
            className="block w-full rounded-lg border border-emerald-500/60 bg-emerald-500/10 px-3 py-1.5 text-center text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/20 dark:border-emerald-400/50 dark:text-emerald-400 dark:hover:bg-emerald-400/10"
          >
            {t("partnerCard.seeHowMyAdWillLook")}
          </button>
        </div>
      )}

      {showingRealAd && (
        <div className="mb-1.5 flex items-center gap-2">
          {peopleOnline !== null && (
            <Popover
              open={statsOpen}
              onClose={() => setStatsOpen(false)}
              placement="top"
              content={statsPanel}
            >
              <button
                type="button"
                onClick={() => setStatsOpen((open) => !open)}
                className="flex shrink-0 items-center gap-1 rounded-lg bg-zinc-100 px-2.5 py-1.5 text-xs font-medium text-emerald-600 transition hover:bg-zinc-200 dark:bg-zinc-900 dark:text-emerald-400 dark:hover:bg-zinc-800"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                {peopleOnline} on
                <ChevronUpIcon
                  className={`h-3 w-3 transition-transform ${statsOpen ? "rotate-180" : ""}`}
                />
              </button>
            </Popover>
          )}
          <button
            type="button"
            onClick={() => {
              trackEvent("partner_house_ad_from_real_ad");
              openPartnerPitch(openPopup, "real_ad");
            }}
            className="flex-1 rounded-lg bg-zinc-100 px-3 py-1.5 text-center text-xs font-semibold text-zinc-600 transition hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            {t("partnerCard.advertiseHereToo")}
          </button>
        </div>
      )}

      {(!isFallback || onLeaveHouseAd) && showingHouseAd && !showingExample && (
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setShowingHouseAd(false);
              onLeaveHouseAd?.();
            }}
            className="flex items-center gap-1 text-xs font-medium text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
          >
            <ArrowLeftIcon className="h-3 w-3" />
            {t("common.back")}
          </button>
          <span className="text-[10px] font-medium uppercase tracking-wide text-zinc-400 dark:text-zinc-600">
            {t("partnerCard.advertiseHere")}
          </span>
        </div>
      )}

      {showingRealAd && data.product ? (
        <AffiliateProductCard
          title={data.title}
          description={data.description}
          imageUrl={data.imageUrl}
          buttonLabel={data.buttonLabel}
          href={data.buttonUrl}
          product={data.product}
          layout={layout}
          onClick={() => handleCtaClick(cardSpot)}
          footer={rewardButton}
          headerExtra={
            (adsSettings || onDismiss) && (
            <span className="flex items-center gap-1">
              {adsSettings && <PartnerAdsSettingsButton folded={collapsed} />}
              {onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  aria-label={t("partnerCard.collapseAd")}
                  title={t("partnerCard.collapseAd")}
                  className="-mr-1 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full opacity-60 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                >
                  <ChevronUpIcon className="h-3.5 w-3.5 rotate-180" />
                </button>
              )}
            </span>
            )
          }
        />
      ) : (
      <div
        // On the stage, from sm up: its own horizontal layout — the banner on
        // the left, everything else in one box beside it — instead of the
        // sidebar's tall card stretched across the pane.
        //
        // A flex row of exactly two, deliberately, rather than the grid this
        // was: in a grid the copy's lines were rows of their own, and a banner
        // taller than them had its extra height shared out between them, which
        // left the chip, the headline and the copy floating apart.
        //
        // The banner is wide, and grows again from lg: the image is the only
        // part of an ad anybody looks at from across a room, and the copy
        // beside it is three short lines that do not need half a pane.
        className={`w-full overflow-hidden rounded-xl border border-zinc-200 p-3 dark:border-zinc-800 sm:p-4 ${
          isStage && heroImage ? "sm:flex sm:items-center sm:gap-5" : ""
        }`}
        style={{
          backgroundColor: displayData.backgroundColor ?? "#ffffff",
          color: displayData.textColor ?? "#18181b",
        }}
      >
        {heroImage && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={heroImage}
            alt=""
            // Grows only from lg, not from sm: between the two the card is
            // still inside the shared drawer, where every pixel it takes is
            // one the participant list loses.
            className={
              heroIsIcon
                ? // A square mark filling in for a missing banner: kept square
                  // and centred, at a size it was drawn to be read at. Cropping
                  // it to 16:9 the way a banner is cropped would cut the top
                  // and bottom off a logo.
                  `mx-auto mb-2 aspect-square rounded-xl object-cover ring-1 ring-black/10 dark:ring-white/10 ${
                    isStage ? "w-24 sm:mx-0 sm:mb-0 sm:w-32 sm:shrink-0" : "w-16 lg:w-20"
                  }`
                : isStage
                  ? // 16:9 in both directions now. It was squared off from sm
                    // up, which meant every banner — and they are all banners —
                    // lost its two ends to object-cover exactly where the logo
                    // and the call to action tend to sit.
                    "mb-2 aspect-video w-full rounded-lg object-cover sm:mb-0 sm:w-[15rem] sm:shrink-0 lg:w-[19rem]"
                  : "mb-2 max-h-20 w-full rounded-lg object-cover lg:max-h-32"
            }
          />
        )}

        {/* Everything that isn't the picture, in one box. It has to be one:
            the two sit side by side on the stage, and with each line its own
            grid row — which is what this was — the picture's height was shared
            out between them, prising the chip, the headline and the copy apart
            from each other down the height of the banner. */}
        <div className={isStage && heroImage ? "min-w-0 sm:flex-1" : "contents"}>
          <div className="mb-2 flex items-center justify-between gap-2">
            {showingHouseAdContent && showOnlineWidget && (
              <Popover
                open={statsOpen}
                onClose={() => setStatsOpen(false)}
                placement="top"
                content={statsPanel}
              >
                <button
                  type="button"
                  onClick={() => setStatsOpen((open) => !open)}
                  className="flex items-center gap-1 text-xs font-medium text-emerald-400 cursor-pointer"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                  {peopleOnline} online agora
                  <ChevronUpIcon
                    className={`h-3 w-3 transition-transform ${statsOpen ? "rotate-180" : ""}`}
                  />
                </button>
              </Popover>
            )}
            <span className={`flex shrink-0 items-center gap-1 ${onDismiss ? "ml-auto" : ""}`}>
              <span className="shrink-0 rounded-full bg-black/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-70 dark:bg-white/10">
                {t("common.sponsored")}
              </span>
              {adsSettings && !showingExample && <PartnerAdsSettingsButton folded={collapsed} />}
              {onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  aria-label={t("partnerCard.collapseAd")}
                  title={t("partnerCard.collapseAd")}
                  // In the ad's own text colour, like the chip beside it — the
                  // advertiser picks the background, so no fixed colour is safe.
                  className="-mr-1 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full opacity-60 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                >
                  <ChevronUpIcon className="h-3.5 w-3.5 rotate-180" />
                </button>
              )}
            </span>
          </div>

          <p className={`font-semibold ${isStage ? "text-sm sm:text-base" : "text-sm"}`}>
            {displayData.title}
          </p>
          {/* Cut only when the card wouldn't otherwise fit beside four
              participants (see the measuring effect) — a short ad in a tall
              column reads in full, exactly as written. */}
          <p
            ref={descriptionRef}
            className={`mt-1 whitespace-pre-line text-xs opacity-80 ${
              descriptionTruncated && !showFullDescription ? "line-clamp-3" : ""
            }`}
          >
            {displayData.description}
          </p>
          {descriptionTruncated && (
            <button
              type="button"
              onClick={() =>
                setExpandedDescription(showFullDescription ? null : displayData.description)
              }
              className="mt-0.5 text-xs font-semibold underline underline-offset-2 opacity-70 transition hover:opacity-100"
            >
              {showFullDescription ? t("partnerCard.readLess") : t("partnerCard.readMore")}
            </button>
          )}

          {earnLook && (
            <PartnerClickRewardHint points={data.clickRewardPoints!} className="mt-3 opacity-90" />
          )}
          <a
            href={selfServeHouseAd ? "/partner/new" : displayData.buttonUrl}
            target={selfServeHouseAd ? undefined : "_blank"}
            rel="noopener noreferrer"
            onClick={() => {
              if (selfServeHouseAd) trackPartnerOrderEvent(SELF_SERVE_PARTNER_EVENTS.ctaClick);
              handleCtaClick(cardSpot);
            }}
            // Full width of whatever column it is in, on the stage as much as
            // in the sidebar. The "Resgatar" button below is an outline sitting
            // under this solid one and reads as part of the same offer, which
            // only holds while the two are the same width — a CTA sized to its
            // own label left the pair ragged.
            className={`relative ${earnLook ? "mt-1.5" : "mt-3"} flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-center text-sm font-semibold transition hover:opacity-90`}
            style={{
              backgroundColor: displayData.buttonBackgroundColor ?? "#18181b",
              color: displayData.buttonTextColor ?? "#ffffff",
            }}
          >
            {/* "Resgatado!" is laid over the label rather than replacing it:
                the real content stays in the box (just invisible), so the
                button keeps the exact size it had a moment ago instead of
                resizing itself around a shorter word and back. */}
            <span
              className={`flex min-w-0 items-center justify-center gap-1.5 ${
                clickRewardJustClaimed ? "invisible" : ""
              }`}
            >
              {cardClickRewardActive && !earnLook && (
                <>
                  <BsCoin className="h-4 w-4 shrink-0" />
                  <span className="shrink-0 tabular-nums">{data.clickRewardPoints}</span>
                </>
              )}
              <span className="truncate">
                {selfServeHouseAd ? t("partnerOrders.createMyAd") : displayData.buttonLabel}
              </span>
              {earnLook && <PartnerClickRewardPill points={data.clickRewardPoints!} />}
            </span>
            {clickRewardJustClaimed && (
              <span className="absolute inset-0 flex items-center justify-center">{t("common.redeemed")}</span>
            )}
          </a>

          {clickRewardError && (
            <p className="mt-1.5 text-center text-[11px] font-medium text-amber-500">
              {clickRewardError}
            </p>
          )}

          {rewardButton}

          {showingHouseAdContent && (
            <button
              type="button"
              onClick={() => {
                trackEvent("partner_example_viewed");
                setStatsOpen(false);
                setShowingExample(true);
              }}
              className="mt-2 block w-full rounded-lg border border-current px-3 py-1.5 text-center text-xs font-medium opacity-70 transition hover:opacity-100"
            >
              {t("partnerCard.seeAnExampleAd")}
            </button>
          )}
        </div>
      </div>
      )}
      </div>

      {customizerOpen && (
        <PartnerAdCustomizer
          initial={CUSTOMIZER_STARTING_POINT}
          onClose={() => setCustomizerOpen(false)}
        />
      )}
    </div>
  );
}

/** "Anuncie aqui também!" — the pitch popup (see PartnerPitchModal). */
function openPartnerPitch(
  openPopup: ReturnType<typeof useNtPopups>["openPopup"],
  source: PartnerPitchSource
) {
  const data: PartnerPitchPopupData = { source };
  openPopup("partner_pitch", { ...PARTNER_PITCH_POPUP_SIZE, data });
}

/** "Curious how many people are here?" — what the online counter opens. */
function PeopleOnlineStatsPanel() {
  const t = useT();
  return (
    <div className="w-72 max-w-[calc(100vw-1rem)] rounded-lg border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-800 dark:bg-zinc-950">
      <p className="text-xs text-zinc-600 dark:text-zinc-400">
        {t("partnerCard.curiousToKnowHowManyPeople")}
      </p>
      {STATS_DASHBOARD_URL && (
        <a
          href={STATS_DASHBOARD_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackEvent("stats_dashboard_opened")}
          className="mt-2 flex items-center justify-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-center text-xs font-semibold text-white transition hover:opacity-90 dark:bg-zinc-50 dark:text-zinc-950"
        >
          <ChartIcon className="h-3.5 w-3.5" />
          {t("partnerCard.seeLiveStats")}
        </a>
      )}
    </div>
  );
}

/**
 * The points this browser can still collect from an ad: its video's, and its
 * click reward wherever that is offered (on the card, or in the video popup
 * when there is a video to open it). Per browser, like the card's own buttons
 * — the server's answer for this identity once it has come (see
 * hasClaimedPartnerReward), this browser's flag until then.
 */
function unclaimedPartnerPoints(partner: PartnerCardData): number {
  const id = partner.id;
  if (!id) return 0;
  let total = 0;
  if (partner.rewardVideoUrl && partner.rewardPoints && !hasClaimedPartnerReward(id, "video")) {
    total += partner.rewardPoints;
  }
  const clickReachable =
    clickRewardAppliesTo(partner, "card") ||
    (Boolean(partner.rewardVideoUrl) && clickRewardAppliesTo(partner, "video"));
  if (partner.clickRewardPoints && clickReachable && !hasClaimedPartnerReward(id, "click")) {
    total += partner.clickRewardPoints;
  }
  return total;
}

/**
 * The ad, folded down by somebody who may put it away (see GroupPartnerSlot):
 * a slim strip at the foot of its column instead of the whole card.
 *
 * Folded rather than closed. The ad on now keeps its name, in its own colours,
 * so the advertiser is still there to be seen and to be opened again with a
 * press; and so does what is the site's own — how many people are online, and
 * "Anuncie aqui você também!", which is the slot selling itself. A folded ad
 * counts no impressions (its slot says so to usePartnerAd): a name on a strip
 * is not the card an advertiser paid to have seen.
 *
 * The ad's row sits under the site's own, at the very foot of the column.
 * With no real ad on — only the house ad, whose name would just repeat
 * "anuncie aqui" — there is no name to show, and the strip is one row.
 */
export function PartnerCardMinimized({
  partner,
  onRestore,
}: {
  /** The ad being served, or null for none (the house ad). */
  partner: PartnerCardData | null;
  onRestore: () => void;
}) {
  const t = useT();
  const peopleOnline = usePeopleOnline();
  const [statsOpen, setStatsOpen] = useState(false);
  const { openPopup } = useNtPopups();
  usePartnerRewardStatus(partner?.product && !partner.rewardVideoUrl ? null : partner?.id);
  // Points still on the table here. Said on the strip, glinting the way the
  // card's own "Resgatar" does, since folding the ad away is otherwise the
  // easiest way never to find out they were there. Read on every render, like
  // the card's buttons, which the hook above re-renders when the server answers.
  const points = partner ? unclaimedPartnerPoints(partner) : 0;
  return (
    <div className="mt-auto w-full shrink-0 overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-center gap-1.5 p-1.5">
        {peopleOnline !== null && (
          <Popover
            open={statsOpen}
            onClose={() => setStatsOpen(false)}
            placement="top"
            content={<PeopleOnlineStatsPanel />}
          >
            <button
              type="button"
              onClick={() => setStatsOpen((open) => !open)}
              className="flex shrink-0 items-center gap-1 rounded-lg bg-zinc-100 px-2.5 py-1.5 text-xs font-medium text-emerald-600 transition hover:bg-zinc-200 dark:bg-zinc-900 dark:text-emerald-400 dark:hover:bg-zinc-800"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
              {peopleOnline} on
              <ChevronUpIcon className={`h-3 w-3 transition-transform ${statsOpen ? "rotate-180" : ""}`} />
            </button>
          </Popover>
        )}
        <button
          type="button"
          onClick={() => {
            trackEvent("partner_house_ad_from_minimized");
            openPartnerPitch(openPopup, "minimized");
          }}
          className="min-w-0 flex-1 truncate rounded-lg bg-zinc-100 px-3 py-1.5 text-center text-xs font-semibold text-zinc-600 transition hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          {t("partnerCard.advertiseHereToo")}
        </button>
        {/* With an ad on, its own row below is the way back. */}
        {!partner && (
          <button
            type="button"
            onClick={onRestore}
            aria-label={t("partnerCard.showAd")}
            title={t("partnerCard.showAd")}
            className="flex shrink-0 items-center justify-center rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
          >
            <ChevronUpIcon className="h-4 w-4" />
          </button>
        )}
      </div>
      {partner && (
        // The whole row is the way back to the card: it is the ad, folded.
        <button
          type="button"
          onClick={onRestore}
          aria-label={
            points > 0
              ? `${t("partnerCard.showAd")}: ${partner.title} — ${t("partnerCard.pointsToRedeem", {
                  points: points.toLocaleString(formatLocale()),
                })}`
              : `${t("partnerCard.showAd")}: ${partner.title}`
          }
          title={t("partnerCard.showAd")}
          className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs font-semibold transition hover:opacity-90"
          style={{
            backgroundColor: partner.backgroundColor ?? "#ffffff",
            color: partner.textColor ?? "#18181b",
          }}
        >
          {/* At 16px a banner is a smear, so this is the icon's slot — see
              partnerSquareImage, which falls back to the banner anyway for an
              ad that has no icon. */}
          {partnerSquareImage(partner) && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={partnerSquareImage(partner)!}
              alt=""
              className="h-4 w-4 shrink-0 rounded object-cover"
            />
          )}
          <span className="min-w-0 flex-1 truncate">{partner.title}</span>
          {points > 0 && (
            // In the ad's own button colours — the ones its "Resgatar" wears.
            <span
              title={t("partnerCard.pointsToRedeem", { points: points.toLocaleString(formatLocale()) })}
              className="partner-reward-glow flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
              style={{
                backgroundColor: partner.buttonBackgroundColor ?? "#18181b",
                color: partner.buttonTextColor ?? "#ffffff",
                ["--partner-reward-glow-color" as string]: partner.buttonBackgroundColor ?? "#18181b",
              }}
            >
              <span aria-hidden className="partner-reward-sheen" />
              <BsCoin className="h-3 w-3 shrink-0" />
              {points.toLocaleString(formatLocale())}
            </span>
          )}
          <span className="shrink-0 rounded-full bg-black/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide opacity-70 dark:bg-white/10">
            {t("common.sponsored")}
          </span>
          {/* The ad's own button colour, as a dot — the second colour of it;
              the points badge already wears it when there is one. */}
          {partner.buttonBackgroundColor && points === 0 && (
            <span
              aria-hidden
              className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/10"
              style={{ backgroundColor: partner.buttonBackgroundColor }}
            />
          )}
          <ChevronUpIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
        </button>
      )}
    </div>
  );
}
