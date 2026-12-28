"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { MdOpenInNew } from "react-icons/md";
import {
  fetchAdsEnabled,
  fetchAntiSpamEnabled,
  fetchCloudflareTurn,
  fetchOps,
  fetchSocketIdle,
  launchDesktopUpdate,
  runOpsWorkflow,
  setAdsEnabled,
  setAntiSpamEnabled,
  setCloudflareTurnEnabled,
  setSocketIdleEnabled,
  type OpsRun,
  type OpsState,
  type OpsWorkflowKey,
  type OpsWorkflowState,
} from "@/lib/adminApi";
import type { AdminPermission } from "@/lib/adminPermissions";
import { formatLocale, translate } from "@/lib/i18n";
import { useT } from "@/lib/useI18n";
import type { AdminCan } from "./DashboardPanel";

// Everything that is one press away: the GitHub workflows that publish the
// site, the API and the apps, and the live on/off switches. They used to be
// spread over the tabs of the subjects they belong to, and are reached for in
// a hurry.
//
// A switch acts on the first press, because it is undone by the second. What
// publishes something asks first, because it is not.
//
// Each piece is drawn only for who holds its permission; the API enforces it.

interface Switch {
  id: string;
  permission: AdminPermission;
  title: string;
  hint: string;
  load: () => Promise<{ enabled: boolean; warning?: string }>;
  save: (enabled: boolean) => Promise<boolean>;
}

const SWITCHES: Switch[] = [
  {
    id: "ads",
    permission: "ads",
    title: "admin.monetagPanel.title",
    hint: "admin.monetagPanel.description",
    load: async () => ({ enabled: await fetchAdsEnabled() }),
    save: setAdsEnabled,
  },
  {
    id: "cloudflare-turn",
    permission: "turn",
    title: "admin.cloudflareTurnPanel.title",
    hint: "admin.cloudflareTurnPanel.description",
    load: async () => {
      const { enabled, configured } = await fetchCloudflareTurn();
      return { enabled, warning: configured ? undefined : "admin.cloudflareTurnPanel.notConfigured" };
    },
    save: async (enabled) => (await setCloudflareTurnEnabled(enabled)).enabled,
  },
  {
    id: "antispam",
    permission: "antispam",
    title: "admin.antiSpamPanel.automaticAntispam",
    hint: "admin.antiSpamPanel.automaticallyBansFor60MinutesAny",
    load: async () => ({ enabled: await fetchAntiSpamEnabled() }),
    save: setAntiSpamEnabled,
  },
  {
    id: "socket-idle", // HOTFIX socket-limit
    permission: "eval",
    title: "admin.socketIdlePanel.title",
    hint: "admin.socketIdlePanel.description",
    load: fetchSocketIdle,
    save: async (enabled) => (await setSocketIdleEnabled(enabled)).enabled,
  },
];

/** Holding any of these is enough to have something in the panel. */
export const CONTROL_PERMISSIONS: AdminPermission[] = [
  "ops",
  "desktop_update",
  ...SWITCHES.map((entry) => entry.permission),
];

const CARD = "rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950";
const FIELD =
  "rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-xs text-zinc-900 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50";
const RUN_BUTTON =
  "shrink-0 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

export function ControlPanel({ can }: { can: AdminCan }) {
  const switches = SWITCHES.filter((entry) => can(entry.permission));
  const showsRight = switches.length > 0 || can("desktop_update");
  const showsOps = can("ops");
  if (!showsRight && !showsOps) return null;
  return (
    <div className={`grid items-start gap-6 ${showsRight && showsOps ? "lg:grid-cols-[3fr_2fr]" : ""}`}>
      {showsOps && <WorkflowsCard />}
      {showsRight && (
        <div className="flex flex-col gap-6">
          {switches.length > 0 && <SwitchesCard switches={switches} />}
          {can("desktop_update") && <NotifyAppsCard />}
        </div>
      )}
    </div>
  );
}

function CardTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="p-4 pb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">{children}</h2>;
}

// --- Switches ----------------------------------------------------------------

function SwitchesCard({ switches }: { switches: Switch[] }) {
  const t = useT();
  return (
    <section className={CARD}>
      <CardTitle>{t("admin.controlPanel.switches")}</CardTitle>
      <ul className="divide-y divide-zinc-200 border-t border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {switches.map((entry) => (
          <SwitchRow key={entry.id} entry={entry} />
        ))}
      </ul>
    </section>
  );
}

