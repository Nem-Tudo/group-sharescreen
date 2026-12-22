// How each connection we send video on began, for both groups of experiment sq-fast-start
// (see lib/fastStart). Apart from it so the rules there can be tested without the features' store.

import { FAST_START_FEATURE } from "./fastStart";
import { trackFeatureEvent } from "./features";

export const FAST_START_EVENTS = {
  frames: "send_start_frames",
  kbps: "send_start_kbps",
  empty: "send_start_empty",
  slow: "send_start_slow",
  later: "send_start_later",
  loss: "send_start_loss",
} as const;

const START_WINDOW_MS = 5000;
const LATER_MS = 20_000;
// 5 fps over the first window.
const SLOW_FRAMES = 25;
const measured = new WeakSet<RTCPeerConnection>();

async function read(pc: RTCPeerConnection) {
  if (pc.connectionState !== "connected") return null;
  const stats = await pc.getStats().catch(() => null);
  if (!stats) return null;
  const sum = { frames: 0, bytes: 0, packets: 0, lost: 0 };
  stats.forEach((report) => {
    if (report.kind !== "video") return;
    if (report.type === "outbound-rtp") {
      sum.frames += report.framesSent ?? 0;
      sum.bytes += report.bytesSent ?? 0;
      sum.packets += report.packetsSent ?? 0;
    } else if (report.type === "remote-inbound-rtp") {
      sum.lost += Math.max(0, report.packetsLost ?? 0);
    }
  });
  return sum;
}

/** Counts how a connection we send video on began. Called when it connects; only the first counts. */
export function measureStart(pc: RTCPeerConnection, kind: "screen" | "camera" | "file" | "gpu", viewers: number) {
  if (measured.has(pc)) return;
  measured.add(pc);
  const tags = { kind, viewers: viewers <= 1 ? "1" : viewers <= 4 ? "2-4" : viewers <= 9 ? "5-9" : "10p" };
  const count = (name: string, value?: number) => trackFeatureEvent(name, { feature: FAST_START_FEATURE, value, tags });
  setTimeout(async () => {
    const start = await read(pc);
    if (!start) return;
    if (start.frames === 0) {
      count(FAST_START_EVENTS.empty);
      return;
    }
    count(FAST_START_EVENTS.frames, start.frames);
    count(FAST_START_EVENTS.kbps, Math.round((start.bytes * 8) / START_WINDOW_MS));
    if (start.frames < SLOW_FRAMES) count(FAST_START_EVENTS.slow);
    setTimeout(async () => {
      const later = await read(pc);
      if (!later || later.packets === 0) return;
      count(FAST_START_EVENTS.later, later.frames - start.frames);
      count(FAST_START_EVENTS.loss, Math.round((later.lost * 1000) / later.packets));
    }, LATER_MS - START_WINDOW_MS);
  }, START_WINDOW_MS);
}
