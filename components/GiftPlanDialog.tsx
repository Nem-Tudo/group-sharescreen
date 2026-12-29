"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MdCardGiftcard, MdCheckCircle, MdClose, MdContentCopy, MdLink, MdOpenInNew, MdPersonSearch, MdSearch } from "react-icons/md";
import useNtPopups from "ntpopups";
import { DisplayUserName } from "@/components/DisplayUserName";
import { UserAvatar } from "@/components/UserAvatar";
import { PixIcon } from "@/components/icons";
import { planIcon } from "@/components/planIcons";
import { PixChargeContent } from "@/components/PixChargeModal";
import { useAuth } from "@/lib/AuthContext";
import { planTierOf, verifiedBadge } from "@/lib/entitlements";
import { planTone, type PlanTone } from "@/components/PlanBand";
import { searchPeople, type SocialUser } from "@/lib/socialApi";
import { useSocialGraph } from "@/lib/useSocialGraph";
import {
  fetchGiftStatus,
  fetchMyGifts,
  fetchPremiumPlans,
  startGiftPix,
  type BillingCycle,
  type GiftCharge,
  type PremiumPlan,
  type PurchasedGift,
  RECOMMENDED_PLAN_ID,
} from "@/lib/premiumApi";
import { useI18n } from "@/lib/useI18n";
import { holdPaymentShake, useShake } from "@/lib/useShake";
import { proHref } from "@/lib/proSourceAttribution";
import { ProSaleBanner } from "@/components/ProSaleBanner";
import { saleOf, useSaleEpoch } from "@/lib/proSale";
import { useAppStoreBilling } from "@/components/NotSoldInApp";
import { buyAppleGift, planEntry, productFor, trackAppleStoreView, useAppleStore } from "@/lib/appleStore";

// "Presentear": buy a plan for somebody else.
//
// Two shapes, and the toggle at the top is the whole difference:
//
//   uma pessoa — you name an account at the till, and the days land on it the
//     moment the money does. Nothing to send, nothing to lose.
//   um link — you buy it unaddressed and get golive.../gift/<código> back.
//     Whoever opens that and presses "resgatar" is who gets it.
//
// The link exists because most presents are for somebody who is not here yet.
// "Escolha a conta" has no answer for a friend who has never registered, and
// that is exactly the person a present is most likely to be for — it is how
// they arrive.
//
// Pix and only Pix, and that is the product rather than a shortcut: the card
// path is a *preapproval*, a standing monthly mandate on whoever pays. As a
// present that would be somebody signing up to be charged every month, for
// ever, for a benefit held by another account — with the recipient holding the
// only reason to end it and no way to. One charge, a fixed stretch of days, is
// what a present actually is.
//
// An ntpopups popup, registered as "gift_plan" in NtPopups.tsx and opened by
// name — so this file draws a card and nothing else. The library owns the
// backdrop, the centring, the escape key, the animation and, crucially, where
// in the document the thing is mounted.
//
// That last one is why it is worth being one at all. Both callers sit inside
// an element with a `backdrop-filter` on it — the translucent site header, and
// /pro when it is itself a dialog — and a backdrop-filter makes its element a
// containing block for fixed descendants. Rendered in place, "fixed inset-0"
// stopped meaning the viewport and started meaning the header: the dark
// backdrop covered a 56-pixel strip and the page behind it stayed lit. Opening
// by name is the version of that fix that cannot be reintroduced by a third
// caller who does not know the rule.
//
// The Pix code is a *step*, not a second window: it replaces this card rather
// than floating over it (see PixChargeContent, which is the same screen /pro
// shows in a dialog of its own). A popup that opens an overlay of its own is
// the stacking problem above, one layer up.

const SEARCH_DEBOUNCE_MS = 300;
/** How often the buyer's screen asks whether the money landed. */
const POLL_MS = 4000;

/** The address a code travels as. Matches app/gift/[code]/page.tsx. */
function giftLink(code: string): string {
  if (typeof window === "undefined") return `/gift/${code}`;
  return `${window.location.origin}/gift/${code}`;
}

