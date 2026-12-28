"use client";

import { useCallback, useEffect, useState } from "react";
import { MdRefresh } from "react-icons/md";
import {
  fetchDesktopUpdateClicks,
  setDesktopVersionPolicy,
  type DesktopUpdateClicks,
} from "@/lib/adminApi";
import { fetchDesktopVersionPolicy, type DesktopVersionPolicy } from "@/lib/desktopUpdate";
import { useT } from "@/lib/useI18n";
import { formatLocale } from "@/lib/i18n";

// How the desktop rollout is going, and the versions the site still accepts.
//
// Every press of the app's own install button is counted (see
// components/UpdateAppButton and the API's desktopUpdateClickStore.ts).
// Launching an update, which is a button in ControlPanel, starts the count
// over: the number always belongs to the release being rolled out now.

/** How often the count re-reads itself while the panel is open. */
const REFRESH_MS = 15_000;

export function DesktopUpdatePanel() {
  const t = useT();
  const [clicks, setClicks] = useState<DesktopUpdateClicks | null>(null);
  // Required / recommended versions — see components/DesktopVersionGate.
  const [policy, setPolicy] = useState<DesktopVersionPolicy | null>(null);

  useEffect(() => {
    void fetchDesktopVersionPolicy().then(setPolicy);
  }, []);

  const readClicks = useCallback(
    () =>
      fetchDesktopUpdateClicks()
        .then(setClicks)
        .catch(() => {}),
    []
  );

  useEffect(() => {
    const timer = setInterval(() => void readClicks(), REFRESH_MS);
    void readClicks();
    return () => clearInterval(timer);
  }, [readClicks]);

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
        {t("admin.controlPanel.desktopVersions")}
      </h2>

      <div className="mt-4 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            {t("admin.desktopUpdatePanel.installsTitle")}
          </span>
          <button
            type="button"
            onClick={() => void readClicks()}
            aria-label={t("common.refresh")}
            className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
          >
            <MdRefresh className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
          {clicks ? clicks.clicks : "—"}
        </p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {clicks?.launchedAt
            ? t("admin.desktopUpdatePanel.installsSince", {
                date: new Date(clicks.launchedAt).toLocaleString(formatLocale(), {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                }),
              })
            : t("admin.desktopUpdatePanel.installsNoRollout")}
        </p>
        {/* Presses, not machines updated: the shell also installs on quit
            without anybody pressing anything, and those are invisible here. */}
        <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">
          {t("admin.desktopUpdatePanel.installsHint")}
        </p>
        {clicks && clicks.byVersion.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {clicks.byVersion.map((entry) => (
              <li
                key={entry.version}
                className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600 tabular-nums dark:bg-zinc-900 dark:text-zinc-300"
              >
                {entry.version}: {entry.clicks}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Keyed by the stored value so the box starts over from it after a
          load or a save, without an effect copying props into state. */}
      <VersionField
        key={`min:${policy?.minVersion ?? ""}`}
        field="minVersion"
        value={policy?.minVersion ?? null}
        onSaved={setPolicy}
        title={t("admin.desktopUpdatePanel.minVersionTitle")}
        hint={t("admin.desktopUpdatePanel.minVersionHint")}
        activeText={(version) => t("admin.desktopUpdatePanel.minVersionCurrent", { version })}
      />
      <VersionField
        key={`rec:${policy?.recommendedVersion ?? ""}`}
        field="recommendedVersion"
        value={policy?.recommendedVersion ?? null}
        onSaved={setPolicy}
        title={t("admin.desktopUpdatePanel.recommendedTitle")}
        hint={t("admin.desktopUpdatePanel.recommendedHint")}
        activeText={(version) => t("admin.desktopUpdatePanel.recommendedCurrent", { version })}
      />
    </div>
  );
}

/** One of the two version settings: a box, save, and remove. */
function VersionField({
  field,
  value,
  onSaved,
  title,
  hint,
  activeText,
}: {
  field: keyof DesktopVersionPolicy;
  value: string | null;
  onSaved: (policy: DesktopVersionPolicy) => void;
  title: string;
  hint: string;
  activeText: (version: string) => string;
}) {
  const t = useT();
  const [draft, setDraft] = useState(value ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: string) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      onSaved(await setDesktopVersionPolicy({ [field]: next }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("admin.desktopUpdatePanel.minVersionError"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">{title}</span>
      <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">{hint}</p>
      <form
        className="mt-2 flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save(draft);
        }}
      >
        <input
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="1.2.3"
          inputMode="decimal"
          className="w-28 rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm tabular-nums text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
        />
        <button
          type="submit"
          disabled={saving || draft.trim() === (value ?? "")}
          className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          {t("admin.desktopUpdatePanel.minVersionSave")}
        </button>
        {value && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void save("")}
            className="rounded-md px-3 py-1.5 text-xs text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
          >
            {t("admin.desktopUpdatePanel.minVersionClear")}
          </button>
        )}
      </form>
      <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
        {value ? activeText(value) : t("admin.desktopUpdatePanel.versionNone")}
      </p>
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
}
