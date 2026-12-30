import assert from "node:assert/strict";
import { test } from "node:test";
import { decideRoomShell, type RoomShellFacts } from "./roomShellRule.ts";

const guest: RoomShellFacts = {
  fits: true,
  switchedOff: false,
  account: false,
  accountPending: false,
  hasGroups: null,
  featureReady: true,
  everyone: false,
  remembered: false,
};
const nogroups: RoomShellFacts = { ...guest, account: true, hasGroups: false };
const member: RoomShellFacts = { ...guest, account: true, hasGroups: true };

test("without the variant, only somebody with groups gets the frame", () => {
  assert.deepEqual(decideRoomShell(guest), { on: false, settled: true, eligible: false, audience: "guest" });
  assert.deepEqual(decideRoomShell(nogroups), { on: false, settled: true, eligible: false, audience: "nogroups" });
  assert.deepEqual(decideRoomShell(member), { on: true, settled: true, eligible: true, audience: "member" });
});

test("the variant gives it to guests and to accounts with no group", () => {
  for (const facts of [guest, nogroups, member]) {
    const answer = decideRoomShell({ ...facts, everyone: true });
    assert.equal(answer.on, true);
    assert.equal(answer.eligible, true);
  }
});

test("a member never waits for the experiment", () => {
  assert.equal(decideRoomShell({ ...member, featureReady: false }).on, true);
});

test("while anything is unknown, last time's answer stands in and is not remembered again", () => {
  const unknown: RoomShellFacts[] = [
    { ...guest, accountPending: true },
    { ...guest, featureReady: false },
    { ...nogroups, hasGroups: null },
    { ...nogroups, featureReady: false },
  ];
  for (const facts of unknown) {
    for (const remembered of [true, false]) {
      assert.deepEqual(decideRoomShell({ ...facts, remembered }), {
        on: remembered,
        settled: false,
        eligible: false,
        audience: null,
      });
    }
  }
});

test("switched off keeps the switch within reach and draws nothing", () => {
  const answer = decideRoomShell({ ...guest, everyone: true, switchedOff: true, remembered: true });
  assert.deepEqual(answer, { on: false, settled: false, eligible: true, audience: "guest" });
  assert.equal(decideRoomShell({ ...guest, accountPending: true, switchedOff: true, remembered: true }).on, false);
});

test("a page or a screen the frame is not for gets nothing", () => {
  assert.deepEqual(decideRoomShell({ ...member, fits: false, everyone: true, remembered: true }), {
    on: false,
    settled: false,
    eligible: false,
    audience: null,
  });
});
