import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { watchWakeGap, WAKE_GAP_MS } from "./wakeGap.ts";

const g = globalThis as Record<string, unknown>;

describe("watchWakeGap", () => {
  let doc: { visibilityState: string };
  let stop: () => void;
  let skew = 0;

  beforeEach(() => {
    mock.timers.enable({ apis: ["setInterval"] });
    skew = 0;
    mock.method(Date, "now", () => 1_000_000 + skew);
    doc = { visibilityState: "visible" };
    g.document = doc;
  });
  afterEach(() => {
    stop?.();
    mock.timers.reset();
    mock.restoreAll();
    delete g.document;
  });

  it("fires when the clock jumps while visible", () => {
    let n = 0;
    stop = watchWakeGap(() => n++);
    mock.timers.tick(1000);
    assert.equal(n, 0);
    skew = WAKE_GAP_MS + 1;
    mock.timers.tick(1000);
    assert.equal(n, 1);
  });

  it("ignores the throttled-timer gap of a hidden tab", () => {
    let n = 0;
    stop = watchWakeGap(() => n++);
    doc.visibilityState = "hidden";
    skew = 60_000;
    mock.timers.tick(1000);
    assert.equal(n, 0);
  });
});
