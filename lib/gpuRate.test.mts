import assert from "node:assert/strict";
import { test } from "node:test";
import { NativeRate, type LinkReading } from "./nativeVideoFrames";

const link = (kbps: number | null, more: Partial<LinkReading> = {}): LinkReading => ({
  kbps,
  upMs: 60_000,
  queueMs: 0,
  ...more,
});

/** One reading a second from `from` for `seconds`; returns every command with when it went. */
function feed(rate: NativeRate, from: number, seconds: number, links: LinkReading[], ceiling = 6000) {
  const sent: Array<[number, number]> = [];
  for (let s = 0; s < seconds; s += 1) {
    const command = rate.step(ceiling, links, from + s * 1000);
    if (command !== null) sent.push([s, command]);
  }
  return sent;
}

test("a big fall is followed on the first reading that shows it", () => {
  const rate = new NativeRate(6000);
  assert.deepEqual(feed(rate, 0, 20, [link(9000)]), []);
  assert.deepEqual(feed(rate, 20_000, 1, [link(1500)]), [[0, 1275]]);
});

test("the estimator swinging as it probes changes nothing", () => {
  const rate = new NativeRate(4000);
  let commands = 0;
  for (let s = 0; s < 60; s += 1) {
    if (rate.step(6000, [link(4700 * (s % 2 ? 1.08 : 0.92))], s * 1000) !== null) commands += 1;
  }
  assert.equal(commands, 0);
});

test("a viewer who just connected does not bring everybody down while their estimate climbs", () => {
  const rate = new NativeRate(6000);
  assert.deepEqual(feed(rate, 0, 5, [link(9000), link(300, { upMs: 1000 })]), []);
});

test("unless a queue is already building up for them", () => {
  const rate = new NativeRate(6000);
  assert.deepEqual(feed(rate, 0, 1, [link(9000), link(2000, { upMs: 1000, queueMs: 600 })]), [[0, 1190]]);
});

test("a queue is let drain even on a rate the estimate allows", () => {
  const rate = new NativeRate(1700);
  assert.deepEqual(feed(rate, 0, 5, [link(2000)]), []);
  const [first] = feed(rate, 5000, 1, [link(2000, { queueMs: 900 })]);
  assert.deepEqual(first, [0, 1190]);
});

test("a share that started low climbs every few seconds, and slowly after a fall", () => {
  const low = new NativeRate(1500);
  low.step(6000, [link(1800)], 0);
  const climbing = feed(low, 1000, 30, [link(9000)]);
  // The last step under a fifth is not worth a keyframe.
  assert.ok(low.currentKbps >= 5000);
  assert.ok(climbing[climbing.length - 1][0] <= 15, JSON.stringify(climbing));

  const fell = new NativeRate(6000);
  feed(fell, 0, 5, [link(9000)]);
  feed(fell, 5000, 1, [link(1500)]);
  const after = feed(fell, 6000, 30, [link(9000)]);
  assert.ok(after[0][0] >= 7, JSON.stringify(after));
});

test("a ceiling moved down applies at once, and nothing goes past it", () => {
  const rate = new NativeRate(6000);
  feed(rate, 0, 5, [link(20_000)]);
  assert.deepEqual(feed(rate, 5000, 1, [link(20_000)], 3000), [[0, 3000]]);
  feed(rate, 6000, 60, [link(20_000)], 3000);
  assert.ok(rate.currentKbps <= 3000);
});

test("nobody measured yet leaves the rate alone", () => {
  const rate = new NativeRate(6000);
  assert.deepEqual(feed(rate, 0, 10, []), []);
  assert.deepEqual(feed(rate, 10_000, 10, [link(null)]), []);
});
