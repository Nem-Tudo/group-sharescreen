import { trackFeatureEvent } from "./features";
import { signalingClient } from "./signalingClient";

// Seeing which of the API's machines ("nodes") this tab is on, and leaving it
// for another. Nothing in a call depends on which one it is: the video goes
// straight between people, and any node serves any room.

export const NODE_SWITCH_FEATURE = "node-switch";

const GIVE_UP_MS = 20_000;
let switching: Promise<void> | null = null;

/** Moves to another node, drawn like any reconnection. Settles once there, or once it has given up. */
export function switchNode(from: "stats" | "settings"): Promise<void> {
  switching ??= run(from).finally(() => {
    switching = null;
  });
  return switching;
}

async function run(from: string): Promise<void> {
  const before = signalingClient.state.node;
  const startedAt = performance.now();
  if (!before || !signalingClient.switchNode()) return;
  const event = (name: string, value?: number) =>
    trackFeatureEvent(name, { feature: NODE_SWITCH_FEATURE, value, tags: { from } });
  event("node_switch_click");
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(done, GIVE_UP_MS);
    // Every welcome brings a new object, whichever node it is from.
    const unsubscribe = signalingClient.subscribe(() => {
      if (signalingClient.state.node !== before) done();
    });
  });
  const after = signalingClient.state.node;
  if (after && after !== before && after.address !== before.address) {
    event("node_switch_ok", Math.round(performance.now() - startedAt));
  } else event("node_switch_fail");
}
