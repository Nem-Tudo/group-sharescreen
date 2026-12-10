// Sharing the window of a program that runs as administrator — a game, most of
// the time, or one started by a launcher (Steam, Epic, Riot) that runs elevated.
//
// Windows will not let an ordinary program capture such a window (Windows
// Graphics Capture refuses across integrity levels), so the share fails with
// "Could not start video source". Before this the message blamed a privacy
// switch that only exists on Windows 11, and people on Windows 10 went looking
// for a setting they do not have (Discord report, 2026-12-10).
//
// Two halves:
//
//   - The message, for everyone: the desktop shell says whether the window was
//     elevated (electron/elevatedWindow.ts, via golive-audiocap
//     --window-screen), and the text names the program and the real fix; on
//     Windows 10 without that knowledge it no longer points at the Windows 11
//     switch.
//   - Experiment "elevated-window-share": when that window covers its whole
//     monitor, the shell asks whether to share the monitor instead — the same
//     picture, and a monitor *can* be captured. Asked, never done silently:
//     the monitor shows whatever is on it after an alt-tab.

import { experimentFlag } from "./experimentFlag";
import { getDesktopBridge, type WindowShareReport } from "./desktop";
import { trackFeatureEvent } from "./features";
import { translate } from "./i18n";

export const ELEVATED_WINDOW_SHARE_FEATURE = "elevated-window-share";

export const ELEVATED_WINDOW_SHARE_EVENTS = {
  /** The shell offered the monitor in place of the window. */
  offer: "ews_offer",
  /** Yes: the share went ahead with the monitor. */
  accept: "ews_accept",
  /** No: the share was called off. */
  decline: "ews_decline",
  /** The "Windows did not allow capturing that window" message was shown. */
  blocked: "ews_blocked",
} as const;

// Whether this person ever picked an elevated window here — the moment the
// experiment can make any difference, so the exposure is counted then.
const seen = experimentFlag();
export const isElevatedWindowSeen = seen.get;
export const onElevatedWindowSeen = seen.onChange;

export function setElevatedWindowShare(on: boolean) {
  try {
    getDesktopBridge()?.setElevatedWindowShare?.(on);
  } catch {
    // An older shell; it never offers anything, which is the control side.
  }
}

/**
 * What the shell learned about the window of the share that just settled,
 * counted on the way. Call once per getDisplayMedia, whatever its outcome.
 */
export async function takeWindowShareReport(): Promise<WindowShareReport | null> {
  const bridge = getDesktopBridge();
  if (!bridge?.takeWindowShareReport) return null;
  let report: WindowShareReport | null = null;
  try {
    // From the shell, so read field by field rather than trusted whole.
    const raw = (await bridge.takeWindowShareReport()) as Partial<WindowShareReport> | null;
    if (raw && typeof raw === "object") {
      report = {
        elevated: raw.elevated === true,
        fills: raw.fills === true,
        offered: raw.offered === true,
        accepted: raw.accepted === true,
        name: typeof raw.name === "string" ? raw.name.slice(0, 80) : "",
      };
    }
  } catch {
    return null;
  }
  if (!report || !report.elevated) return report;
  seen.set(true);
  const tags = { fills: report.fills };
  if (report.offered) {
    trackFeatureEvent(ELEVATED_WINDOW_SHARE_EVENTS.offer, { feature: ELEVATED_WINDOW_SHARE_FEATURE, tags });
    trackFeatureEvent(report.accepted ? ELEVATED_WINDOW_SHARE_EVENTS.accept : ELEVATED_WINDOW_SHARE_EVENTS.decline, {
      feature: ELEVATED_WINDOW_SHARE_FEATURE,
      tags,
    });
  }
  return report;
}

type WindowsGeneration = "win10" | "win11" | "unknown";

// Chromium's client hints: on Windows, platformVersion "13" and up is Windows
// 11, "1" to "10" is Windows 10. The user agent string says "Windows NT 10.0"
// for both, so it cannot tell them apart.
async function windowsGeneration(): Promise<WindowsGeneration> {
  const nav = navigator as Navigator & {
    userAgentData?: { getHighEntropyValues?: (hints: string[]) => Promise<{ platform?: string; platformVersion?: string }> };
  };
  try {
    const values = await nav.userAgentData?.getHighEntropyValues?.(["platformVersion"]);
    if (!values || values.platform !== "Windows" || !values.platformVersion) return "unknown";
    const major = Number.parseInt(values.platformVersion, 10);
    if (!Number.isFinite(major) || major < 1) return "unknown";
    return major >= 13 ? "win11" : "win10";
  } catch {
    return "unknown";
  }
}

/**
 * The text for a window share Windows refused, from what is known about why.
 * `report` is takeWindowShareReport's answer for that share.
 */
export async function windowCaptureBlockedMessage(report: WindowShareReport | null): Promise<string> {
  const os = await windowsGeneration();
  const cause = report?.elevated ? "elevated" : "unknown";
  trackFeatureEvent(ELEVATED_WINDOW_SHARE_EVENTS.blocked, {
    feature: ELEVATED_WINDOW_SHARE_FEATURE,
    tags: { os, cause },
  });
  if (report?.elevated) {
    const name = report.name.trim();
    return name
      ? translate("useRoomMedia.windowCaptureBlockedElevated", { name })
      : translate("useRoomMedia.windowCaptureBlockedElevatedUnnamed");
  }
  return translate(os === "win10" ? "useRoomMedia.windowCaptureBlockedWin10" : "useRoomMedia.windowCaptureBlocked");
}
