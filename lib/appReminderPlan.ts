// When the app is offered again, and what is said — the pure half of
// lib/appReminder.ts, apart so it can be tested without a browser.
//
// The old prompt was asked once: one ✕ and the app was never mentioned to that
// person again, which is why so many of them do not know it exists. This one
// always comes back, but further apart each time it is waved away, and never
// with the same sentence twice in a row.

/** The app this machine would install. */
export type AppOs = "win" | "mac" | "linux" | "android" | "ios";

/** One advantage of the app. Each reminder is about exactly one. */
export type ReminderTopic = "sound" | "echo" | "shortcuts" | "window" | "screen" | "background" | "calls" | "home";

export interface ReminderState {
  /** Not before this (epoch ms). 0 = now. */
  nextAt: number;
  /** Times it was waved away. */
  dismissals: number;
  /** Times it appeared since the last answer, with nobody touching it. */
  ignored: number;
  /** Times it appeared, ever. */
  shows: number;
  /** When each topic was last shown. */
  topics: Partial<Record<ReminderTopic, number>>;
  /** Last time this browser stopped sharing a screen / was in a room. */
  shareAt: number;
  callAt: number;
}

export const EMPTY_REMINDER: ReminderState = {
  nextAt: 0,
  dismissals: 0,
  ignored: 0,
  shows: 0,
  topics: {},
  shareAt: 0,
  callAt: 0,
};

export const DAY_MS = 24 * 60 * 60 * 1000;
/** After the 1st, 2nd, 3rd… "agora não". The last one repeats for good. */
export const LATER_DAYS = [3, 7, 14, 30];
/** After appearing and being neither answered nor closed. */
export const IGNORED_DAYS = [1, 2, 4, 7];
/** They went to download it: time to install it and start using it. */
export const CLICKED_DAYS = 14;
/** How long "já tenho", or having been seen in the app, keeps it quiet. */
export const HAVE_DAYS = 60;

const TOPICS_BY_OS: Record<AppOs, readonly ReminderTopic[]> = {
  // Choosing the sounds and leaving Go Live out of them are Windows-only.
  win: ["shortcuts", "sound", "echo", "window"],
  mac: ["shortcuts", "window"],
  linux: ["shortcuts", "window"],
  // "background" is the call going on with the app off the screen: Android's
  // foreground service. The iPhone's is still an experiment, so not promised.
  android: ["screen", "background", "calls"],
  ios: ["screen", "calls", "home"],
};

/** What each topic is an answer to, for people who did that lately. */
const TOPIC_USE: Partial<Record<ReminderTopic, "shareAt" | "callAt">> = {
  sound: "shareAt",
  echo: "shareAt",
  shortcuts: "callAt",
  background: "callAt",
};
const RECENT_USE_MS = 14 * DAY_MS;

const step = (days: readonly number[], index: number) => days[Math.min(index, days.length - 1)]! * DAY_MS;

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** What is in storage, whatever is in storage. */
export function parseReminder(raw: string | null): ReminderState {
  try {
    const value = JSON.parse(raw ?? "null") as Partial<ReminderState> | null;
    if (!value || typeof value !== "object") return EMPTY_REMINDER;
    const topics: ReminderState["topics"] = {};
    for (const [topic, at] of Object.entries(value.topics ?? {})) topics[topic as ReminderTopic] = count(at);
    return {
      nextAt: count(value.nextAt),
      dismissals: count(value.dismissals),
      ignored: count(value.ignored),
      shows: count(value.shows),
      topics,
      shareAt: count(value.shareAt),
      callAt: count(value.callAt),
    };
  } catch {
    return EMPTY_REMINDER;
  }
}

/** Whether enough time has passed. A date beyond any wait is a clock that was wrong. */
export function reminderDue(state: ReminderState, now: number): boolean {
  return now >= state.nextAt || state.nextAt - now > HAVE_DAYS * DAY_MS;
}

/**
 * The next advantage to talk about: the one not told for longest and, among
 * those never told, first the ones about something this person has just done.
 */
export function pickTopic(os: AppOs, state: ReminderState, now: number): ReminderTopic {
  const relevant = (topic: ReminderTopic) => {
    const use = TOPIC_USE[topic];
    return use && state[use] > 0 && now - state[use] < RECENT_USE_MS ? (use === "shareAt" ? 2 : 1) : 0;
  };
  return [...TOPICS_BY_OS[os]].sort(
    (a, b) => (state.topics[a] ?? 0) - (state.topics[b] ?? 0) || relevant(b) - relevant(a)
  )[0]!;
}

/**
 * "download" for whoever does not seem to have the app, "open" for whoever has
 * been in it lately but is in the browser, null for nothing to say.
 */
export function reminderKind(input: {
  os: AppOs;
  state: ReminderState;
  /** When this account was last in the app for this kind of machine. */
  seenInAppAt: number | null;
  /** This browser already asks before opening a room (RoomAppGate). */
  asksAtTheDoor: boolean;
  now: number;
}): "download" | "open" | null {
  const phone = input.os === "android" || input.os === "ios";
  if (!phone && input.asksAtTheDoor) return null;
  const inApp = input.seenInAppAt !== null && input.now - input.seenInAppAt < HAVE_DAYS * DAY_MS;
  // A phone opens the site's links in the app by itself.
  if (inApp) return phone ? null : "open";
  return "download";
}

/** It appeared. Counted as ignored until somebody answers. */
export function afterShow(state: ReminderState, topic: ReminderTopic | null, now: number): ReminderState {
  return {
    ...state,
    shows: state.shows + 1,
    ignored: state.ignored + 1,
    nextAt: now + step(IGNORED_DAYS, state.ignored),
    topics: topic ? { ...state.topics, [topic]: now } : state.topics,
  };
}

export function afterLater(state: ReminderState, now: number): ReminderState {
  return {
    ...state,
    ignored: 0,
    dismissals: state.dismissals + 1,
    nextAt: now + step(LATER_DAYS, state.dismissals),
  };
}

export function afterClick(state: ReminderState, now: number): ReminderState {
  return { ...state, ignored: 0, nextAt: now + CLICKED_DAYS * DAY_MS };
}

export function afterHave(state: ReminderState, now: number): ReminderState {
  return { ...state, ignored: 0, nextAt: now + HAVE_DAYS * DAY_MS };
}
