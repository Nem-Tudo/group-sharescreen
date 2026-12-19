"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { MdExpandMore, MdOutlineSettings } from "react-icons/md";
import { signalingClient } from "@/lib/signalingClient";
import { useSignalingSelector, shallow } from "@/lib/useSignalingSelector";
import { useHydrated } from "@/lib/useHydrated";
import { selectAccountMenu } from "@/lib/signalingSelectors";
import { DEFAULT_AVATAR_PATH } from "@/components/UserAvatar";
import { useAuth } from "@/lib/AuthContext";
import { trackEvent } from "@/lib/analytics";
import { Popover } from "@/components/Tooltip";
import { CreateAccountForm } from "@/components/CreateAccountForm";
import { LoginForm } from "@/components/LoginForm";
import { CompleteOAuthSignupForm } from "@/components/CompleteOAuthSignupForm";
import Link from "next/link";
import { AccountConnections } from "@/components/AccountConnections";
import { EmailVerification } from "@/components/EmailVerification";
import { DEVELOPERS_URL } from "@/lib/botsApi";
import { ThemeSegmented } from "@/components/ThemeToggle";
import { LanguagePicker } from "@/components/LanguageToggle";
import { openDirectMessages } from "@/lib/dmWindow";
import type { OAuthResult } from "@/lib/oauthApi";
import { useT } from "@/lib/useI18n";
import { avatarShapeClass } from "@/lib/avatarShape";
import { NewBadge } from "@/components/NewBadge";
import { openSettings, SETTINGS_HUB_BADGE, SETTINGS_HUB_FEATURE } from "@/lib/settingsHub";
import dynamic from "next/dynamic";
import Tippy from "@tippyjs/react";
import {
  AVATAR_BUILDER_FEATURE,
  TILE_EXPERIMENT_EVENTS,
  useTileExperimentTip,
} from "@/lib/clipsMode";
import { accountTierOf, tierAtLeast } from "@/lib/entitlements";
import { trackFeatureEvent, useFeature } from "@/lib/features";
import { LG_BREAKPOINT_QUERY, useMediaQuery } from "@/lib/useMediaQuery";

// Loaded on demand: this header is on every page, and the drawings are only
// needed by somebody who took up the tip's offer.
const AvatarBuilderQuickDialog = dynamic(
  () => import("@/components/AvatarBuilderDialog").then((m) => m.AvatarBuilderQuickDialog),
  { ssr: false }
);

// Who you are, and everything you can do about it, in the header.
//
// All of this used to sit above the room form on the home page, which meant
// the card was two things at once: the identity you are using and the room
// you are going to. Identity belongs to the whole site rather than to that
// one form, so it moved up here and the card went back to being the form.
//
// Renders nothing until there *is* a name. Before that the home page's own
// card is doing the asking — it is the page's main job on a first visit, and
// a second way in from the corner of the header would only split it.
//
// The forms live inside the panel rather than driving the page below, so this
// component owns the whole flow and no state has to be threaded through the
// header to the page.

type PanelMode = "menu" | "rename" | "create" | "login";

const itemClass =
  "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800";
const inputClass =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50";
const primaryButtonClass =
  "rounded-lg bg-zinc-950 px-3 py-2 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200";
const secondaryButtonClass =
  "rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900";

