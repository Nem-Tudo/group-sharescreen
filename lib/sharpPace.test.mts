import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseSharp, SHARP_TAKE_WAIT_MS } from "./sendAdaptation";
import { SharpPace } from "./sharpPace";

// Small and repeatable: the same noise for both sides of every comparison.
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

interface Run {
  changes: number;
  /** Share of the time in the costly codec. */
  held: number;
}

// `viewers` connections for an hour, a reading every 2 s that wanders around `link(t)`.
function run(steady: boolean, viewers: number, cores: number, link: (t: number) => number, seed = 1, swing = 0.25): Run {
  const next = random(seed);
  const peers = Array.from({ length: viewers }, (_, i) => ({
    key: String(i),
    holding: false,
    drift: 0,
    changedAt: -Infinity,
    pace: new SharpPace(),
    changes: -1,
  }));
  let held = 0;
  let steps = 0;
  for (let t = 0; t < 3_600_000; t += 2000) {
    const candidates = peers.map((p) => {
      p.drift = p.drift * 0.8 + (next() - 0.5) * 2 * swing;
      const kbps = link(t) * Math.exp(p.drift);
      p.pace.read(kbps, t);
      return {
        key: p.key,
        profile: "balanced" as const,
        height: 1080,
        fps: 30,
        holding: p.holding,
        mayTake: steady ? p.pace.mayTake(t) : t - p.changedAt >= SHARP_TAKE_WAIT_MS,
        availableKbps: steady ? p.pace.estimate(p.holding, t) : kbps,
      };
    });
    const chosen = chooseSharp(candidates, cores);
    for (const p of peers) {
      const sharp = chosen.has(p.key);
      if (sharp !== p.holding) {
        p.holding = sharp;
        p.changedAt = t;
        p.changes += 1;
        p.pace.changed(sharp, t);
      }
      if (sharp) held += 1;
      steps += 1;
    }
  }
  return { changes: peers.reduce((n, p) => n + Math.max(0, p.changes), 0) / viewers, held: held / steps };
}

if (process.env.SHOW) {
  for (const [viewers, cores] of [[1, 4], [2, 8], [3, 12], [3, 16]] as const)
    for (const kbps of [3000, 5000, 6000, 7000, 8000, 12000])
      console.log(viewers, cores, kbps, "before", run(false, viewers, cores, () => kbps), "after", run(true, viewers, cores, () => kbps));
}

test("a link near the threshold stops changing codec with every swing", () => {
  for (const kbps of [6000, 7000, 8000]) {
    const before = run(false, 1, 4, () => kbps);
    const after = run(true, 1, 4, () => kbps);
    assert.ok(before.changes > 20, `${kbps}: ${before.changes} before`);
    assert.ok(after.changes < before.changes / 4, `${kbps}: ${after.changes} after, ${before.changes} before`);
  }
});

test("a link that is short has the costly codec as much as before, and one with bits to spare as little", () => {
  assert.ok(run(true, 1, 4, () => 3000).held > 0.98);
  assert.ok(run(true, 1, 4, () => 20_000).held < 0.02);
});

test("a link that really changes is followed", () => {
  const pace = new SharpPace();
  for (let t = 0; t <= 60_000; t += 2000) pace.read(12_000, t);
  assert.equal(pace.estimate(false, 60_000), 12_000);
  for (let t = 62_000; t <= 76_000; t += 2000) pace.read(2000, t);
  assert.equal(pace.estimate(false, 76_000), 2000);
  for (let t = 78_000; t <= 100_000; t += 2000) pace.read(12_000, t);
  assert.equal(pace.estimate(true, 100_000), 2000);
  for (let t = 102_000; t <= 110_000; t += 2000) pace.read(12_000, t);
  assert.equal(pace.estimate(true, 110_000), 12_000);
});

test("losing it soon after taking it makes the next wait longer, and keeping it a while resets that", () => {
  const pace = new SharpPace();
  assert.ok(pace.mayTake(0));
  pace.changed(true, 0);
  pace.changed(false, 20_000);
  assert.ok(!pace.mayTake(20_000 + 29_000));
  assert.ok(pace.mayTake(20_000 + 30_000));
  pace.changed(true, 50_000);
  pace.changed(false, 60_000);
  assert.ok(!pace.mayTake(60_000 + 59_000));
  assert.ok(pace.mayTake(60_000 + 60_000));
  pace.changed(true, 200_000);
  pace.changed(false, 500_000);
  assert.ok(pace.mayTake(500_000 + 15_000));
});

test("no reading is no estimate", () => {
  const pace = new SharpPace();
  pace.read(0, 0);
  assert.equal(pace.estimate(true, 0), 0);
  assert.equal(pace.estimate(false, 0), 0);
});
