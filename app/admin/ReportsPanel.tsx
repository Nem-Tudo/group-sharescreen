"use client";

// Reports of people and messages (permission bans; API: contentReports.ts).
// Each one shows what was reported as it was then — the message may be gone —
// and is closed as handled ("Resolvida") or as nothing to do ("Descartada").
// Acting on it (a ban, a deleted message) happens with the usual tools; this
// is the queue.

import { useCallback, useEffect, useState } from "react";
import {
  fetchContentReports,
  updateContentReport,
  type ContentReport,
  type ContentReportStatus,
} from "@/lib/adminApi";
import { useT } from "@/lib/useI18n";

const STATUSES: ContentReportStatus[] = ["open", "resolved", "dismissed"];

function when(ms: number): string {
  return new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function ReportsPanel() {
  const t = useT();
  const [status, setStatus] = useState<ContentReportStatus>("open");
  const [reports, setReports] = useState<ContentReport[] | null>(null);
  const [openCount, setOpenCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(async (which: ContentReportStatus) => {
    setError(null);
    try {
      const data = await fetchContentReports(which);
      setReports(data.reports);
      setOpenCount(data.openCount);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => load(status));
  }, [status, load]);

  async function close(report: ContentReport, next: ContentReportStatus) {
    setBusy(report.id);
    try {
      await updateContentReport(report.id, next, notes[report.id] ?? report.note);
      await load(status);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const person = (p: ContentReport["target"], id: string) => (p ? `${p.displayName} (@${p.username})` : id);

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">
          {t("admin.reports.title")}
          {openCount > 0 && (
            <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">{openCount}</span>
          )}
        </h2>
        <div className="flex gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900">
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              className={`rounded-md px-3 py-1 text-xs font-medium ${
                status === s ? "bg-white shadow-sm dark:bg-zinc-800" : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              {t(`admin.reports.status.${s}`)}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{t("admin.reports.hint")}</p>
      {error && <p className="mt-2 text-sm text-red-500">{error}</p>}

      {reports === null ? (
        <p className="mt-4 text-sm text-zinc-500">{t("common.loading")}</p>
      ) : reports.length === 0 ? (
        <p className="mt-4 text-sm text-zinc-500">{t("admin.reports.empty")}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-3">
          {reports.map((report) => (
            <li key={report.id} className="rounded-xl border border-zinc-200 p-3 text-sm dark:border-zinc-800">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="rounded bg-red-100 px-1.5 py-0.5 font-semibold text-red-800 dark:bg-red-950 dark:text-red-200">
                  {t(`contentReport.reason.${report.reason}`)}
                </span>
                <span>{t(`admin.reports.kind.${report.kind}`)}</span>
                <span>· {when(report.createdAt)}</span>
              </div>
              <p className="mt-1.5">
                <span className="text-zinc-500">{t("admin.reports.reported")}</span>{" "}
                <a href={`/user/${report.targetUserId}`} target="_blank" rel="noopener" className="font-semibold underline">
                  {person(report.target, report.targetUserId)}
                </a>
              </p>
              <p className="text-zinc-500">
                {t("admin.reports.by")} {person(report.reporter, report.reporterId)}
              </p>
              {report.snapshot && (
                <blockquote className="mt-2 whitespace-pre-wrap break-words rounded-lg border-l-4 border-zinc-300 bg-zinc-50 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900">
                  {report.snapshot.text || report.snapshot.url || (report.snapshot.images.length ? t("common.image") : "—")}
                  {report.snapshot.images.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-2">
                      {report.snapshot.images.map((src) => (
                        <a key={src} href={src} target="_blank" rel="noopener" className="text-xs underline">
                          {t("common.image")}
                        </a>
                      ))}
                    </span>
                  )}
                </blockquote>
              )}
              {report.groupId && (
                <p className="mt-1 text-xs text-zinc-500">
                  <a href={`/groups/${report.groupId}/${report.channelId}`} target="_blank" rel="noopener" className="underline">
                    {t("admin.reports.openChannel")}
                  </a>{" "}
                  · {report.messageId}
                </p>
              )}
              {report.details && <p className="mt-2 text-zinc-700 dark:text-zinc-300">“{report.details}”</p>}
              {report.status !== "open" && (
                <p className="mt-2 text-xs text-zinc-500">
                  {t(`admin.reports.status.${report.status}`)} · {report.handler ? `@${report.handler.username}` : ""}{" "}
                  {report.handledAt ? when(report.handledAt) : ""} {report.note ? `· ${report.note}` : ""}
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  value={notes[report.id] ?? report.note}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [report.id]: e.target.value }))}
                  placeholder={t("admin.reports.notePlaceholder")}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                />
                {report.status === "open" ? (
                  <>
                    <button
                      type="button"
                      disabled={busy === report.id}
                      onClick={() => void close(report, "resolved")}
                      className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {t("admin.reports.resolve")}
                    </button>
                    <button
                      type="button"
                      disabled={busy === report.id}
                      onClick={() => void close(report, "dismissed")}
                      className="rounded-lg border border-zinc-300 px-3 py-1 text-xs font-semibold disabled:opacity-50 dark:border-zinc-700"
                    >
                      {t("admin.reports.dismiss")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy === report.id}
                    onClick={() => void close(report, "open")}
                    className="rounded-lg border border-zinc-300 px-3 py-1 text-xs font-semibold disabled:opacity-50 dark:border-zinc-700"
                  >
                    {t("admin.reports.reopen")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
