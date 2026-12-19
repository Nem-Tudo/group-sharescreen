"use client";

import {
  MdClose,
  MdKeyboard,
  MdLogin,
  MdRestartAlt,
  MdInfoOutline,
  MdOutlineDesktopWindows,
} from "react-icons/md";
import { Tooltip } from "@/components/Tooltip";
import { ShortcutRecorder } from "@/components/ShortcutRecorder";
import {
  SHORTCUT_DEFINITIONS,
  useShortcuts,
  type ShortcutDefinition,
} from "@/lib/keyboardShortcuts";
import { isDesktopApp } from "@/lib/desktop";
import { useT } from "@/lib/useI18n";
import { useTileExperiment } from "@/lib/clipsMode";
import { NewBadge } from "@/components/NewBadge";
import { PUSH_TO_TALK_BADGE, trackPushToTalkKeySet } from "@/lib/pushToTalk";
import { SCREEN_PEN_FEATURE, trackScreenPenKeySet, useScreenPenAvailable } from "@/lib/screenPen";

export function KeyboardShortcutsModal({
  open,
  onClose,
  hasAccount,
  onRequestAccount,
}: {
  open: boolean;
  onClose: () => void;
  hasAccount: boolean;
  onRequestAccount: () => void;
}) {
  const t = useT();

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-xl flex-col rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
              <MdKeyboard className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
                {t("keyboardShortcutsModal.keyboardShortcuts")}
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {t("keyboardShortcutsModal.setUpShortcutKeysToControl")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
          >
            <MdClose className="h-5 w-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5">
          <KeyboardShortcutsContent onClose={onClose} hasAccount={hasAccount} onRequestAccount={onRequestAccount} />
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-zinc-100 px-5 py-3.5 dark:border-zinc-800">
          <ClearShortcutsButton onClose={onClose} hasAccount={hasAccount} onRequestAccount={onRequestAccount} />

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            {t("common.done")}
          </button>
        </div>
      </div>
    </div>
  );
}

type ShortcutsContentProps = {
  onClose: () => void;
  hasAccount: boolean;
  onRequestAccount: () => void;
};

/** "Limpar todos os atalhos": the modal's footer, and the settings dialog's. */
export function ClearShortcutsButton({ onClose, hasAccount, onRequestAccount }: ShortcutsContentProps) {
  const t = useT();
  const { resetShortcuts } = useShortcuts();
  return (
    <Tooltip content={!hasAccount ? t("keyboardShortcutsModal.useAnAccountToClearThe") : undefined}>
      <button
        type="button"
        onClick={() => {
          if (!hasAccount) {
            onClose();
            onRequestAccount();
          } else {
            resetShortcuts();
          }
        }}
        className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
      >
        <MdRestartAlt className="h-4 w-4" />
        {t("keyboardShortcutsModal.clearAllShortcuts")}
      </button>
    </Tooltip>
  );
}

