// node --import ./lib/ts-resolve.mjs --experimental-strip-types lib/pageHidden.test.mts
//
// When the page counts as out of sight. Getting it wrong stops videos in front of
// somebody, so the page having focus overrules whatever the desktop shell last said.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

let shell: (background: boolean) => void = () => {};
const target = () => {
  const handlers = new Map<string, Set<() => void>>();
  return {
    addEventListener: (type: string, fn: () => void) => {
      handlers.set(type, (handlers.get(type) ?? new Set()).add(fn));
    },
    removeEventListener: (type: string, fn: () => void) => handlers.get(type)?.delete(fn),
    fire: (type: string) => handlers.get(type)?.forEach((fn) => fn()),
  };
};
const win = target();
Object.assign(globalThis, {
  window: win,
  document: { ...target(), visibilityState: "visible" },
  __bridge: { onWindowBackground: (fn: (background: boolean) => void) => ((shell = fn), () => {}) },
});

registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub: Record<string, string> = {
      "./desktop": "export const getDesktopBridge = () => globalThis.__bridge;",
      "./features": "export const trackFeatureEvent = () => {}; export const useFeature = () => ({});",
    };
    if (stub[specifier]) {
      return { url: `data:text/javascript,${encodeURIComponent(stub[specifier])}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { isPageHidden, onPageHiddenChange } = await import("./pageHidden.ts");
const { createCoverJudge, COVER_AGAIN_AFTER_MS, COVER_WRONG_AFTER_MS } = await import("./desktopCover.ts");

test("minimised and back, as the shell reports it", () => {
  assert.equal(isPageHidden(), false);
  shell(true);
  assert.equal(isPageHidden(), true);
  shell(false);
  assert.equal(isPageHidden(), false);
});

test("a shell that never says the window came back does not leave it hidden", () => {
  let changes = 0;
  const off = onPageHiddenChange(() => (changes += 1));
  shell(true);
  win.fire("focus");
  assert.equal(isPageHidden(), false);
  assert.equal(changes, 2);
  // And the next minimise still counts.
  shell(true);
  assert.equal(isPageHidden(), true);
  shell(false);
  off();
});

function judge(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const state = { covered: false, wrong: 0, focus: false };
  const j = createCoverJudge({
    apply: (covered) => (state.covered = covered),
    onWrong: () => (state.wrong += 1),
    hasFocus: () => state.focus,
  });
  return { j, state };
}

test("covered by a game, then back with Alt+Tab: seen at once, not at the shell's next look", (t) => {
  const { j, state } = judge(t);
  j.shell(true);
  assert.equal(state.covered, true);
  j.focused();
  assert.equal(state.covered, false);
  t.mock.timers.tick(1000);
  j.shell(false);
  t.mock.timers.tick(COVER_WRONG_AFTER_MS * 2);
  assert.deepEqual([state.covered, state.wrong], [false, 0]);
});

test("a glance shorter than the shell's look goes back to covered", (t) => {
  const { j, state } = judge(t);
  j.shell(true);
  j.focused();
  t.mock.timers.tick(500);
  j.blurred();
  assert.equal(state.covered, false);
  t.mock.timers.tick(COVER_AGAIN_AFTER_MS);
  assert.deepEqual([state.covered, state.wrong], [true, 0]);
});

test("called covered while in use: counted once, and not believed until the shell changes its mind", (t) => {
  const { j, state } = judge(t);
  state.focus = true;
  j.shell(true);
  assert.equal(state.covered, false);
  t.mock.timers.tick(COVER_WRONG_AFTER_MS);
  assert.equal(state.wrong, 1);
  j.blurred();
  t.mock.timers.tick(COVER_AGAIN_AFTER_MS * 2);
  j.focused();
  t.mock.timers.tick(COVER_WRONG_AFTER_MS * 2);
  assert.deepEqual([state.covered, state.wrong], [false, 1]);
  j.shell(false);
  state.focus = false;
  j.shell(true);
  assert.equal(state.covered, true);
});