export function AccountMenu() {
  const t = useT();
  const state = useSignalingSelector(selectAccountMenu, shallow);
  const { account: authAccount, logout } = useAuth();
  const settingsHub = useFeature(SETTINGS_HUB_FEATURE).enabled;

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<PanelMode>("menu");
  const [nameInput, setNameInput] = useState("");
  // A social login that turned out to be a signup: the username step takes
  // over the whole panel, same as it took over the identity area before.
  const [oauthTicket, setOAuthTicket] = useState<
    Extract<OAuthResult, { kind: "ticket" }> | null
  >(null);

  // The blue "novo" tip for the free avatars, for accounts without a plan:
  // anybody on Pro already has the curated gallery. Only where this card is on
  // screen, since below lg the tab bar replaces it on most pages.
  const wide = useMediaQuery(LG_BREAKPOINT_QUERY);
  const avatarTipEligible =
    wide && Boolean(authAccount) && !tierAtLeast(accountTierOf(authAccount?.flags), "premium");
  const avatarBuilder = useFeature(AVATAR_BUILDER_FEATURE, { track: avatarTipEligible });
  const avatarTip = useTileExperimentTip("avatarBuilder", avatarTipEligible && avatarBuilder.enabled);
  const [avatarBuilderOpen, setAvatarBuilderOpen] = useState(false);

  // Kept in the browser, so unknown to the server: the render that hydrates
  // draws nothing, as the server did, and the menu comes a tick later. Drawn
  // at once it did not match, and React redrew the whole page on every full
  // load (see useHydrated).
  const hydrated = useHydrated();
  const name = hydrated ? state.name : null;
  const isAccount = Boolean(authAccount || state.account);
  const previousNameRef = useRef(name);

  // Closes the rename form once the name actually changes (success, or a
  // plain reconnect landing on the same name), without guessing at timing.
  useEffect(() => {
    if (mode === "rename" && name !== previousNameRef.current) {
      setMode("menu");
      setNameInput("");
    }
    previousNameRef.current = name;
  }, [name, mode]);

  function close() {
    setOpen(false);
    // Deferred so the panel is already gone when it snaps back to the menu —
    // otherwise the form visibly reverts during the closing animation.
    setTimeout(() => {
      setMode("menu");
      setOAuthTicket(null);
      setNameInput("");
    }, 150);
  }

  function handleRenameSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed || trimmed === name) return;
    trackEvent("name_change");
    signalingClient.register(trimmed);
  }

  if (!name) return null;

  const initial = name.trim().slice(0, 1).toUpperCase();

  // In the settings-hub experiment, the way to everything this panel used to
  // hold itself: the connections, the theme and the language.
  const settingsRow = settingsHub && (
    <button
      type="button"
      onClick={() => {
        close();
        openSettings("menu");
      }}
      className={itemClass}
    >
      <MdOutlineSettings className="h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" />
      <span className="flex-1">{t("settingsHub.title")}</span>
      <NewBadge id={SETTINGS_HUB_BADGE} />
    </button>
  );

  const panel = (
    <div className="w-72 rounded-xl border border-black/10 bg-white p-2 shadow-xl dark:border-white/10 dark:bg-zinc-950">
      {oauthTicket ? (
        <div className="p-2">
          <CompleteOAuthSignupForm
            ticket={oauthTicket.ticket}
            provider={oauthTicket.provider}
            suggestedUsername={oauthTicket.suggestedUsername}
            suggestedDisplayName={oauthTicket.suggestedDisplayName}
            onSuccess={close}
            onCancel={() => setOAuthTicket(null)}
          />
        </div>
      ) : mode === "create" ? (
        <div className="p-2">
          <CreateAccountForm
            initialDisplayName={name}
            onSuccess={close}
            onCancel={() => setMode("menu")}
            onSwitchToLogin={() => setMode("login")}
          />
        </div>
      ) : mode === "login" ? (
        <div className="p-2">
          {/* LoginForm brings its own OAuth buttons — see its render. */}
          <LoginForm
            onSuccess={close}
            onCancel={() => setMode("menu")}
            onSwitchToCreate={() => setMode("create")}
            onTicket={setOAuthTicket}
          />
        </div>
      ) : mode === "rename" ? (
        <form onSubmit={handleRenameSubmit} className="flex flex-col gap-2 p-2">
          <label
            htmlFor="account-menu-name"
            className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
          >
            {t("common.newName")}
          </label>
          <input
            id="account-menu-name"
            autoFocus
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            maxLength={24}
            placeholder={name}
            className={inputClass}
          />
          {state.nameError && <p className="text-xs text-red-500">{state.nameError}</p>}
          <div className="mt-1 flex gap-2">
            <button
              type="submit"
              disabled={!nameInput.trim() || nameInput.trim() === name}
              className={`flex-1 ${primaryButtonClass}`}
            >
              {t("common.save")}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("menu");
                setNameInput("");
              }}
              className={secondaryButtonClass}
            >
              {t("common.cancel")}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="px-3 pt-2 pb-3">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {isAccount ? t("accountMenu.signedInAs") : t("accountMenu.usingTheName")}
            </p>
            <p className="truncate font-semibold text-zinc-950 dark:text-zinc-50">{name}</p>
          </div>
          <div className="border-t border-black/5 pt-1 dark:border-white/5">
            {isAccount ? (
              <>
                {/* Above the connections, which are a setting about this
                    account; this is a place to go. A row here rather than in
                    the site header's nav: the header is where the *site's*
                    pages live, and a friends list is only ever about the
                    person already signed in. */}
                {authAccount?.id && (
                  // Points at /me and not at /user/:username: the public
                  // profile is one click further on from there, while
                  // everything somebody opens this menu to *change* — the
                  // email, the connections, the authorized apps — only exists
                  // on /me. Naming it "Gerenciar conta" says which of the two
                  // this is before it is clicked.
                  settingsHub ? (
                    <Link href={`/user/${authAccount.username}`} onClick={close} className={itemClass}>
                      {t("accountMenu.myProfile")}
                    </Link>
                  ) : (
                    <Link href="/me" onClick={close} className={itemClass}>
                      {t("accountMenu.manageAccount")}
                    </Link>
                  )
                )}
                <button
                  type="button"
                  onClick={() => {
                    close();
                    openDirectMessages();
                  }}
                  className={itemClass}
                >
                  {t("common.messages")}
                </button>
                <Link href="/friends" onClick={close} className={itemClass}>
                  {t("common.friends")}
                </Link>
                {/* A bot cannot own bots (the API refuses it too), so the row
                    is only for a person's account. Bots are made and managed
                    in the developer dashboard, a separate site signed into
                    with this same account. */}
                {authAccount?.id && !authAccount.bot && (
                  <a href={DEVELOPERS_URL} target="_blank" rel="noopener" onClick={close} className={itemClass}>
                    {t("accountMenu.developerPortal")}
                  </a>
                )}
                {(authAccount?.flags?.includes("ADMIN") || state.account?.flags?.includes("ADMIN")) && (
                  <Link href="/admin" onClick={close} className={`${itemClass} font-semibold text-purple-600 dark:text-purple-400`}>
                    {t("accountMenu.adminPanel")}
                  </Link>
                )}
                {/* Brings its own collapsible section, so it sits in the
                    panel as one row until someone opens it — and it carries
                    the row's own padding, so no wrapper here. */}
                {/* Hides itself entirely when there is nothing to confirm —
                    see the note at the top of EmailVerification. Here that
                    includes an address already confirmed: this panel is a
                    list of places to go, not a place to read a setting back. */}
                <EmailVerification hideWhenVerified />
                {settingsHub ? settingsRow : <AccountConnections />}
                <button type="button" onClick={() => { logout(); close(); }} className={itemClass}>
                  {t("accountMenu.signOut")}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setNameInput(name);
                    setMode("rename");
                  }}
                  className={itemClass}
                >
                  {t("accountMenu.changeName")}
                </button>
                <button type="button" onClick={() => setMode("create")} className={itemClass}>
                  {t("common.createAnAccount")}
                </button>
                <button type="button" onClick={() => setMode("login")} className={itemClass}>
                  {t("common.iAlreadyHaveAnAccount")}
                </button>
                {settingsRow}
              </>
            )}
          </div>
          {/* The theme, for accounts and guests alike: it is a setting about
              this browser, not about who is signed in. Moved here out of the
              site header, where a permanent button spent a slot in the bar on
              a choice people make once. */}
          {!settingsHub && (
          <div className="mt-1 border-t border-black/5 px-3 pt-2 pb-1 dark:border-white/5">
            <p className="mb-1.5 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
              {t("common.theme")}
            </p>
            <ThemeSegmented />
            {/* Below the theme, and for the same reason it is here at all:
                both are settings about this browser rather than about who is
                signed in, so a guest gets them too. */}
            <p className="mt-3 mb-1.5 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
              {t("languageToggle.language")}
            </p>
            <LanguagePicker />
          </div>
          )}
        </>
      )}
    </div>
  );

  return (
    <>
    <Tippy
      visible={avatarTip.show}
      placement="bottom-end"
      interactive
      theme="golive-panel"
      appendTo={() => document.body}
      content={
        <span
          role="status"
          className="relative block w-60 rounded-lg bg-blue-600 px-3 py-2 text-left text-xs font-medium text-white shadow-lg"
        >
          <span className="tip-arrow absolute -top-1 right-6 h-2 w-2 rotate-45 bg-blue-600" />
          <span className="flex items-start gap-2">
            <span className="flex-1">{t("avatarBuilder.tip")}</span>
            <button
              type="button"
              onClick={avatarTip.dismiss}
              aria-label={t("watch.watchRoom.clipsModeTipDismiss")}
              className="-m-1 rounded p-1 leading-none text-white/80 hover:text-white"
            >
              ✕
            </button>
          </span>
          <button
            type="button"
            onClick={() => {
              avatarTip.clicked();
              const events = TILE_EXPERIMENT_EVENTS.avatarBuilder;
              trackFeatureEvent(events.tipOpen, { feature: AVATAR_BUILDER_FEATURE });
              trackFeatureEvent(events.open, { feature: AVATAR_BUILDER_FEATURE });
              setAvatarBuilderOpen(true);
            }}
            className="mt-2 cursor-pointer rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-blue-700 transition hover:bg-blue-50"
          >
            {t("avatarBuilder.tipAction")}
          </button>
        </span>
      }
    >
    {/* A wrapper for the tip to hold on to: Popover already owns the button's
        ref, and it stays mounted so the menu survives the tip going away. */}
    <span className="flex shrink-0">
    <Popover content={panel} open={open} onClose={close} placement="bottom-end">
      <button
        type="button"
        onClick={() => {
          if (avatarTip.show) avatarTip.clicked();
          if (open) close();
          else setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="ml-1 flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 py-1 pr-1.5 pl-1 text-sm font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:bg-zinc-900"
      >
        {/* An account with no picture falls back to the first default (see
            UserAvatar); a guest deliberately does not. The coloured initial is
            what tells the two apart here, and there is no "(guest)" label
            beside it to carry that on its own. */}
        {authAccount ? (
          <img
            src={authAccount.avatarUrl ?? DEFAULT_AVATAR_PATH}
            alt={name}
            className={`h-6 w-6 shrink-0 ${avatarShapeClass(authAccount.avatarUrl)} object-cover`}
          />
        ) : (
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold text-white ${
              // An account and a guest name are genuinely different things —
              // one survives this browser, the other does not — so the avatar
              // says which without spending a word on it.
              isAccount
                ? "bg-gradient-to-br from-emerald-500 to-teal-600"
                : "bg-gradient-to-br from-zinc-400 to-zinc-500"
            }`}
          >
            {initial}
          </span>
        )}
        <span data-header-label className="hidden max-w-[12ch] truncate sm:inline">{name}</span>
        <MdExpandMore className="h-4 w-4 shrink-0 text-zinc-400" />
      </button>
    </Popover>
    </span>
    </Tippy>
    {avatarBuilderOpen && <AvatarBuilderQuickDialog onClose={() => setAvatarBuilderOpen(false)} />}
    </>
  );
}
