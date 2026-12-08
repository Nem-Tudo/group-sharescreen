"use client";

import { useEffect, useRef, useState } from "react";
import { MdBlock, MdCheckCircle } from "react-icons/md";
import { DialogFrame, dangerButton, inputClass, primaryButton, secondaryButton, type PopupProps } from "@/components/groups/dialogKit";
import {
  CONTENT_REPORT_REASONS,
  sendContentReport,
  trackReport,
  type ContentReportReason,
  type ContentReportTarget,
} from "@/lib/contentReport";
import { blockUser } from "@/lib/socialApi";
import { relationshipWith, useSocialGraph } from "@/lib/useSocialGraph";
import { useT } from "@/lib/useI18n";

// The "report" popup (lib/contentReport.ts): why, an optional line, send.
// After sending, blocking is one press away — the person who reports somebody
// usually also wants to stop hearing from them.

export function ContentReportDialog({ closePopup, data }: PopupProps<ContentReportTarget>) {
  const t = useT();
  const { graph, refresh } = useSocialGraph();
  const [reason, setReason] = useState<ContentReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const opened = useRef(false);

  useEffect(() => {
    if (data && !opened.current) {
      opened.current = true;
      trackReport("open", { kind: data.kind });
    }
  }, [data]);

  if (!data) return null;
  const target = data;
  const alreadyBlocked = blocked || relationshipWith(graph, target.userId) === "blocked";
  const title = target.kind === "user" ? t("contentReport.titleUser", { name: target.name }) : t("contentReport.titleMessage");

  async function submit() {
    if (!reason || busy) return;
    setBusy(true);
    setError(null);
    const result = await sendContentReport(target, reason, details);
    setBusy(false);
    if (!result.ok) {
      setError(result.error || t("contentReport.failed"));
      return;
    }
    trackReport("sent", { kind: target.kind, reason });
    setSent(true);
  }

  async function block() {
    if (busy) return;
    setBusy(true);
    const result = await blockUser(target.userId);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? t("common.couldNotComplete"));
      return;
    }
    trackReport("block", { kind: target.kind });
    setBlocked(true);
    refresh();
  }

  return (
    <DialogFrame title={title} onClose={() => closePopup(sent)}>
      {sent ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5 rounded-xl bg-emerald-500/10 px-3 py-3 text-sm text-emerald-800 dark:text-emerald-200">
            <MdCheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <p>{t("contentReport.thanks")}</p>
          </div>
          {!alreadyBlocked ? (
            <button type="button" disabled={busy} onClick={() => void block()} className={`${dangerButton} inline-flex items-center justify-center gap-2`}>
              <MdBlock className="h-4 w-4" />
              {t("contentReport.blockToo", { name: target.name })}
            </button>
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("contentReport.blocked", { name: target.name })}</p>
          )}
          {error && <p className="text-sm text-red-500">{error}</p>}
          <div className="flex justify-end">
            <button type="button" onClick={() => closePopup(true)} className={primaryButton}>
              {t("common.close")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {"preview" in target && target.preview && (
            <blockquote className="line-clamp-3 rounded-lg border-l-4 border-zinc-300 bg-zinc-100 px-3 py-2 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
              <span className="font-semibold">{target.name}: </span>
              {target.preview}
            </blockquote>
          )}
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{t("contentReport.why")}</p>
          <div className="flex flex-col gap-1.5" role="radiogroup">
            {CONTENT_REPORT_REASONS.map((option) => (
              <label
                key={option}
                className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition max-sm:min-h-11 ${
                  reason === option
                    ? "border-red-500 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-100"
                    : "border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                }`}
              >
                <input
                  type="radio"
                  name="report-reason"
                  checked={reason === option}
                  onChange={() => setReason(option)}
                  className="accent-red-600"
                />
                {t(`contentReport.reason.${option}`)}
              </label>
            ))}
          </div>
          <textarea
            value={details}
            onChange={(e) => setDetails(e.target.value.slice(0, 1000))}
            rows={3}
            placeholder={t("contentReport.detailsPlaceholder")}
            className={`${inputClass} resize-none`}
          />
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{t("contentReport.privacy")}</p>
          {error && <p className="text-sm text-red-500">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => closePopup(false)} className={secondaryButton}>
              {t("common.cancel")}
            </button>
            <button type="button" disabled={!reason || busy} onClick={() => void submit()} className={dangerButton}>
              {busy ? t("contentReport.sending") : t("contentReport.send")}
            </button>
          </div>
        </div>
      )}
    </DialogFrame>
  );
}