function PersonRow({ user, onSelect }: { user: SocialUser; onSelect: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-left transition hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-600"
      >
        <UserAvatar
          src={user.avatarUrl}
          name={user.displayName}
          size={32}
          className="shrink-0"
          userId={user.id}
        />
        <span className="min-w-0 flex-1">
          <DisplayUserName
            name={user.displayName}
            verified={verifiedBadge(user.flags)}
            flags={user.flags}
            bot={user.bot}
            color={user.nameColor}
            className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100"
          />
          <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
            @{user.username}
          </span>
        </span>
      </button>
    </li>
  );
}

/** A numbered section heading — the form reads as two steps, then a button. */
function StepTitle({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-[11px] font-bold text-white dark:bg-zinc-100 dark:text-zinc-900">
        {n}
      </span>
      {children}
    </h3>
  );
}

/** A chosen plan card, in its plan's colour — ruby, gold or blue, like its badge. */
const TONE_CARD_CHOSEN: Record<PlanTone, string> = {
  ruby: "border-rose-700 bg-rose-50 dark:border-rose-600 dark:bg-rose-950/40",
  gold: "border-amber-500 bg-amber-50 dark:border-amber-500 dark:bg-amber-950/30",
  blue: "border-blue-500 bg-blue-50 dark:border-blue-500 dark:bg-blue-950/30",
};

const TONE_CHECK: Record<PlanTone, string> = {
  ruby: "text-rose-700 dark:text-rose-500",
  gold: "text-amber-500",
  blue: "text-blue-500",
};


/**
 * One code, with the button that matters.
 *
 * Copying the whole link rather than the code alone: the code is not the thing
 * anybody wants to send, and a friend who receives two dozen characters with
 * no address has been given a puzzle.
 */
function CodeRow({ code, label }: { code: string; label?: string }) {
  const { t, tc } = useI18n();
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(false);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(giftLink(code));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard refused (an insecure origin, a permission denied). Showing
      // the link is the repair: it is then on screen and selectable, the same
      // fallback the Pix code uses.
      setShown(true);
    }
  }, [code]);

  return (
    <div className="flex flex-col gap-1.5">
      {label && <span className="text-xs text-zinc-500 dark:text-zinc-400">{label}</span>}
      <div className="flex items-center gap-2">
        {/* Truncated while it is only a label, and whole once it is the
            fallback: `shown` means the clipboard refused, and a link somebody
            has to read off the screen and retype cannot be cut off. */}
        <code
          className={`min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 ${
            shown ? "break-all leading-snug" : "truncate"
          }`}
        >
          {shown ? giftLink(code) : `/gift/${code}`}
        </code>
        <button
          type="button"
          onClick={() => void copy()}
          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-2 text-xs font-medium text-white transition hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
        >
          {copied ? (
            <MdCheckCircle className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <MdContentCopy className="h-3.5 w-3.5 shrink-0" />
          )}
          {copied ? t("common.copied") : t("common.copy")}
        </button>
      </div>
    </div>
  );
}

export type GiftPlanPopupData = {
  /** Which plan to open on. The caller usually knows — see ProPanel. */
  initialPlanId?: string;
};

/**
 * Mounted only while open, like every other popup here and for the same
 * reason: unmounting is what throws away the chosen person, the search and the
 * code on screen, so reopening is a fresh present rather than the last one's
 * leftovers.
 */
