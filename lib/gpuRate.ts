// Experiment "sq-gpu-rate": how fast the desktop app's GPU capture (lib/nativeVideoCapture)
// follows the links, and how soon a new viewer gets a first picture.
//
// To WebRTC a GPU share is a 16x16 stream with nothing to turn down, so nothing but us keeps the
// helper's bitrate inside what the link carries. Without this, a fall from 8 to 1.5 Mbit/s took
// some 15 seconds to follow. All that time the link is full: WebRTC throws stand-in frames away,
// the chain restarts from a keyframe, and the keyframe fills the link again. In the reports
// (2026-11-25..12-22) a GPU share made about 340 keyframes in 10 minutes, with viewers asking
// for 13 of them. In the lab that fall gave 25 to 45 freezes a minute, and 5 to 9
// with this.
//
// With it (see NativeRate in lib/nativeVideoFrames): a big fall is followed at once, a send
// queue that built up is let drain, a share that started low climbs sooner, and a viewer with no
// picture yet does not wait out the one-second gap between keyframes.
//
// Tried and dropped: offering WebRTC the same frame again when it throws one away. On a full link
// that only put more into it (45 to 55% of the time frozen at 1.2 Mbit/s, against 17).
//
// Read when a share starts. Reports carry "sq-gpu-rate=on" in `experiments`.

import { experimentFlag } from "./experimentFlag";

export const GPU_RATE_FEATURE = "sq-gpu-rate";

const flag = experimentFlag();
export const setGpuRate = flag.set;
export const isGpuRate = flag.get;
