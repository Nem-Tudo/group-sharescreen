// node --import ./lib/ts-resolve.mjs --experimental-strip-types --test lib/appReminderPlan.test.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DAY_MS,
  EMPTY_REMINDER,
  HAVE_DAYS,
  afterClick,
  afterHave,
  afterLater,
  afterShow,
  parseReminder,
  pickTopic,
  reminderDue,
  reminderKind,
  type ReminderState,
  type ReminderTopic,
} from "./appReminderPlan";

const NOW = 1_800_000_000_000;
const days = (state: ReminderState, from = NOW) => (state.nextAt - from) / DAY_MS;

test("waving it away spaces it out, and it never stops coming back", () => {
  let state = EMPTY_REMINDER;
  const waits: number[] = [];
  for (let i = 0; i < 6; i++) {
    state = afterLater(afterShow(state, "window", NOW), NOW);
    waits.push(days(state));
  }
  assert.deepEqual(waits, [3, 7, 14, 30, 30, 30]);
});

test("left alone it also spaces out, and an answer starts that count over", () => {
  let state = EMPTY_REMINDER;
  const waits: number[] = [];
  for (let i = 0; i < 5; i++) {
    state = afterShow(state, "window", NOW);
    waits.push(days(state));
  }
  assert.deepEqual(waits, [1, 2, 4, 7, 7]);
  assert.equal(days(afterShow(afterLater(state, NOW), "window", NOW)), 1);
});

test("downloading and already having it wait longer", () => {
  assert.equal(days(afterClick(EMPTY_REMINDER, NOW)), 14);
  assert.equal(days(afterHave(EMPTY_REMINDER, NOW)), HAVE_DAYS);
});

test("due: first time, on the date, and when the clock was wrong", () => {
  assert.ok(reminderDue(EMPTY_REMINDER, NOW));
  const later = afterLater(EMPTY_REMINDER, NOW);
  assert.ok(!reminderDue(later, NOW + 2 * DAY_MS));
  assert.ok(reminderDue(later, NOW + 3 * DAY_MS));
  assert.ok(!reminderDue(afterHave(EMPTY_REMINDER, NOW), NOW));
  assert.ok(reminderDue({ ...EMPTY_REMINDER, nextAt: NOW + 400 * DAY_MS }, NOW));
});

test("every advantage is told before one repeats, and never twice in a row", () => {
  for (const [os, total] of [["win", 4], ["mac", 2], ["linux", 2], ["android", 3], ["ios", 3]] as const) {
    let state = EMPTY_REMINDER;
    const told: ReminderTopic[] = [];
    for (let i = 0; i < total * 2; i++) {
      const at = NOW + i * DAY_MS;
      const topic = pickTopic(os, state, at);
      told.push(topic);
      state = afterShow(state, topic, at);
    }
    assert.equal(new Set(told.slice(0, total)).size, total, os);
    assert.deepEqual(told.slice(total), told.slice(0, total), os);
  }
});

test("what the person just did decides which one comes first", () => {
  assert.equal(pickTopic("win", { ...EMPTY_REMINDER, shareAt: NOW - DAY_MS, callAt: NOW - DAY_MS }, NOW), "sound");
  assert.equal(pickTopic("win", { ...EMPTY_REMINDER, callAt: NOW - DAY_MS }, NOW), "shortcuts");
  assert.equal(pickTopic("android", { ...EMPTY_REMINDER, callAt: NOW - DAY_MS }, NOW), "background");
  assert.equal(pickTopic("android", { ...EMPTY_REMINDER, callAt: NOW - 20 * DAY_MS }, NOW), "screen");
});

test("only Windows is promised what only Windows does", () => {
  const all = (os: "mac" | "linux" | "ios") => {
    let state = { ...EMPTY_REMINDER, shareAt: NOW, callAt: NOW };
    const told = new Set<ReminderTopic>();
    for (let i = 0; i < 8; i++) {
      const topic = pickTopic(os, state, NOW + i);
      told.add(topic);
      state = afterShow(state, topic, NOW + i);
    }
    return told;
  };
  for (const os of ["mac", "linux"] as const) {
    assert.ok(!all(os).has("sound"));
    assert.ok(!all(os).has("echo"));
  }
  assert.ok(!all("ios").has("background"));
});

test("who gets which reminder", () => {
  const base = { os: "win" as const, state: EMPTY_REMINDER, seenInAppAt: null, asksAtTheDoor: false, now: NOW };
  assert.equal(reminderKind(base), "download");
  assert.equal(reminderKind({ ...base, seenInAppAt: NOW - DAY_MS }), "open");
  assert.equal(reminderKind({ ...base, seenInAppAt: NOW - 90 * DAY_MS }), "download");
  assert.equal(reminderKind({ ...base, asksAtTheDoor: true }), null);
  assert.equal(reminderKind({ ...base, os: "android", seenInAppAt: NOW - DAY_MS }), null);
  // The door is a computer's: it says nothing about a phone.
  assert.equal(reminderKind({ ...base, os: "ios", asksAtTheDoor: true }), "download");
});

test("storage: round trip, and nonsense reads as a fresh start", () => {
  const state = afterLater(afterShow({ ...EMPTY_REMINDER, shareAt: NOW }, "sound", NOW), NOW);
  assert.deepEqual(parseReminder(JSON.stringify(state)), state);
  for (const raw of [null, "", "{", "null", "3", '"x"']) assert.deepEqual(parseReminder(raw), EMPTY_REMINDER);
  assert.equal(parseReminder('{"nextAt":"soon","dismissals":-2}').nextAt, 0);
});
