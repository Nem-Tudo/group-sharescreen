// How each connection we send video on began, for both groups of experiment sq-fast-start
// (see lib/fastStart). Apart from it so the rules there can be tested without the features' store.

import { FAST_START_FEATURE } from "./fastStart";
import { trackFeatureEvent } from "./features";

export const FAST_START_EVENTS = {
  frames: "send_start_frames",
  kbps: "send_start_kbps",
  empty: "send_start_empty",
} as const;

const START_WINDOW_MS = 5000;
const measured = new WeakSet<RTCPeerConnection>();

/** Counts how a connection we send video on began. Called when it connects; only the first counts. */
export function measureStart(pc: RTCPeerConnection, kind: "screen" | "camera" | "file" | "gpu", viewers: number) {
  if (measured.has(pc)) return;
  measured.add(pc);
  setTimeout(async () => {
    if (pc.connectionState !== "connected") return;
    const stats = await pc.getStats().catch(() => null);
    let frames = 0;
    let bytes = 0;
    stats?.forEach((report) => {
      if (report.type !== "outbound-rtp" || report.kind !== "video") return;
      frames += report.framesSent ?? 0;
      bytes += report.bytesSent ?? 0;
    });
    const tags = { kind, viewers: viewers <= 1 ? "1" : viewers <= 4 ? "2-4" : viewers <= 9 ? "5-9" : "10p" };
    const count = (name: string, value?: number) => trackFeatureEvent(name, { feature: FAST_START_FEATURE, value, tags });
    if (frames === 0) {
      count(FAST_START_EVENTS.empty);
      return;
    }
    count(FAST_START_EVENTS.frames, frames);
    count(FAST_START_EVENTS.kbps, Math.round((bytes * 8) / START_WINDOW_MS));
  }, START_WINDOW_MS);
}
