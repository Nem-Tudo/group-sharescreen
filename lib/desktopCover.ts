"use client";

import { useEffect, useState } from "react";
import { getDesktopBridge } from "./desktop";
import { trackFeatureEvent, useFeature } from "./features";
import { setWindowCovered } from "./pageHidden";

// Experiment "desktop-cover-hide": the desktop app treats its window hidden behind
// another application's — a game in full screen on the same monitor — like a
// minimised one: tiles let go of their video, viewers' senders stop encoding for
// us after a few seconds, the speaking pump and the clocks rest (see lib/pageHidden).
//
// Without it a call left behind a game goes on decoding every video in the room
// and drawing every frame of it for nobody: the shell runs with background
// throttling off, which also turns Chromium's own occlusion tracking off, and the
// shell only knew about minimised and tray. The shell now asks Windows (see
// electron/windowCover.ts). An experiment because it stops video somebody could in
// principle be looking at, if "covered" is ever wrong.
//
// Watched for the whole population of the experiment, control included, so both
// groups count how often and how long a call sits behind something; only the
// treatment acts on it.
export const DESKTOP_COVER_FEATURE = "desktop-cover-hide";

export const DESKTOP_COVER_EVENTS = {
  /** The window went behind another one, during a call. */
  covered: "desktop_cover",
  /** ...and came back after this many seconds (value). */
  seconds: "desktop_cover_s",
  /** Reported covered while the person was using it: the detection is wrong there. */
  wrong: "desktop_cover_wrong",
} as const;

// The shell looks once a second, so a page that has had focus for longer than this and
// is still called covered is not: something that does not hide it is being taken for a
// window that does (an overlay that covers the screen and shows what is behind it).
export const COVER_WRONG_AFTER_MS = 3000;
// Back behind the same window before the shell noticed it had left.
export const COVER_AGAIN_AFTER_MS = 3000;

/**
 * Whether to act on the shell saying the window is covered. The page having focus wins:
 * coming back with Alt+Tab shows the videos at once instead of at the shell's next look,
 * and a wrong answer never stops a video in front of the person using the window.
 */
export function createCoverJudge(options: {
  apply: (covered: boolean) => void;
  onWrong: () => void;
  hasFocus: () => boolean;
}) {
  let claimed = false;
  let wrong = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function wait(callback: () => void, ms: number) {
    stop();
    timer = setTimeout(() => {
      timer = null;
      callback();
    }, ms);
  }
  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
  }
  function focused() {
    if (!claimed || wrong) return;
    options.apply(false);
    wait(() => {
      wrong = true;
      options.onWrong();
    }, COVER_WRONG_AFTER_MS);
  }
  return {
    /** What the shell says, on every change. */
    shell(covered: boolean) {
      stop();
      claimed = covered;
      wrong = false;
      if (covered && options.hasFocus()) focused();
      else options.apply(covered);
    },
    focused,
    blurred() {
      if (claimed && !wrong) wait(() => options.apply(true), COVER_AGAIN_AFTER_MS);
    },
    stop,
  };
}

/** Mounted with the call (see components/RoomCallHost); `active` while there is one. */
export function useDesktopCoverHide(active: boolean) {
  // The exposure is the first time it is covered: before that, nothing differs.
  const [seen, setSeen] = useState(false);
  const feature = useFeature(DESKTOP_COVER_FEATURE, { track: seen });
  const watching = active && feature.group !== null;
  const applies = feature.enabled;

  useEffect(() => {
    const watch = getDesktopBridge()?.watchWindowCovered;
    if (!watching || !watch) return;
    let since: number | null = null;
    const judge = createCoverJudge({
      apply: (covered) => {
        if (applies) setWindowCovered(covered);
      },
      onWrong: () => trackFeatureEvent(DESKTOP_COVER_EVENTS.wrong, { feature: DESKTOP_COVER_FEATURE }),
      hasFocus: () => document.hasFocus(),
    });
    const stop = watch((covered) => {
      if (covered && since === null) {
        since = Date.now();
        setSeen(true);
        trackFeatureEvent(DESKTOP_COVER_EVENTS.covered, { feature: DESKTOP_COVER_FEATURE });
      } else if (!covered && since !== null) {
        trackFeatureEvent(DESKTOP_COVER_EVENTS.seconds, {
          feature: DESKTOP_COVER_FEATURE,
          value: Math.round((Date.now() - since) / 1000),
        });
        since = null;
      }
      judge.shell(covered);
    });
    window.addEventListener("focus", judge.focused);
    window.addEventListener("blur", judge.blurred);
    return () => {
      stop();
      window.removeEventListener("focus", judge.focused);
      window.removeEventListener("blur", judge.blurred);
      judge.stop();
      setWindowCovered(false);
    };
  }, [watching, applies]);
}
