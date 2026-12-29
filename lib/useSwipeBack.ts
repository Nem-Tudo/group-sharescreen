"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { holdAnsweredRecently } from "@/lib/messageGestures";
import { startsOnSomethingElse } from "@/lib/useSwipeToOpen";

// The drag that goes back a level with the page under the finger: the panel
// slides to the right as far as the finger does, uncovering the page it came
// from, and letting go either finishes the trip or puts it back. The same
// gesture as useSwipeToOpen, which only decides when the finger lifts and
// moves nothing meanwhile.
//
// The panel is moved with inline styles and never through React: a message
// list re-rendered on every touchmove would not keep up with a finger. The
// caller hears about three moments only — the drag took hold (mount what is
// underneath), it went through (navigate), it is all over (unmount it).

/** Past this the drag has a direction. */
const DIRECTION_LOCK = 10;
/** Let go past this share of the width, and it goes through. */
const OPEN_SHARE = 0.4;
/** A flick decides by itself, either way (px/ms). */
const FLICK_SPEED = 0.4;
/** The speed is the last moments' only, not the whole drag's. */
const SPEED_WINDOW_MS = 90;
/** How dark the page underneath starts. */
const SHADE = 0.35;
const SETTLE_MIN_MS = 120;
const SETTLE_MAX_MS = 280;
const SETTLE_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
/** Went through, but the page never changed: put the panel back. */
const STUCK_MS = 1500;

interface SwipeBackCallbacks {
  /** The drag took hold: draw the page underneath. */
  onStart: () => void;
  /**
   * The panel is off the screen: go there. It stays off until `enabled` turns
   * false (the page changed), so the old page never flashes back in between.
   */
  onOpen: () => void;
  /** Let go too early: the panel is on its way back. */
  onCancel: () => void;
  /** The panel is where it belongs again: what is underneath can go. */
  onSettled: () => void;
}

export function useSwipeBack(
  /** Where the drag may start. */
  area: HTMLElement | null,
  /** What moves. */
  panel: HTMLElement | null,
  enabled: boolean,
  callbacks: SwipeBackCallbacks
): void {
  const callbacksRef = useRef(callbacks);
  useEffect(() => {
    callbacksRef.current = callbacks;
  });

  // A layout effect, so that when the page changes the panel is put back in
  // the very commit that drew the new page in it.
  useLayoutEffect(() => {
    if (!area || !panel || !enabled) return;

    let gesture: { x: number; y: number; dragging: boolean; samples: { t: number; x: number }[] } | null = null;
    let release: (() => void) | null = null;
    let timer: number | null = null;
    let shown = false;
    let pull = 0;
    let width = 1;

    const move = (px: number) => {
      pull = px;
      panel.style.transform = `translate3d(${px}px, 0, 0)`;
      // The shade over the page underneath clears as it is uncovered. Looked
      // up each time: that page is only mounted once the drag has begun.
      const shade = document.querySelector<HTMLElement>("[data-swipe-shade]");
      if (shade) {
        shade.style.transition = panel.style.transition.replace("transform", "opacity");
        shade.style.opacity = String(SHADE * (1 - px / width));
      }
    };
    const reset = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      if (!shown) return;
      shown = false;
      delete panel.dataset.swipePanel;
      panel.style.transform = "";
      panel.style.transition = "";
      callbacksRef.current.onSettled();
    };
    const settle = (open: boolean, speed: number) => {
      const target = open ? width : 0;
      const distance = Math.abs(target - pull);
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      // At the finger's own pace when it was flicked, within reason.
      const duration = reduced
        ? 0
        : Math.min(SETTLE_MAX_MS, Math.max(SETTLE_MIN_MS, distance / Math.max(Math.abs(speed), 0.9)));
      panel.style.transition = `transform ${duration}ms ${SETTLE_EASING}`;
      move(target);
      if (!open) callbacksRef.current.onCancel();
      timer = window.setTimeout(() => {
        if (!open) {
          reset();
          return;
        }
        timer = window.setTimeout(reset, STUCK_MS);
        callbacksRef.current.onOpen();
      }, duration);
    };
    const drop = () => {
      release?.();
      release = null;
      gesture = null;
    };

    const onMove = (e: TouchEvent) => {
      const g = gesture;
      if (!g) return;
      if (e.touches.length !== 1) {
        const dragging = g.dragging;
        drop();
        if (dragging) settle(false, 0);
        return;
      }
      const touch = e.touches[0];
      const dx = touch.clientX - g.x;
      const dy = touch.clientY - g.y;
      if (!g.dragging) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) <= DIRECTION_LOCK) return;
        // Up, down or to the left: somebody else's gesture (a scroll, a
        // reply). So is a hold that opened a menu or began a selection.
        if (
          dx <= 0 ||
          Math.abs(dy) >= dx ||
          holdAnsweredRecently() ||
          window.getSelection()?.isCollapsed === false
        ) {
          drop();
          return;
        }
        g.dragging = true;
        // From here on, so the panel does not jump by what the lock took.
        g.x = touch.clientX;
        width = panel.offsetWidth || window.innerWidth || 1;
        shown = true;
        callbacksRef.current.onStart();
        panel.dataset.swipePanel = "";
        panel.style.transition = "none";
      }
      const now = performance.now();
      g.samples.push({ t: now, x: touch.clientX });
      while (g.samples.length > 2 && now - g.samples[0].t > SPEED_WINDOW_MS) g.samples.shift();
      move(Math.min(width, Math.max(0, touch.clientX - g.x)));
    };
    const onEnd = () => {
      const g = gesture;
      drop();
      if (!g?.dragging) return;
      const first = g.samples[0];
      const last = g.samples[g.samples.length - 1];
      // Measured up to now: a finger that stopped before lifting is no flick.
      const speed = (last.x - first.x) / Math.max(1, performance.now() - first.t);
      settle(speed >= FLICK_SPEED || (speed > -FLICK_SPEED && pull >= width * OPEN_SHARE), speed);
    };
    const onCancel = () => {
      const dragging = gesture?.dragging;
      drop();
      if (dragging) settle(false, 0);
    };

    const onStart = (e: TouchEvent) => {
      // Still sliding from the last one.
      if (shown && !gesture) return;
      if (e.touches.length !== 1) {
        onCancel();
        return;
      }
      drop();
      const target = e.target;
      if (!target || startsOnSomethingElse(target, area)) return;
      gesture = { x: e.touches[0].clientX, y: e.touches[0].clientY, dragging: false, samples: [] };
      // On what was touched, not on the area: a message deleted under the
      // finger still gets the rest of its touch, but it no longer bubbles —
      // and the panel would be left halfway.
      target.addEventListener("touchmove", onMove as EventListener, { passive: true });
      target.addEventListener("touchend", onEnd);
      target.addEventListener("touchcancel", onCancel);
      release = () => {
        target.removeEventListener("touchmove", onMove as EventListener);
        target.removeEventListener("touchend", onEnd);
        target.removeEventListener("touchcancel", onCancel);
      };
    };
    // Once the page is following the finger, the list in it must not scroll
    // too. Registered up front: iOS ignores a preventDefault from a listener
    // that was only added during the touch.
    const holdScroll = (e: TouchEvent) => {
      if (gesture?.dragging && e.cancelable) e.preventDefault();
    };

    area.addEventListener("touchstart", onStart, { passive: true });
    area.addEventListener("touchmove", holdScroll, { passive: false });
    return () => {
      area.removeEventListener("touchstart", onStart);
      area.removeEventListener("touchmove", holdScroll);
      drop();
      reset();
    };
  }, [area, panel, enabled]);
}
