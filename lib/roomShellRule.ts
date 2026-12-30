// Who gets the group shell's frame around an ordinary room's page (and the
// site's other pages it may frame) — the answer alone, apart from the hook
// that gathers the facts (useRoomShell in lib/roomShell), so it can be tested.

/** Who is looking: somebody with groups, an account with none, or no account. */
export type RoomShellAudience = "member" | "nogroups" | "guest";

export interface RoomShellFacts {
  /** A page the frame is for, on a screen wide enough for it. */
  fits: boolean;
  /** Switched off in the room's "⋯" on this browser. */
  switchedOff: boolean;
  /** Signed in and known. */
  account: boolean;
  /** An account is on its way: there is a token, and no answer yet. */
  accountPending: boolean;
  /** Whether the account has any group. Null while unknown. */
  hasGroups: boolean | null;
  /** The experiment's answer for this person is in (never before the account's). */
  featureReady: boolean;
  /** The variant "everyone": the frame for guests and for accounts with no group too. */
  everyone: boolean;
  /** Whether the frame was drawn last time on this browser. */
  remembered: boolean;
}

export interface RoomShellAnswer {
  on: boolean;
  /** `on` is the final answer, worth remembering, and not the remembered one standing in. */
  settled: boolean;
  /** The frame is for this person: they get the switch. */
  eligible: boolean;
  /** Null until known, or where the frame does not fit. */
  audience: RoomShellAudience | null;
}

export function decideRoomShell(facts: RoomShellFacts): RoomShellAnswer {
  const { fits, switchedOff, account, accountPending, hasGroups, featureReady, everyone, remembered } = facts;
  if (!fits) return { on: false, settled: false, eligible: false, audience: null };

  // Still being learned: last time's answer stands in, so the page does not
  // open one way and move a beat later.
  const waiting = accountPending || (account && hasGroups === null) || (hasGroups !== true && !featureReady);
  if (waiting) return { on: remembered && !switchedOff, settled: false, eligible: false, audience: null };

  const audience: RoomShellAudience = !account ? "guest" : hasGroups ? "member" : "nogroups";
  const eligible = audience === "member" || everyone;
  // Switched off is a choice of its own, not an answer about who this is.
  if (switchedOff) return { on: false, settled: false, eligible, audience };
  return { on: eligible, settled: true, eligible, audience };
}
