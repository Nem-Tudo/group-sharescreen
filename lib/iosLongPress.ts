"use client";

import { useEffect } from "react";
import { isIOSApp } from "@/lib/desktop";
import { trackFeatureEvent, useFeature } from "@/lib/features";
import { holdAnsweredRecently } from "@/lib/messageGestures";
import { haptic } from "@/lib/nativeApp";

// Holding a finger on something, in the iPhone app, opens the menu the right
// button opens on a computer and a long press opens on Android.
//
// A dozen menus on the site only open on `contextmenu`: a channel's (mute,
// mark as read, settings), a group's in the phone list, a person's in the
// members panel, a conversation's in the messages window, a tile's in the
// room on a phone. Android raises that event for a long press, so all of them
// work there. iOS never raises it, in Safari or in the app's web view, so on
// an iPhone each of those menus had no way in at all.
//
// This raises it: a finger held still for HOLD_MS dispatches `contextmenu` at
// the element under it, and React hands it to the onContextMenu each menu
// already has. Whatever opened takes the finger: lifting it must not also tap
// what was held (a channel row would open the channel) or land on the sheet
// that just slid up under it.
//
// Only in the app. In Safari the same hold belongs to the system: it selects
// the word under the finger or opens a link's preview, and a page cannot stop
// either without stopping scrolling too, so a menu of ours would open on top
// of theirs. The app turns both off for the whole page (user-select and
// -webkit-touch-callout in app/globals.css), which leaves the hold free.

/** About Android's: long enough that a slow tap never opens anything. */
const HOLD_MS = 500;

/** How far the finger may drift and still count as holding still. */
const TOLERANCE = 10;

/** A click this soon after the lift, this close to it, is the lift's own. */
const LIFT_CLICK_MS = 400;
const LIFT_CLICK_DISTANCE = 30;

export const IOS_LONG_PRESS_FEATURE = "ios-long-press";

/** Counted each time a hold opened a menu. */
export const IOS_LONG_PRESS_EVENT = "ios_lp_menu";

/**
 * Where a hold already means something on iOS: the magnifier and the
 * cut/copy/paste bar of a text field.
 */
const NATIVE_HOLD = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

/**
 * `touch-action: none` is what a surface sets when it reads the finger itself
 * (a drawing pad, a slider, the remote-control tile, a tile zoomed in full
 * screen): a hold there is part of whatever it does with it. Everything else
 * is `manipulation` (see app/globals.css). Walked only when a hold completes.
 */
function readsFingerItself(target: Element): boolean {
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    if (getComputedStyle(el).touchAction === "none") return true;
  }
  return false;
}

export function installIosLongPress(): () => void {
  let timer = 0;
  let held: { x: number; y: number; target: Element } | null = null;
  // The hold opened something: this finger's lift does nothing else.
  let answered = false;
  let lift: { x: number; y: number; until: number } | null = null;

  const cancel = () => {
    if (timer) window.clearTimeout(timer);
    timer = 0;
    held = null;
  };

  const fire = () => {
    timer = 0;
    const current = held;
    if (!current || !current.target.isConnected) return;
    // A chat message opens its own menu on a hold, a moment sooner (see
    // lib/messageGestures). Raising the event as well would open it twice;
    // the lift still has to be kept off the sheet.
    if (holdAnsweredRecently()) {
      answered = true;
      return;
    }
    if (readsFingerItself(current.target)) return;
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 2,
      clientX: current.x,
      clientY: current.y,
      screenX: current.x,
      screenY: current.y,
    });
    current.target.dispatchEvent(event);
    // Every menu prevents the default as it opens (lib/contextMenu and the
    // hosts of their own); nothing prevented it, nothing opened.
    if (!event.defaultPrevented) return;
    answered = true;
    haptic("confirm");
    trackFeatureEvent(IOS_LONG_PRESS_EVENT, { feature: IOS_LONG_PRESS_FEATURE });
  };

  const onTouchStart = (e: TouchEvent) => {
    cancel();
    answered = false;
    // A second finger is a pinch, not a hold.
    if (e.touches.length !== 1) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target || target.closest(NATIVE_HOLD)) return;
    const touch = e.touches[0];
    held = { x: touch.clientX, y: touch.clientY, target };
    timer = window.setTimeout(fire, HOLD_MS);
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!held) return;
    const touch = e.touches[0];
    if (e.touches.length !== 1 || !touch) {
      cancel();
      return;
    }
    if (Math.abs(touch.clientX - held.x) > TOLERANCE || Math.abs(touch.clientY - held.y) > TOLERANCE) cancel();
  };

  const onTouchEnd = (e: TouchEvent) => {
    const point = held;
    cancel();
    if (!answered) return;
    answered = false;
    // Cancelling the touchend is what keeps WebKit from turning the lift into
    // a click. The click check below is for one that comes anyway.
    if (e.cancelable) e.preventDefault();
    const touch = e.changedTouches[0];
    const x = touch?.clientX ?? point?.x ?? 0;
    const y = touch?.clientY ?? point?.y ?? 0;
    lift = { x, y, until: Date.now() + LIFT_CLICK_MS };
  };

  const onTouchCancel = () => {
    cancel();
    answered = false;
  };

  const onClick = (e: MouseEvent) => {
    const last = lift;
    if (!last) return;
    lift = null;
    // Only the lift's own click: a tap on the menu that just opened, even a
    // quick one, is somewhere else on the screen.
    if (Date.now() > last.until) return;
    if (Math.abs(e.clientX - last.x) > LIFT_CLICK_DISTANCE || Math.abs(e.clientY - last.y) > LIFT_CLICK_DISTANCE) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const passive = { capture: true, passive: true } as const;
  // Not passive: it may have to cancel the lift (see onTouchEnd).
  const active = { capture: true, passive: false } as const;
  document.addEventListener("touchstart", onTouchStart, passive);
  document.addEventListener("touchmove", onTouchMove, passive);
  document.addEventListener("touchend", onTouchEnd, active);
  document.addEventListener("touchcancel", onTouchCancel, passive);
  document.addEventListener("click", onClick, true);
  // A list that scrolls under a still finger (momentum it caught, a thread
  // that grew) is not a hold. Scroll does not bubble, but capture sees it.
  document.addEventListener("scroll", cancel, passive);
  return () => {
    cancel();
    document.removeEventListener("touchstart", onTouchStart, passive);
    document.removeEventListener("touchmove", onTouchMove, passive);
    document.removeEventListener("touchend", onTouchEnd, active);
    document.removeEventListener("touchcancel", onTouchCancel, passive);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("scroll", cancel, passive);
  };
}

/**
 * The hold, for the life of the page, in the iPhone app and only for whoever
 * is in the experiment. Mounted once, in components/CapacitorBridge.
 */
export function useIosLongPress(): void {
  // The feature is limited to the iOS app (its platforms), so nobody else is
  // counted as exposed.
  const { enabled } = useFeature(IOS_LONG_PRESS_FEATURE);
  useEffect(() => {
    if (!enabled || !isIOSApp()) return;
    return installIosLongPress();
  }, [enabled]);
}