/** The lists of shortcuts. Only mounted while they are on screen. */
export function KeyboardShortcutsContent({ onClose, hasAccount, onRequestAccount }: ShortcutsContentProps) {
  const t = useT();
  const { shortcuts, updateShortcut } = useShortcuts();
  const clipsAvailable = useTileExperiment("clips").available;
  const recordingAvailable = useTileExperiment("recording").available;
  // The key for "Apertar para falar" is recorded here, beside the other audio
  // ones — the room's switch turns the feature on, this is what gives it a
  // key to listen for (see lib/pushToTalk).
  const pushToTalkAvailable = useTileExperiment("pushToTalk").available;
  // "Desenhar na tela" — only in the app, where the shell can draw on the
  // screen. This is where the feature shows up, so it counts the exposure.
  const screenPenAvailable = useScreenPenAvailable(true);

  const isDesktop = isDesktopApp();

  const audioShortcuts = SHORTCUT_DEFINITIONS.filter(
    (d) => d.category === "audio" && (d.experiment !== "pushToTalk" || pushToTalkAvailable)
  );
  const videoShortcuts = SHORTCUT_DEFINITIONS.filter((d) => d.category === "video");
  const musicShortcuts = SHORTCUT_DEFINITIONS.filter((d) => d.category === "music");
  // Only the ones whose experiment this person has (see lib/clipsMode).
  const clipShortcuts = SHORTCUT_DEFINITIONS.filter(
    (d) =>
      d.category === "clips" &&
      ((d.experiment === "clips" && clipsAvailable) || (d.experiment === "recording" && recordingAvailable))
  );

  const screenPenShortcuts = screenPenAvailable
    ? SHORTCUT_DEFINITIONS.filter((d) => d.category === "screenPen")
    : [];

  function renderGroup(title: string, list: ShortcutDefinition[], isAppOnlyCategory = false) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            {title}
          </h4>
          {/* Only outside the app. In it, this is a badge saying "apenas
              no app" on a screen that is the app, linking to a download page
              for software already running — every part of that is noise. The
              per-row "Apenas no app" placeholder below already behaves this
              way (see isAppOnlyDisabled); this was the one that did not. */}
          {isAppOnlyCategory && !isDesktop && (
            <a
              href="https://golive.nemtudo.me/app"
              target="_blank"
              rel="noopener noreferrer"
              title={t("common.downloadTheGoliveApp")}
              style={{ width: "fit-content", textWrap: "nowrap" }}
              className="flex w-fit shrink-0 items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-indigo-700 transition hover:bg-indigo-100 hover:text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-400 dark:hover:bg-indigo-900/60 dark:hover:text-indigo-300"
            >
              <MdOutlineDesktopWindows className="h-3 w-3" />
              {t("keyboardShortcutsModal.appOnly")}
            </a>
          )}
        </div>
        <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 bg-zinc-50/50 dark:divide-zinc-800/80 dark:border-zinc-800 dark:bg-zinc-900/40">
          {list.map((def) => {
            const isAppOnlyDisabled = Boolean(def.appOnly && !isDesktop);
            const isDisabled = !hasAccount || isAppOnlyDisabled;
            const placeholder = isAppOnlyDisabled
              ? t("keyboardShortcutsModal.appOnly")
              : !hasAccount
                ? t("keyboardShortcutsModal.accountRequired")
                : t("common.clickToRecord");
            const onDisabledClick = isAppOnlyDisabled
              ? () => window.open("https://golive.nemtudo.me/app", "_blank")
              : !hasAccount
                ? () => {
                    onClose();
                    onRequestAccount();
                  }
                : undefined;

            return (
              <div
                key={def.id}
                className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {def.label}
                    </p>
                    {def.category === "clips" && <NewBadge id={`shortcut-${def.id}`} />}
                    {def.id === "pushToTalk" && <NewBadge id={PUSH_TO_TALK_BADGE} />}
                    {def.id === "screenPenDraw" && <NewBadge id={SCREEN_PEN_FEATURE} />}
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {def.description}
                  </p>
                </div>
                <div className="shrink-0">
                  <ShortcutRecorder
                    value={shortcuts[def.id] || ""}
                    onChange={(combo) => {
                      updateShortcut(def.id, combo);
                      // Only when one is actually set: clearing it is the
                      // opposite of taking up the feature.
                      if (def.id === "pushToTalk" && combo) trackPushToTalkKeySet();
                      if (def.category === "screenPen" && combo) trackScreenPenKeySet();
                    }}
                    disabled={isDisabled}
                    onDisabledClick={onDisabledClick}
                    placeholder={placeholder}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <>
          {!hasAccount && (
            <div className="mb-5 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/30">
              <div>
                <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                  {t("keyboardShortcutsModal.accountRequired")}
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {t("keyboardShortcutsModal.useAnAccountToSetUp")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestAccount();
                }}
                className="flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <MdLogin className="h-4 w-4" />
                {t("common.createAnAccountOrSignIn")}
              </button>
            </div>
          )}

          <div className="flex flex-col gap-5">
            {/* The browser/app split is what somebody outside needs to know
                and what somebody inside has already resolved. */}
            {renderGroup(
              isDesktop ? t("keyboardShortcutsModal.audio") : t("keyboardShortcutsModal.audioBrowserAndApp"),
              audioShortcuts,
              false
            )}
            {renderGroup(t("keyboardShortcutsModal.broadcastCamera"), videoShortcuts, true)}
            {renderGroup(t("common.music"), musicShortcuts, true)}
            {clipShortcuts.length > 0 && renderGroup(t("keyboardShortcutsModal.clipsAndRecording"), clipShortcuts)}
            {screenPenShortcuts.length > 0 && renderGroup(t("keyboardShortcutsModal.screenPen"), screenPenShortcuts)}
          </div>

          <div className="mt-5 rounded-xl border border-zinc-200/80 bg-zinc-50 p-3.5 text-xs leading-relaxed text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
            <div className="flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
              <MdInfoOutline className="h-4 w-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
              <span>{t("keyboardShortcutsModal.aboutTheShortcuts")}</span>
            </div>
            <ul className="mt-1.5 list-disc pl-5 space-y-1">
              {/* Which shortcuts exist where, for somebody who might not have
                  the app. Inside it the answer is "all of them", so both lines
                  are answering a question that no longer arises. */}
              {!isDesktop && (
                <>
                  <li>
                    {t("keyboardShortcutsModal.theAudioShortcutsMicrophoneAndHeadphones")}
                  </li>
                  <li>
                    {t("keyboardShortcutsModal.theBroadcastCameraAndMusicShortcuts")}{" "}
                    <a
                      href="https://golive.nemtudo.me/app"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-indigo-600 underline hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                    >
                      {t("keyboardShortcutsModal.goliveDesktopApp")}
                    </a>.
                  </li>
                </>
              )}
              {/* This one stays either way — it is the only line that is about
                  what the shortcuts *do* rather than about where to get them —
                  but inside the app it does not need to name it. */}
              <li>
                {isDesktop
                  ? t("keyboardShortcutsModal.theShortcutsWorkGloballyEvenWith")
                  : t("keyboardShortcutsModal.inTheGoliveAppTheShortcuts")}
              </li>
              <li>
                {t("keyboardShortcutsModal.theSystemSNativeShortcutsSuch")} <kbd className="font-mono font-semibold">{t("keyboardShortcutsModal.ctrlC")}</kbd> {t("common.or")} <kbd className="font-mono font-semibold">{t("keyboardShortcutsModal.ctrlV")}</kbd>) {t("keyboardShortcutsModal.keepWorkingNormally")}
              </li>
              <li>
                {t("keyboardShortcutsModal.rightClickTheControlButtonsTo")}
              </li>
            </ul>
          </div>
    </>
  );
}