export function GiftPlanDialog({
  id,
  closePopup,
  data,
}: {
  /** This popup's id. The library spreads a popup's settings into its props. */
  id?: string;
  closePopup: (hasAction?: boolean) => void;
  data?: GiftPlanPopupData;
}) {
  const { t, tc } = useI18n();
  const { updatePopup } = useNtPopups();
  const rootRef = useRef<HTMLDivElement>(null);
  const initialPlanId = data?.initialPlanId;
  const { account } = useAuth();
  const { graph } = useSocialGraph();
  // Which shape of present. The link is the default: it is the one that works
  // for anybody, including the people most presents are meant for — the ones
  // who do not have an account yet.
  const [mode, setMode] = useState<"link" | "person">("link");
  const [query, setQuery] = useState("");
  // Tagged with the query that produced it, same as AddFriendDialog: the
  // previous answer stays on screen while the next is in flight, because a
  // list that blinks through empty on every keystroke is harder to read than
  // one that is briefly a letter behind.
  const [result, setResult] = useState<{ query: string; hits: SocialUser[] } | null>(null);
  const [recipient, setRecipient] = useState<SocialUser | null>(null);
  const [plans, setPlans] = useState<PremiumPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(initialPlanId ?? null);
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only ever shown after the API asks for it — an account created through
  // Discord or Google already has an address on file. Same rule as /pro.
  const [needsEmail, setNeedsEmail] = useState(false);
  const [email, setEmail] = useState("");
  // The buyer's CPF or CNPJ, asked for on the same terms as the address above:
  // only once a charge has actually been refused for want of it. See the API's
  // pixFailure — whether a Pix charge needs a document depends on the provider
  // and on the seller's account, so it is not a field to put in front of
  // everybody.
  const [needsTaxId, setNeedsTaxId] = useState(false);
  const [taxId, setTaxId] = useState("");
  const [charge, setCharge] = useState<GiftCharge | null>(null);
  // The money landed. Not "delivered": a link is paid long before anybody
  // redeems it, and the buyer's screen is finished at the payment either way.
  const [settled, setSettled] = useState(false);
  // Codes bought earlier and never handed over. The reason this list is here
  // at all: a link is shown once, and without somewhere to read it again a
  // closed tab is money gone.
  const [myGifts, setMyGifts] = useState<PurchasedGift[]>([]);
  // Inside the iOS app with in-app purchase the present is paid through Apple
  // (lib/appleStore.ts): Apple's price on the cards, no Pix, no email.
  const billing = useAppStoreBilling();
  const apple = useAppleStore(billing);
  // Keyed by what was bought: a different present is a new purchase, so the
  // success view only stands while the same choice is on screen.
  const [appleDoneFor, setAppleDoneFor] = useState<{ key: string; code: string | null } | null>(null);
  const appleKey = [selectedPlanId, cycle, mode, recipient?.id ?? ""].join("|");
  const appleDone = appleDoneFor?.key === appleKey ? appleDoneFor : null;
  const appleViewed = useRef(false);
  useEffect(() => {
    if (billing && apple.status === "ready" && !appleViewed.current) {
      appleViewed.current = true;
      trackAppleStoreView("gift");
    }
  }, [billing, apple.status]);
  const applePrice = (planId: string) =>
    productFor(apple, planEntry(apple, planId, cycle)?.giftProductId)?.displayPrice ?? null;

  // Derived rather than stored, so the picker cannot end up naming a plan the
  // list no longer has.
  const plan = plans.find((entry) => entry.id === selectedPlanId) ?? plans[0] ?? null;
  const pricing = plan?.cycles?.find((entry) => entry.cycle === cycle) ?? null;
  const mark = planIcon(plan?.iconId);
  // Everything past the recipient waits on one answer: who is this for. A
  // link has no such question, so it is ready from the moment it is chosen.
  const addressed = mode === "person" ? recipient : null;
  const ready = mode === "link" || Boolean(addressed);
  const unclaimed = myGifts.filter((gift) => gift.code && gift.status === "paid");

  // Only the × closes this popup: a stray click or Escape would take away the
  // recipient being chosen or the code being paid. Set here rather than where
  // it is opened, because it is opened from several places.
  useEffect(() => {
    if (id) updatePopup(id, { closeOnEscape: false, closeOnClickOutside: false });
  }, [id, updatePopup]);

  // While a charge is being created the × is refused too. The request is creating a
  // charge at the payment provider, and closing now would throw away the only screen
  // that could show its code. `requireAction` is the library's own lock: with
  // it on, only closePopup(true) gets through, and nothing here calls that
  // while busy. Only touched once it has been set, so an idle popup is never
  // updated for nothing.
  const lockedRef = useRef(false);
  useEffect(() => {
    if (!id || busy === lockedRef.current) return;
    lockedRef.current = busy;
    updatePopup(id, { requireAction: busy });
  }, [id, busy, updatePopup]);
  // And it shakes, on the library's <dialog> — the box the person sees — not
  // on this card inside it, which would jitter within a frame that stood still.
  useShake(() => rootRef.current?.closest("[data-popup-id]"), busy);

  // Read again when a running sale ends (see lib/proSale).
  const saleEpoch = useSaleEpoch(saleOf(plans)?.endsAt ?? null);
  useEffect(() => {
    const controller = new AbortController();
    // Personal: the buyer's own side of the Pro price experiment.
    void fetchPremiumPlans(controller.signal, { personal: true }).then((loaded) => {
      if (controller.signal.aborted) return;
      setPlans((current) => (loaded.length > 0 ? loaded : current));
    });
    return () => controller.abort();
  }, [saleEpoch]);
  useEffect(() => {
    const controller = new AbortController();
    void fetchMyGifts(controller.signal).then(setMyGifts);
    return () => controller.abort();
  }, []);

  const trimmed = query.trim().replace(/^@/, "");
  const searchable = trimmed.length >= 2;

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchPeople(trimmed, controller.signal).then((hits) => {
        if (controller.signal.aborted) return;
        setResult({ query: trimmed, hits });
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchable, trimmed]);

  const check = useCallback(async () => {
    if (!charge) return;
    const status = await fetchGiftStatus(charge.giftId);
    if (!status || status.status === "pending") return;
    setSettled(true);
    // So the list at the bottom has this code in it the moment the dialog is
    // reopened, rather than one refresh later.
    void fetchMyGifts().then(setMyGifts);
  }, [charge]);

  // The buyer's own account never changes when a gift is paid — the days go
  // somewhere else, or nowhere yet — so there is nothing on this screen that
  // would notice the money landing except asking. Stops once it has.
  useEffect(() => {
    if (!charge || settled) return;
    const timer = setInterval(() => void check(), POLL_MS);
    return () => clearInterval(timer);
  }, [charge, settled, check]);

  // Whoever is on screen to choose from: your friends until something is
  // typed, the server's answer after.
  const people: SocialUser[] = searchable ? result?.hits ?? [] : graph.friends;
  // Never yourself. The API refuses it anyway (a present for yourself is just
  // a subscription), but a row that can only be pressed to be told "no" is a
  // row that should not be there.
  const choices = people.filter((user) => user.id !== account?.id);

  async function payWithApple() {
    if (!plan || busy || !ready) return;
    setBusy(true);
    setError(null);
    const result = await buyAppleGift({ planId: plan.id, cycle, ...(addressed ? { toUserId: addressed.id } : {}) });
    setBusy(false);
    if (result.ok) {
      const status = result.giftId ? await fetchGiftStatus(result.giftId) : null;
      setAppleDoneFor({ key: appleKey, code: status?.code ?? null });
      void fetchMyGifts().then(setMyGifts);
      return;
    }
    if (result.reason === "cancelled") return;
    setError(
      result.reason === "pending"
        ? t("appleStore.pending")
        : result.error && result.reason === "failed" && !result.error.startsWith("HTTP")
          ? result.error
          : t("appleStore.failed")
    );
  }

  async function pay() {
    if (billing) {
      await payWithApple();
      return;
    }
    if (!plan || busy || !ready) return;
    const startedAt = Date.now();
    setBusy(true);
    setError(null);
    const outcome = await startGiftPix({
      ...(addressed ? { toUserId: addressed.id } : {}),
      planId: plan.id,
      cycle,
      email: needsEmail ? email.trim() : undefined,
      taxId: needsTaxId ? taxId.trim() : undefined,
    });
    await holdPaymentShake(startedAt);
    if (outcome.ok) {
      setSettled(false);
      setCharge(outcome.charge);
      setNeedsEmail(false);
      setNeedsTaxId(false);
    } else {
      setError(outcome.error);
      if (outcome.needsEmail) setNeedsEmail(true);
      if (outcome.needsTaxId) setNeedsTaxId(true);
    }
    setBusy(false);
  }

  return (
    // The card, and only the card: no backdrop, no positioning, no portal —
    // the library owns all three (see the header). Its own background and
    // width, exactly as the other popups in this app declare theirs.
    <div
      ref={rootRef}
      aria-busy={busy || undefined}
      className={`flex ${charge ? "w-96" : "w-[40rem]"} max-w-[calc(100vw-1rem)] flex-col bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50`}
    >
      {charge ? (
        // The Pix step, in place of the form rather than over it. Keyed by the
        // payment so a second code starts with its own clock and its own
        // "copiado" — see PixChargeContent.
        <PixChargeContent
          key={charge.paymentId}
          charge={charge}
          paid={settled}
          confirmation={
            plan
              ? {
                  planId: plan.id,
                  planTitle: plan.title,
                  planIconId: plan.iconId,
                  gift: true,
                  recipient: addressed,
                  // Named at the till, it rains the recipient's face — the
                  // present is theirs. A link has nobody yet, so it is the
                  // buyer's own.
                  face: addressed
                    ? { name: addressed.displayName, avatarUrl: addressed.avatarUrl }
                    : account
                      ? { name: account.displayName, avatarUrl: account.avatarUrl }
                      : null,
                }
              : null
          }
          paidMessage={
            addressed
              ? t("giftPlanDialog.giftDeliveredDisplaynameAlreadyHasValue", { displayName: addressed.displayName, value: plan?.title ?? t("common.plan") })
              : t("giftPlanDialog.paymentConfirmedNowJustSendThe")
          }
          paidExtra={
            // The link, at the one moment the buyer is certainly looking. It
            // is also in the list on the form behind this step, which is what
            // makes closing the popup survivable.
            !addressed && charge.code ? (
              <div className="w-full text-left">
                <CodeRow code={charge.code} />
              </div>
            ) : null
          }
          busy={busy}
          onRegenerate={() => void pay()}
          onCheckNow={() => void check()}
          onClose={() => {
            // A delivered present is a finished errand, so the popup goes with
            // it — unless there is a link to hand over, in which case going
            // back to the form is what puts it somewhere it can be read again.
            if (settled && addressed) closePopup(true);
            else setCharge(null);
          }}
        />
      ) : (
        <div className="flex max-h-[85dvh] flex-col overflow-hidden">
          {/* Header: a soft band in the gift colour, so the popup reads as a
              present before a word of it is read. It stays put and only the
              form below scrolls; shrink-0 because a flex column would otherwise
              squash it on a short monitor. Tighter there, too. */}
          <div className="relative shrink-0 overflow-hidden border-b border-zinc-200 bg-gradient-to-br from-emerald-50 via-white to-teal-50 px-6 pt-6 pb-5 [@media(max-height:760px)]:py-3 dark:border-zinc-800 dark:from-emerald-950/50 dark:via-zinc-950 dark:to-teal-950/40">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-white shadow-sm shadow-emerald-500/30">
                  <MdCardGiftcard className="h-6 w-6" />
                </span>
                <h2 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {t("giftPlanDialog.giftAPlan")}
                </h2>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {/* The full Pro page, in a new tab — same reasoning as the Pro
                    popup's (see ProPanel): this is opened from inside rooms,
                    and navigating would leave the call. */}
                <a
                  href={proHref("gift_dialog", plan?.id)}
                  target="_blank"
                  rel="noopener"
                  aria-disabled={busy || undefined}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-500 transition hover:bg-black/5 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-zinc-100 ${
                    busy ? "pointer-events-none opacity-40" : ""
                  }`}
                >
                  <MdOpenInNew className="h-4 w-4" />
                  <span className="hidden sm:inline">{t("pro.proPanel.openFullPage")}</span>
                </a>
                <button
                  type="button"
                  onClick={() => closePopup(false)}
                  disabled={busy}
                  aria-label={t("common.close")}
                  className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-black/5 hover:text-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-white/10 dark:hover:text-zinc-200"
                >
                  <MdClose className="h-5 w-5" />
                </button>
              </div>
            </div>
            {/* Below the row rather than beside the title, so it gets the full
                width instead of sharing it with the buttons on the right. */}
            <p className="mt-3 text-sm text-zinc-500 [@media(max-height:760px)]:hidden dark:text-zinc-400">
              {t("giftPlanDialog.youPayOnceAndThePerson")}
            </p>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-5">
            {/* 1. Who it is for. */}
            <section className="flex flex-col gap-3">
              <StepTitle n={1}>{t("giftPlanDialog.whoIsItFor")}</StepTitle>
              {/* Which shape. Locked once a code exists: the charge already
                  names a shape on the server. */}
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900">
                {(["link", "person"] as const).map((option) => {
                  const chosen = mode === option;
                  const Icon = option === "link" ? MdLink : MdPersonSearch;
                  return (
                    <button
                      key={option}
                      type="button"
                      disabled={Boolean(charge)}
                      onClick={() => setMode(option)}
                      aria-pressed={chosen}
                      className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                        chosen
                          ? "bg-white text-zinc-950 shadow-sm dark:bg-zinc-800 dark:text-zinc-50"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {option === "link" ? t("giftPlanDialog.generateALink") : t("giftPlanDialog.chooseSomeone")}
                    </button>
                  );
                })}
              </div>

              {mode === "link" ? (
                <p className="text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
                  {t("giftPlanDialog.youGetALinkToSend")}
                </p>
              ) : recipient ? (
                <div className="flex items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/5 px-3 py-2.5">
                  <UserAvatar
                    src={recipient.avatarUrl}
                    name={recipient.displayName}
                    size={36}
                    className="shrink-0"
                    userId={recipient.id}
                  />
                  <span className="min-w-0 flex-1">
                    <DisplayUserName
                      name={recipient.displayName}
                      verified={verifiedBadge(recipient.flags)}
                      flags={recipient.flags}
                      bot={recipient.bot}
                      color={recipient.nameColor}
                      className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100"
                    />
                    <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                      @{recipient.username}
                    </span>
                  </span>
                  {/* Disabled once a code exists: the charge names this
                      person on the server. */}
                  <button
                    type="button"
                    disabled={Boolean(charge)}
                    onClick={() => setRecipient(null)}
                    className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    {t("common.change")}
                  </button>
                </div>
              ) : (
                <>
                  <div className="relative">
                    <MdSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t("giftPlanDialog.searchByUsername")}
                      className="w-full rounded-xl border border-zinc-300 bg-white py-2.5 pl-9 pr-3 text-sm text-zinc-950 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                    />
                  </div>
                  {choices.length === 0 ? (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {searchable
                        ? t("common.nobodyFoundWithThatName")
                        : t("giftPlanDialog.searchByTheUsernameOfWhoever")}
                    </p>
                  ) : (
                    <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
                      {choices.map((user) => (
                        <PersonRow key={user.id} user={user} onSelect={() => setRecipient(user)} />
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>

            {/* 2. Which plan, and for how long. */}
            {ready && plans.length > 0 && (
              <section className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StepTitle n={2}>{t("giftPlanDialog.whichPlan")}</StepTitle>
                  {/* How long. In days rather than "Mensal"/"Anual": a present
                      does not renew, so a billing word would promise a
                      subscription this cannot hold. */}
                  {plan?.cycles && plan.cycles.length > 1 && (
                    <div className="inline-flex rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900">
                      {plan.cycles.map((entry) => {
                        const chosen = entry.cycle === cycle;
                        return (
                          <button
                            key={entry.cycle}
                            type="button"
                            disabled={Boolean(charge)}
                            onClick={() => setCycle(entry.cycle)}
                            aria-pressed={chosen}
                            className={`rounded-lg px-3 py-1 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                              chosen
                                ? "bg-white text-zinc-950 shadow-sm dark:bg-zinc-800 dark:text-zinc-50"
                                : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                            }`}
                          >
                            {tc("common.dayCount", entry.periodDays)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* The sale, while one runs (see lib/proSale). Not once a
                    code is on screen: by then the price is settled. */}
                {saleOf(plans) && !charge && !billing && <ProSaleBanner sale={saleOf(plans)!} compact gift />}

                {/* Cards side by side, one per plan, each in its own colour.
                    Only with something to choose between, exactly as on /pro. */}
                {plans.length > 1 && (
                  <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-3">
                    {plans.map((entry) => {
                      const entryMark = planIcon(entry.iconId);
                      const chosen = entry.id === plan?.id;
                      const recommended = entry.id === RECOMMENDED_PLAN_ID;
                      const tone = planTone(planTierOf(entry.id));
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          disabled={Boolean(charge)}
                          onClick={() => setSelectedPlanId(entry.id)}
                          aria-pressed={chosen}
                          className={`relative flex items-center gap-3 rounded-2xl border-2 px-4 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60 sm:flex-col sm:items-start sm:gap-2 sm:py-4 ${
                            chosen
                              ? `${TONE_CARD_CHOSEN[tone]}`
                              : "border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-700"
                          }`}
                        >
                          {recommended && (
                            <span className="absolute -top-2.5 right-3 rounded-full bg-amber-500 px-2 py-0.5 text-[11px] leading-4 font-semibold text-white shadow-sm sm:right-auto sm:left-1/2 sm:-translate-x-1/2">
                              {t("pro.proPanel.recommended")}
                            </span>
                          )}
                          <entryMark.Icon className={`h-7 w-7 shrink-0 ${entryMark.className}`} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                              {entry.title.replace(/^Go\s*Live\s+/i, "")}
                            </span>
                            {/* The regular price struck above the sale's, so the
                                discount is visible on the card being picked. */}
                            {!billing && entry.sale && entry.cycles?.find((c) => c.cycle === cycle)?.fullPriceLabel && (
                              <span className="block text-xs text-zinc-400 line-through dark:text-zinc-500">
                                {entry.cycles.find((c) => c.cycle === cycle)!.fullPriceLabel}
                              </span>
                            )}
                            <span className="mt-0.5 block text-lg font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
                              {billing
                                ? applePrice(entry.id) ?? "—"
                                : entry.cycles?.find((c) => c.cycle === cycle)?.priceLabel ?? entry.priceLabel}
                            </span>
                          </span>
                          {chosen && (
                            <MdCheckCircle className={`absolute top-2.5 right-2.5 hidden h-5 w-5 sm:block ${TONE_CHECK[tone]}`} />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {needsEmail && (
                  <label className="flex flex-col gap-1 text-sm text-zinc-700 dark:text-zinc-300">
                    <span>{t("common.emailForThePayment")}</span>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoComplete="email"
                      placeholder="voce@exemplo.com"
                      className="w-full rounded-xl border border-zinc-300 px-3 py-2.5 text-sm text-zinc-950 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                    />
                    <span className="text-xs text-zinc-500 dark:text-zinc-400">
                      {t("common.usedOnlyForTheChargeOn")}
                    </span>
                  </label>
                )}

                {needsTaxId && (
                  <label className="flex flex-col gap-1 text-sm text-zinc-700 dark:text-zinc-300">
                    <span>{t("common.taxIdForThePayment")}</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={taxId}
                      onChange={(e) => setTaxId(e.target.value)}
                      placeholder="000.000.000-00"
                      className="w-full rounded-xl border border-zinc-300 px-3 py-2.5 text-sm text-zinc-950 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                    />
                    <span className="text-xs text-zinc-500 dark:text-zinc-400">
                      {t("common.taxIdUsedOnlyForTheCharge")}
                    </span>
                  </label>
                )}
              </section>
            )}

            {/* The summary and the button, together, so what is being paid
                for is right next to the thing that pays for it. */}
            {ready && plan && (
              <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
                <p className="flex items-start gap-2 text-sm text-zinc-600 dark:text-zinc-300">
                  <mark.Icon className={`mt-0.5 h-4 w-4 shrink-0 ${mark.className}`} />
                  <span>
                    {addressed ? addressed.displayName : t("giftPlanDialog.whoRedeemsIt")} recebe{" "}
                    <strong className="font-semibold text-zinc-900 dark:text-zinc-50">
                      {pricing?.periodDays ?? 30} dias de {plan.title}
                    </strong>
                    {t("giftPlanDialog.itDoesNotRenewOnIts")}
                  </span>
                </p>
                {/* Hidden while a code is on screen rather than disabled:
                    pressing it again would mint a second charge. */}
                {billing && appleDone ? (
                  // Paid through Apple. A link is shown here once, and stays in
                  // the list below for later.
                  <div className="flex flex-col gap-2">
                    <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                      {addressed
                        ? t("giftPlanDialog.giftDeliveredDisplaynameAlreadyHasValue", { displayName: addressed.displayName, value: plan.title })
                        : t("giftPlanDialog.paymentConfirmedNowJustSendThe")}
                    </p>
                    {!addressed && appleDone.code && <CodeRow code={appleDone.code} />}
                  </div>
                ) : billing && !charge ? (
                  <button
                    type="button"
                    onClick={() => void pay()}
                    disabled={busy || !plan.available || !applePrice(plan.id)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm shadow-emerald-600/30 transition hover:bg-emerald-500 disabled:opacity-60"
                  >
                    <MdCardGiftcard className="h-4 w-4 shrink-0" />
                    {busy
                      ? t("appleStore.buying")
                      : t("giftPlanDialog.giftItForValue", { value: applePrice(plan.id) ?? "" })}
                  </button>
                ) : !charge && (
                  <button
                    type="button"
                    onClick={() => void pay()}
                    disabled={
                      busy ||
                      !plan.available ||
                      (needsEmail && !email.trim()) ||
                      (needsTaxId && !taxId.trim())
                    }
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#32BCAD] px-4 py-3 text-sm font-semibold text-white shadow-sm shadow-[#32BCAD]/30 transition hover:bg-[#2ba99b] disabled:opacity-60"
                  >
                    <PixIcon className="h-4 w-4 shrink-0" />
                    {busy
                      ? t("common.generating")
                      : t("giftPlanDialog.giftItForValue", { value: pricing?.priceLabel ?? plan.priceLabel ?? "" })}
                  </button>
                )}
                {!plan.available && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t("giftPlanDialog.thisPlanIsUnavailableAtThe")}
                  </p>
                )}
              </section>
            )}

            {error && (
              <p className="-mt-3 text-sm text-red-600 dark:text-red-400" role="alert">
                {error}
              </p>
            )}

            {/* Codes bought and not yet handed over. Only the ones still going
                spare: a redeemed present is a link that does nothing. */}
            {unclaimed.length > 0 && !charge && (
              <section className="flex flex-col gap-3 border-t border-zinc-200 pt-5 dark:border-zinc-800">
                <p className="flex items-center gap-2 text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                  <MdLink className="h-4 w-4 text-zinc-400" />
                  {t("giftPlanDialog.giftsThatHaveNotBeenRedeemed")}
                  <span className="rounded-full bg-zinc-200 px-1.5 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {unclaimed.length}
                  </span>
                </p>
                <div className="flex flex-col gap-3">
                  {unclaimed.map((gift) => (
                    <CodeRow
                      key={gift.id}
                      code={gift.code as string}
                      label={t("giftPlanDialog.plantitleDaysDays", { planTitle: gift.planTitle, days: gift.days })}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
