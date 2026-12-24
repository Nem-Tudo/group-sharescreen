// Experiment "sq-steady-codec": how often a connection may change between the costly codec (AV1)
// and a plain one (H264).
//
// chooseSharp (lib/sendAdaptation) decides on the last reading of the link's estimate, and that
// estimate swings by a fifth or more while nothing about the link changes. Near a threshold every
// swing was a change of codec: a keyframe, a new encoder and a second or two of worse picture for
// the viewer. In the reports (2026-11-25..12-22) half of the share sessions changed codec, 7 times
// each on average, some of that being viewers coming back from a pause.
//
// With it, a connection in the costly codec counts as being on the worst link of its last 30
// seconds, and one out of it on the best of its last 12, so it takes a link that changed and not a
// reading that did. And one that lost the costly codec soon after taking it waits longer before
// taking it again, twice as long each time.
//
// Reports carry "sq-steady-codec=on" in `experiments`.

import { experimentFlag } from "./experimentFlag";

export const STEADY_CODEC_FEATURE = "sq-steady-codec";

const flag = experimentFlag();
export const setSteadyCodec = flag.set;
export const isSteadyCodec = flag.get;

const HOLD_WINDOW_MS = 30_000;
const TAKE_WINDOW_MS = 12_000;
const WAIT_FIRST_MS = 15_000;
const WAIT_MAX_MS = 5 * 60_000;
// Lost this soon after being taken, it was not worth taking.
const SHORT_STAY_MS = 2 * 60_000;

/** One connection's memory of its link and of its own changes of codec. */
export class SharpPace {
  private readings: Array<{ at: number; kbps: number }> = [];
  private takenAt: number | null = null;
  private lostAt = -Infinity;
  private wait = WAIT_FIRST_MS;

  read(kbps: number, now: number) {
    if (kbps <= 0) return;
    this.readings.push({ at: now, kbps });
    while (this.readings.length > 0 && now - this.readings[0].at > HOLD_WINDOW_MS) this.readings.shift();
  }

  /** The estimate to decide on, kbps; 0 while there is none. */
  estimate(holding: boolean, now: number): number {
    const window = holding ? HOLD_WINDOW_MS : TAKE_WINDOW_MS;
    const recent = this.readings.filter((r) => now - r.at <= window).map((r) => r.kbps);
    if (recent.length === 0) return 0;
    return holding ? Math.min(...recent) : Math.max(...recent);
  }

  /**
   * The codec changed on the running connection. `forVideo`: it was given up for a moving picture
   * (experiment sq-video-h264), which says nothing about the link and is no reason to wait longer.
   */
  changed(sharp: boolean, now: number, forVideo = false) {
    if (sharp) {
      this.takenAt = now;
      return;
    }
    const short = !forVideo && this.takenAt !== null && now - this.takenAt < SHORT_STAY_MS;
    this.wait = short ? Math.min(this.wait * 2, WAIT_MAX_MS) : WAIT_FIRST_MS;
    this.takenAt = null;
    this.lostAt = now;
  }

  mayTake(now: number): boolean {
    return now - this.lostAt >= this.wait;
  }
}
