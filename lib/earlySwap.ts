/**
 * Changing the signaling socket for a new one before the host cuts it.
 *
 * Square closes every WebSocket at 50 to 65 minutes old (measured 2026-12-30).
 * Coming back takes about a second and a half, during which nothing this
 * client says reaches the room. So, some time before, a second socket is
 * opened beside the one in use, and takes over once it is ready.
 *
 * There are never two of the same person: the new socket is nobody until its
 * "register", and answering that is the very step in which the API takes the
 * old one out (detachSession). What this client says between asking for that
 * and being back in the room is held, and goes out right after.
 *
 * The steps are in lib/signalingClient.ts; this is what can be decided apart.
 */

/** Drawn per socket between the two, so that people who connected together (a deploy) do not move together. */
const SWAP_AGE_MIN_MS = 36 * 60_000;
const SWAP_AGE_MAX_MS = 48 * 60_000;
export const SWAP_CHECK_MS = 30_000;
/** After one that did not work, how long to leave it alone. The old socket is still fine. */
export const SWAP_RETRY_MS = 3 * 60_000;
/** From starting to open the new socket until its "registered". */
export const SWAP_TIMEOUT_MS = 8_000;
/** How long to wait for the old socket to confirm it delivered what was said on it. */
export const SWAP_DRAIN_MS = 1_500;
/** From "registered" until the room answers, after which what was held goes anyway. */
export const SWAP_REJOIN_TIMEOUT_MS = 6_000;
/** The API may still finish a change this client gave up on, and close the old socket for it. */
export const SWAP_LATE_MS = 30_000;
export const SWAP_HELD_MAX = 300;

export const EARLY_SWAP_FEATURE = "early-reconnect";
export const EARLY_SWAP_EVENTS = {
  /** A change that worked; the value is how long messages were held, in ms. */
  done: "early_swap_done",
  failed: "early_swap_failed",
  /** The connection dropped in a room, for whatever reason. */
  dropped: "room_socket_drop",
  /** How long it took to be back in the room after a drop, in ms. */
  back: "room_socket_back_ms",
} as const;

export function drawSwapAge(random: () => number = Math.random): number {
  return SWAP_AGE_MIN_MS + random() * (SWAP_AGE_MAX_MS - SWAP_AGE_MIN_MS);
}

/** "asked": the new socket's "register" went out. "rejoining": it is the one in use, not yet back in the room. */
export type SwapPhase = "asked" | "rejoining";

export function duringSwap(type: unknown, phase: SwapPhase): "send" | "hold" | "drop" {
  // Leaving cannot wait: the page may be closing.
  if (type === "leave" || type === "time-sync") return "send";
  if (phase === "rejoining" && (type === "join" || type === "register")) return "send";
  // The answer to the register joins the room wanted by then.
  if (type === "join") return "drop";
  return "hold";
}

/**
 * What still counts when it arrives on the old socket after the change: what
 * was sent to this person and nobody will say again. The state of the room
 * and of the groups is read whole on the new one, and older news about it
 * would undo that.
 */
export function lateFromOldSocket(type: unknown): boolean {
  return type === "signal" || type === "dm" || (typeof type === "string" && /^(dm|call)-/.test(type));
}