function SwitchRow({ entry }: { entry: Switch }) {
  const t = useT();
  const titleId = useId();
  // Null until the server says: a switch drawn in a guessed position would be
  // read as what the site is doing.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [warning, setWarning] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    entry
      .load()
      .then((value) => {
        if (cancelled) return;
        setEnabled(value.enabled);
        setWarning(value.warning);
      })
      .catch(() => {
        if (!cancelled) setError(translate("admin.controlPanel.couldNotRead"));
      });
    return () => {
      cancelled = true;
    };
  }, [entry]);

  async function toggle() {
    if (enabled === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      setEnabled(await entry.save(!enabled));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.couldNotUpdate"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="flex items-start justify-between gap-4 p-4">
      <div className="min-w-0">
        <p id={titleId} className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
          {t(entry.title)}
        </p>
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{t(entry.hint)}</p>
        {warning && <p className="mt-1 text-xs text-amber-600 dark:text-amber-500">{t(warning)}</p>}
        {error && (
          <p role="alert" className="mt-1 text-xs text-red-500">
            {error}
          </p>
        )}
      </div>
      <div className="flex w-16 shrink-0 flex-col items-center gap-1">
        <button
          type="button"
          role="switch"
          aria-checked={enabled === true}
          aria-labelledby={titleId}
          aria-busy={saving}
          onClick={() => void toggle()}
          disabled={enabled === null || saving}
          className={`relative h-6 w-11 rounded-full transition disabled:cursor-not-allowed disabled:opacity-50 ${
            enabled ? "bg-emerald-600" : "bg-zinc-300 dark:bg-zinc-700"
          }`}
        >
          <span
            aria-hidden
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              enabled ? "translate-x-5" : ""
            }`}
          />
        </button>
        <span aria-hidden className="text-[11px] text-zinc-500 dark:text-zinc-400">
          {enabled === null ? (error ? "—" : "…") : enabled ? t("common.on") : t("common.off")}
        </span>
      </div>
    </li>
  );
}

// --- Telling the desktop apps ------------------------------------------------

/**
 * For the minute right after a GitHub release goes from draft to published. It
 * does not push a version: it only makes every open app look now instead of at
 * its next six-hourly check. How many installed it is in the "Site" tab.
 */
function NotifyAppsCard() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [notified, setNotified] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function launch() {
    if (busy || !window.confirm(t("admin.controlPanel.notifyAppsConfirm"))) return;
    setBusy(true);
    setError(null);
    setNotified(null);
    try {
      setNotified(await launchDesktopUpdate());
    } catch (err) {
      setError(err instanceof Error ? err.message : t("admin.desktopUpdatePanel.couldNotNotify"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${CARD} p-4`}>
      <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
        {t("admin.desktopUpdatePanel.releaseAppUpdate")}
      </h2>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        {t("admin.desktopUpdatePanel.tellsEveryOpenAppOverWebsocket")}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void launch()} disabled={busy} className={RUN_BUTTON}>
          {busy ? t("admin.desktopUpdatePanel.notifying") : t("admin.desktopUpdatePanel.releaseUpdate")}
        </button>
        {/* Connections, not desktop apps: the server can't tell a browser tab
            from the app — both are the same site on the same socket. */}
        {notified !== null && (
          <span role="status" className="text-xs text-zinc-500 dark:text-zinc-400">
            {t("admin.controlPanel.notified", { count: notified })}
          </span>
        )}
        {error && (
          <span role="alert" className="text-xs text-red-500">
            {error}
          </span>
        )}
      </div>
    </section>
  );
}

// --- GitHub workflows --------------------------------------------------------

const IDLE_POLL_MS = 60_000;
const ACTIVE_POLL_MS = 15_000;
/** GitHub takes a few seconds to list a run that was just started. */
const STARTING_POLL_MS = 5_000;
const STARTING_FOR_MS = 60_000;

type Tone = "good" | "bad" | "busy" | "none";

const DOT: Record<Tone, string> = {
  good: "bg-emerald-500",
  bad: "bg-red-500",
  busy: "bg-amber-500 motion-safe:animate-pulse",
  none: "bg-zinc-400",
};

function runTone(run: OpsRun | null): Tone {
  if (!run) return "none";
  if (run.status !== "completed") return "busy";
  if (run.conclusion === "success") return "good";
  return run.conclusion === "failure" || run.conclusion === "timed_out" || run.conclusion === "startup_failure"
    ? "bad"
    : "none";
}

