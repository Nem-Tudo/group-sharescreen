import { test } from "node:test";
import assert from "node:assert/strict";
import { drawSwapAge, duringSwap, lateFromOldSocket } from "./earlySwap.ts";

test("the change always comes before the earliest cut seen (50 min)", () => {
  assert.equal(drawSwapAge(() => 0), 36 * 60_000);
  assert.ok(drawSwapAge(() => 0.999999) < 49 * 60_000);
});

test("what is said during the change is held, leaving is not", () => {
  for (const phase of ["asked", "rejoining"] as const) {
    assert.equal(duringSwap("chat", phase), "hold");
    assert.equal(duringSwap("signal", phase), "hold");
    assert.equal(duringSwap("sharing", phase), "hold");
    assert.equal(duringSwap("leave", phase), "send");
  }
});

test("the new socket joins once: the answer to its register does it", () => {
  assert.equal(duringSwap("join", "asked"), "drop");
  assert.equal(duringSwap("join", "rejoining"), "send");
});

test("late news from the old socket: only what is never said again", () => {
  assert.ok(lateFromOldSocket("signal"));
  assert.ok(lateFromOldSocket("dm"));
  assert.ok(lateFromOldSocket("call-incoming"));
  for (const type of ["peer-left", "peer-sharing", "room-state", "chat-message", undefined]) {
    assert.equal(lateFromOldSocket(type), false);
  }
});
