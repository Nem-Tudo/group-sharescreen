"use client";

import { trackFeatureEvent } from "./features";

// Experiment "share-audio-fallback": when the share's system audio is refused,
// try the filtered capture before giving up on sound.
//
// Report from 2026-12-13 (Windows, Chrome 158, Logitech G Pro X 2 headset):
// sharing the whole screen with audio failed with "NotReadableError: Could
// not start audio source"; the retry in useRoomMedia then opened the picker
// again and shared video only, without a word. In the console, the same
// request with `restrictOwnAudio: true` worked: Chromium then captures through
// a different Windows path (per-process loopback, deviceId
// "loopbackWithoutChrome") instead of the default output's loopback, which is
// what that headset's driver refuses.
//
// The cost of the filtered capture is that the browser's own sound is left
// out (the room's voices, which is good, but also a video playing in another
// tab of the same browser). Better than no sound at all, and a notice says so.
//
// What worked is remembered in this browser, so the next share asks for the
// filtered capture straight away instead of failing and reopening the picker
// every time.

export const SHARE_AUDIO_FALLBACK_FEATURE = "share-audio-fallback";

export const SHARE_AUDIO_FALLBACK_EVENTS = {
  /** Full capture refused, retrying with the filter (one more picker). */
  retry: "sysaudio_filtered_retry",
  /** ...and the filtered retry came back with sound. */
  ok: "sysaudio_filtered_ok",
  /** ...and it was refused too (the share then goes video only). */
  fail: "sysaudio_filtered_fail",
  /** A share that asked for the filtered capture straight away (remembered). */
  remembered: "sysaudio_filtered_remembered",
} as const;

const STORAGE_KEY = "golive.shareAudioFiltered";

let enabled = false;

/** Set from useRoomMedia, which is where the experiment is read. */
export function setShareAudioFallbackEnabled(value: boolean) {
  enabled = value;
}

/** Whether this browser can be asked for the filtered capture at all (Chromium 140+, Windows and macOS). */
export function canFilterOwnAudio(): boolean {
  try {
    const supported = navigator.mediaDevices?.getSupportedConstraints?.() as
      | (MediaTrackSupportedConstraints & { restrictOwnAudio?: boolean })
      | undefined;
    return supported?.restrictOwnAudio === true;
  } catch {
    return false;
  }
}

/** Whether a refused system-audio request should be retried with the filter. */
export function shouldRetryFiltered(alreadyFiltered: boolean): boolean {
  return enabled && !alreadyFiltered && canFilterOwnAudio();
}

/** Whether this browser learned that only the filtered capture works here. */
export function filteredAudioRemembered(): boolean {
  if (!enabled || !canFilterOwnAudio()) return false;
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberFilteredAudio(value: boolean) {
  try {
    if (value) localStorage.setItem(STORAGE_KEY, "1");
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode or storage full: the next share just fails over again.
  }
}

export function countShareAudioFallback(name: string) {
  trackFeatureEvent(name, { feature: SHARE_AUDIO_FALLBACK_FEATURE, value: 1 });
}