function runLabel(run: OpsRun): string {
  if (run.status === "in_progress") return translate("admin.controlPanel.run.running");
  if (run.status !== "completed") return translate("admin.controlPanel.run.queued");
  const tone = runTone(run);
  if (tone === "good") return translate("admin.controlPanel.run.success");
  if (tone === "bad") return translate("admin.controlPanel.run.failure");
  return translate("admin.controlPanel.run.stopped");
}

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(formatLocale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** A run asked for a moment ago, which GitHub may not be listing yet. */
interface Starting {
  /** The newest run when it was asked for: a different one means it began. */
  before: string | null;
  until: number;
}

function WorkflowsCard() {
  const t = useT();
  const [ops, setOps] = useState<OpsState | null>(null);
  const [failed, setFailed] = useState(false);
  const [starting, setStarting] = useState<Partial<Record<OpsWorkflowKey, Starting>>>({});
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await fetchOps();
      if (!mounted.current) return;
      setOps(next);
      setFailed(false);
      setStarting((current) => {
        const left = Object.entries(current).filter(([key, entry]) => {
          const run = next.workflows.find((workflow) => workflow.key === key)?.run ?? null;
          return Date.now() < entry.until && (run?.url ?? null) === entry.before;
        });
        return left.length === Object.keys(current).length ? current : Object.fromEntries(left);
      });
    } catch {
      if (mounted.current) setFailed(true);
    }
  }, []);

  const waiting = Object.keys(starting).length > 0;
  const active = ops?.workflows.some((workflow) => runTone(workflow.run) === "busy") ?? false;
  const every = waiting ? STARTING_POLL_MS : active ? ACTIVE_POLL_MS : IDLE_POLL_MS;

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- set after the answer, not during the effect
    void load();
  }, [load]);

  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void load();
    };
    const id = setInterval(tick, every);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load, every]);

  return (
    <section className={CARD}>
      <CardTitle>{t("admin.controlPanel.publish")}</CardTitle>
      {ops && !ops.configured && (
        <p className="mx-4 mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          {t("admin.controlPanel.noToken")}
        </p>
      )}
      {failed && (
        <p role="alert" className="mx-4 mb-3 text-xs text-red-500">
          {t("admin.controlPanel.couldNotRead")}
        </p>
      )}
      {!ops && !failed && (
        <p className="px-4 pb-4 text-xs text-zinc-500 dark:text-zinc-400">{t("common.loading")}</p>
      )}
      {ops && (
        <ul className="divide-y divide-zinc-200 border-t border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {ops.workflows.map((workflow) => (
            <WorkflowRow
              key={workflow.key}
              workflow={workflow}
              tags={workflow.key === "release-ios" ? ops.tags.ios : ops.tags.desktop}
              // Missing from an API older than this page.
              apiApps={ops.apiApps ?? []}
              configured={ops.configured}
              starting={Boolean(starting[workflow.key])}
              onStarted={() => {
                setStarting((current) => ({
                  ...current,
                  [workflow.key]: { before: workflow.run?.url ?? null, until: Date.now() + STARTING_FOR_MS },
                }));
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

const NEEDS_TAG: OpsWorkflowKey[] = ["release-desktop", "publish-store", "release-ios"];

function WorkflowRow({
  workflow,
  tags,
  apiApps,
  configured,
  starting,
  onStarted,
}: {
  workflow: OpsWorkflowState;
  tags: string[];
  /** The API's machines that are up, by name. */
  apiApps: string[];
  configured: boolean;
  starting: boolean;
  onStarted: () => void;
}) {
  const t = useT();
  const { key, run } = workflow;
  const [app, setApp] = useState<string>("todas");
  const [noWait, setNoWait] = useState(false);
  const [chosenTag, setChosenTag] = useState("");
  const [certify, setCertify] = useState(false);
  const [rollout, setRollout] = useState("100");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsTag = NEEDS_TAG.includes(key);
  const tag = chosenTag || tags[0] || "";
  const rolloutNumber = Number(rollout);
  const rolloutOk = Number.isInteger(rolloutNumber) && rolloutNumber >= 1 && rolloutNumber <= 100;
  const busy = sending || starting || runTone(run) === "busy";
  const ready = configured && !busy && (!needsTag || tag !== "") && (key !== "publish-store" || rolloutOk);
  const name = t(`admin.controlPanel.${key}.name`);

  function confirmText(): string {
    if (key === "deploy-api") {
      const question =
        app === "todas"
          ? t("admin.controlPanel.deploy-api.confirmAll")
          : t("admin.controlPanel.deploy-api.confirmOne", { app });
      return noWait ? `${question}\n\n${t("admin.controlPanel.deploy-api.confirmNoWait")}` : question;
    }
    if (key === "publish-store") {
      return certify
        ? t("admin.controlPanel.publish-store.confirmCertify", { tag, rollout })
        : t("admin.controlPanel.publish-store.confirmDraft", { tag });
    }
    return t(`admin.controlPanel.${key}.confirm`, { tag });
  }

  function options(): Record<string, unknown> {
    if (key === "deploy-api") return { app, noWait };
    if (key === "publish-store") return { tag, commit: certify, rollout: rolloutNumber };
    return needsTag ? { tag } : {};
  }

  async function start() {
    if (!ready || !window.confirm(confirmText())) return;
    setSending(true);
    setError(null);
    try {
      await runOpsWorkflow(key, options());
      onStarted();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.couldNotUpdate"));
    } finally {
      setSending(false);
    }
  }

  return (
    <li className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <a
            href={workflow.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-100"
          >
            {name}
            <MdOpenInNew aria-hidden className="h-3.5 w-3.5 text-zinc-400" />
          </a>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{t(`admin.controlPanel.${key}.hint`)}</p>
        </div>
        <button
          type="button"
          onClick={() => void start()}
          disabled={!ready}
          aria-label={t("admin.controlPanel.runNamed", { name })}
          className={RUN_BUTTON}
        >
          {t("admin.controlPanel.run")}
        </button>
      </div>

      {(key === "deploy-api" || needsTag) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-zinc-600 dark:text-zinc-300">
          {key === "deploy-api" && (
            <>
              <select
                value={app}
                onChange={(event) => setApp(event.target.value)}
                disabled={busy}
                aria-label={t("admin.controlPanel.whichApp")}
                className={FIELD}
              >
                <option value="todas">{t("admin.controlPanel.allApps")}</option>
                {/* The one chosen stays while it restarts, when it is not on the list. */}
                {(app === "todas" || apiApps.includes(app) ? apiApps : [...apiApps, app]).map((entry) => (
                  <option key={entry} value={entry}>
                    {t("admin.controlPanel.oneApp", { app: entry })}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={noWait}
                  onChange={(event) => setNoWait(event.target.checked)}
                  disabled={busy}
                />
                {t("admin.controlPanel.deploy-api.noWait")}
              </label>
            </>
          )}
          {needsTag && (
            <select
              value={tag}
              onChange={(event) => setChosenTag(event.target.value)}
              disabled={busy || tags.length === 0}
              aria-label={t("admin.controlPanel.whichVersion")}
              className={FIELD}
            >
              {tags.length === 0 && <option value="">—</option>}
              {tags.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
          )}
          {key === "publish-store" && (
            <>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={certify}
                  onChange={(event) => setCertify(event.target.checked)}
                  disabled={busy}
                />
                {t("admin.controlPanel.publish-store.certify")}
              </label>
              <label className="flex items-center gap-1.5">
                {t("admin.controlPanel.publish-store.rollout")}
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={rollout}
                  onChange={(event) => setRollout(event.target.value)}
                  disabled={busy}
                  aria-invalid={!rolloutOk}
                  className={`${FIELD} w-16 tabular-nums`}
                />
              </label>
            </>
          )}
        </div>
      )}

      <p aria-live="polite" className="mt-2 flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT[starting ? "busy" : runTone(run)]}`} />
        {starting ? (
          t("admin.controlPanel.run.starting")
        ) : run ? (
          <a href={run.url} target="_blank" rel="noreferrer" className="min-w-0 truncate hover:underline">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">{runLabel(run)}</span>
            {" · "}
            {when(run.createdAt)}
            {" · "}
            {run.title || run.commit}
          </a>
        ) : workflow.failed ? (
          t("admin.controlPanel.run.unknown")
        ) : configured ? (
          t("admin.controlPanel.run.never")
        ) : (
          "—"
        )}
      </p>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-500">
          {error}
        </p>
      )}
    </li>
  );
}
