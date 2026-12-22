// Experiment "sq-fast-start": what WebRTC believes a new connection can carry before it has
// measured anything.
//
// It believes 300 kbit/s, and climbs from there. The first picture of a share is the biggest
// frame of all, so it takes seconds to be anything but a blur, or, on the desktop app's GPU
// capture, which does not turn itself down, to arrive at all. And a rate chosen while the
// estimate is still climbing stays low: in the lab a GPU share on a link with no limit was at
// 1.5 to 2.9 Mbit/s for its first 30 seconds, and with this it went straight to 4.
//
// Chromium takes the starting point from the remote description, as a parameter of the video
// codecs ("x-google-start-bitrate"). Only our own copy of the viewer's answer is changed;
// nothing goes over the wire, and an engine that does not know the parameter ignores it.
//
// Every viewer has a connection of their own over the same upload, so what each starts from
// shrinks with how many people are in the room.
//
// Read when a viewer's answer arrives. From both groups, what each connection sent in its first
// five seconds connected (see lib/fastStartStats):
//   send_start_frames   value = frames
//   send_start_kbps     value = average bitrate
//   send_start_empty    nothing went out at all (nobody looking, or no picture yet)
//   send_start_slow     under 5 fps
// and, for what a start too high does to a short link, looked at again at 20 seconds:
//   send_start_later    value = frames between 5 and 20 seconds
//   send_start_loss     value = packets lost per thousand sent, over the 20
// with the attributes `kind` (screen, camera, file, gpu) and `viewers` (1, 2-4, 5-9, 10p).
// Reports carry "sq-fast-start=on" in `experiments`.

import { experimentFlag } from "./experimentFlag";

export const FAST_START_FEATURE = "sq-fast-start";

const flag = experimentFlag();
export const setFastStart = flag.set;
export const isFastStart = flag.get;

// Not more: the estimator also tries 3 and 6 times this right away, which finds a fast link by
// itself. From 2500 a 1.2 Mbit/s link lost packets at the start and ran at 3 to 9 fps for the
// 18 seconds measured, against 9 to 24 without; from 1200 it does as well or better.
const START_MAX_KBPS = 1200;
// Assumed for the whole upload, shared by everybody in the room.
const START_BUDGET_KBPS = 5000;
// What Chromium starts from by itself.
const START_DEFAULT_KBPS = 300;

/** What each connection starts from with this many people to send to, or null for the default. */
export function startKbps(viewers: number): number | null {
  const kbps = Math.min(START_MAX_KBPS, Math.round(START_BUDGET_KBPS / Math.max(1, viewers)));
  return kbps > START_DEFAULT_KBPS ? kbps : null;
}

/**
 * `sdp` with the starting bitrate on every video codec in it. On all of them, because Chromium
 * reads it off whichever codec ends up being sent, and that one can change while connected.
 */
export function withStartBitrate(sdp: string, kbps: number): string {
  const out: string[] = [];
  const sections = sdp.split(/\r\n(?=m=)/);
  for (const section of sections) {
    if (!section.startsWith("m=video")) {
      out.push(section);
      continue;
    }
    const lines = section.split("\r\n");
    const codecs = lines.flatMap((line) => /^a=rtpmap:(\d+) (?:AV1|H264|H265|VP8|VP9)\//i.exec(line)?.[1] ?? []);
    for (const pt of codecs) {
      const param = `x-google-start-bitrate=${kbps}`;
      const fmtp = lines.findIndex((line) => line.startsWith(`a=fmtp:${pt} `));
      if (fmtp >= 0) {
        if (!lines[fmtp].includes("x-google-start-bitrate")) lines[fmtp] += `;${param}`;
      } else {
        const rtpmap = lines.findIndex((line) => line.startsWith(`a=rtpmap:${pt} `));
        lines.splice(rtpmap + 1, 0, `a=fmtp:${pt} ${param}`);
      }
    }
    out.push(lines.join("\r\n"));
  }
  return out.join("\r\n");
}

// What each connection started from. An answer comes again when ICE restarts, and Chromium takes a
// different number in it as an order to start over from there, with the link long measured.
const startedFrom = new WeakMap<RTCPeerConnection, number | null>();

/** The viewer's answer as it is applied to `pc`, a connection we send on. */
export function answerToApply(
  pc: RTCPeerConnection,
  answer: RTCSessionDescriptionInit,
  viewers: number
): RTCSessionDescriptionInit {
  let kbps = startedFrom.get(pc);
  if (kbps === undefined) {
    kbps = flag.get() ? startKbps(viewers) : null;
    startedFrom.set(pc, kbps);
  }
  if (kbps === null || !answer.sdp) return answer;
  return { type: answer.type, sdp: withStartBitrate(answer.sdp, kbps) };
}
