"use client";

import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

/**
 * False during the render that hydrates the server's HTML, true from then on
 * (and at once for anything mounted later, after a client navigation).
 *
 * For what only the browser knows, such as the guest name kept in
 * localStorage: drawn in that first render, it does not match the HTML the
 * server sent, and React throws the server's HTML away and draws the whole
 * page again, which on a phone is a visible stall on every full load. Gate it
 * on this and it appears a tick later instead.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}
