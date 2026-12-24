// Experiment "sq-video-h264": a share that turned out to be a moving picture (a game, a video)
// goes out in H264 while the link has bits to spare, instead of in the costly codec (AV1).
//
// AV1 is encoded by the CPU, once per viewer. For a page that is cheap, since nothing moves, and
// it is what keeps small text sharp. For a moving picture it is the whole cost of the app: on a
// Ryzen 7 5700X, a picture panning like a game at 1080p30 to three viewers took 6.8 cores and
// 577 MB of RAM, against 1.1 and about 415 MB in H264 on the graphics card; to one, 1.9 cores
// against .55 (2026-12-24). And it buys little there: with bits to spare the two pictures are 45.8 and 42.5 dB (see the table in
// lib/videoCodecPreferences). In the reports of 12-18..24 a connection spent 48% of its time in
// AV1, and 36% of them carried a moving picture.
//
// Only the "balanced" profile: "motion" already works this way, and "text" asked for sharpness. A
// short link keeps AV1 (see wantsSharp in lib/sendAdaptation), where H264 loses the picture. Only
// means anything to those in sq-new-send. Reports carry "sq-video-h264=on" in `experiments`.

import { experimentFlag } from "./experimentFlag";
import { expectedFps, leastKbps, PICTURE_MIN_FPS, type SendObservation } from "./sendAdaptation";

export const VIDEO_H264_FEATURE = "sq-video-h264";

const flag = experimentFlag();
export const setVideoH264 = flag.set;
export const isVideoH264 = flag.get;
export const onVideoH264Change = flag.onChange;

// What tells a moving picture from a page is not that it moves: a page with one spinner on it
// delivers 30 fps too. It is the bits it takes, on any machine and with any number of viewers. In AV1
// at 1080p30, as a share of what H264 needs for a moving picture (2.8 Mbps, see leastKbps), a sample
// every 2 s:
//
//   page with a spinner               .08 to .10
//   text scrolled 3 s in every 5      .42 to 2.9, never five in a row over .9
//   a picture panning like a game     1.1 while the estimator ramps up, and then 2.0 to 2.2
//
// PictureWatch does not answer this: it says which of the encoder's modes is better, and with one
// viewer the two come out level on a game. And while it tries camera mode on a page, the page takes
// .8, since that mode spends what it is given, so those samples say nothing here.
//
// When in doubt it is a page: what that costs is CPU, and the other way round it is small text.
const VIDEO_BITS_SHARE = 0.9;
const VIDEO_HOLD_MS = 8000;
// And under this much, or not moving, for this long, it is a page again. A game's menu or a paused
// video for a moment is not.
const QUIET_BITS_SHARE = 0.25;
const QUIET_MS = 8000;

/** Whether one connection's share is a moving picture. Goes on across changes of codec. */
export class VideoSeen {
  seen = false;
  private since: number | null = null;
  private quietSince: number | null = null;
  private lastAt = 0;

  /** One sample. `trying`: PictureWatch has camera mode on only to see how it does. */
  update(o: SendObservation, trying: boolean, now: number) {
    const elapsed = now - this.lastAt;
    this.lastAt = now;
    if (trying) {
      if (this.since !== null) this.since += elapsed;
      return;
    }
    const moving = expectedFps(o) >= PICTURE_MIN_FPS && o.height > 0;
    const bits = moving ? o.sentKbps / leastKbps(o.height, "H264") : 0;
    if (this.seen) {
      if (bits >= QUIET_BITS_SHARE) this.quietSince = null;
      else this.quietSince ??= now;
      if (this.quietSince === null || now - this.quietSince < QUIET_MS) return;
      this.seen = false;
      this.quietSince = null;
    }
    if (bits < VIDEO_BITS_SHARE) {
      this.since = null;
      return;
    }
    this.since ??= now;
    if (now - this.since < VIDEO_HOLD_MS) return;
    this.seen = true;
    this.since = null;
  }
}
