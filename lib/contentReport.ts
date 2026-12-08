// Reporting a person or a message (API: sharescreen-api/server/contentReports.ts).
//
// What Apple's guideline 1.2 asks of an app with chat, next to blocking: a way
// to report what somebody posted, and somebody who acts on it (the admin
// panel's "Denúncias" tab). Behind the experiment below; the dialog itself is
// the "report" popup (components/ContentReportDialog.tsx).

import { getAccountToken } from "./accountApi";
import { getSignalingHttpBase } from "./roomsApi";
import { trackFeatureEvent } from "./features";

/** Target: user. */
export const CONTENT_REPORT_FEATURE = "content-report";

export const CONTENT_REPORT_EVENTS = {
  /** The dialog opened (tags: kind). */
  open: "report_open",
  /** A report went in (tags: kind, reason). */
  sent: "report_sent",
  /** "Bloquear também" pressed after a report. */
  block: "report_block",
} as const;

export const CONTENT_REPORT_REASONS = ["spam", "harassment", "hate", "sexual", "violence", "self-harm", "scam", "other"] as const;
export type ContentReportReason = (typeof CONTENT_REPORT_REASONS)[number];

export type ContentReportTarget =
  | { kind: "user"; userId: string; name: string }
  | { kind: "group-message"; userId: string; name: string; groupId: string; channelId: string; messageId: string; preview?: string }
  | { kind: "dm-message"; userId: string; name: string; messageId: string; preview?: string };

export function trackReport(event: keyof typeof CONTENT_REPORT_EVENTS, tags: Record<string, string>) {
  trackFeatureEvent(CONTENT_REPORT_EVENTS[event], { feature: CONTENT_REPORT_FEATURE, tags });
}

export async function sendContentReport(
  target: ContentReportTarget,
  reason: ContentReportReason,
  details: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const token = getAccountToken();
  try {
    const res = await fetch(`${getSignalingHttpBase()}/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        kind: target.kind,
        targetUserId: target.userId,
        reason,
        details: details.trim(),
        ...(target.kind === "group-message"
          ? { groupId: target.groupId, channelId: target.channelId, messageId: target.messageId }
          : target.kind === "dm-message"
            ? { messageId: target.messageId }
            : {}),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
