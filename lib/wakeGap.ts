// A 1s interval that fires more than this late means the machine was asleep
// (or frozen) in between, not that the tab was merely busy.
export const WAKE_GAP_MS = 5000;

/**
 * Calls `onGap` when the machine probably just woke from sleep, detected by a
 * 1s interval running far late. Hidden tabs are skipped: browsers throttle
 * their timers to ~1/min, which looks the same, and the visibilitychange
 * handler covers their return. Returns the stop function.
 */
export function watchWakeGap(onGap: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    const gap = now - last;
    last = now;
    if (document.visibilityState !== "hidden" && gap > WAKE_GAP_MS) onGap();
  }, 1000);
  return () => clearInterval(timer);
}
