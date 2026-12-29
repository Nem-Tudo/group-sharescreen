/**
 * Which of the API's machines a socket is opened on.
 *
 * The host caps open WebSockets at about 10 thousand per *domain*, not per
 * app: with every API app behind the shared domain, new connections were
 * refused ("Too many open WebSocket connections for this domain") while each
 * app sat at a third of that. Each app's own address has a count of its own,
 * so sockets go straight to them. Plain HTTP stays on the shared domain, where
 * nothing is held open.
 *
 * The addresses are not written here. The API knows its machines and says
 * which they are (GET /socket-hosts), so adding one takes no change to the
 * site: the build carries the list of that moment, for a first visit to have
 * one at once, and every browser keeps the newest it was told.
 *
 * Any machine serves any room, so which one a socket lands on never matters.
 * The next one is never the one just used: if that machine is restarting, the
 * retry already goes elsewhere. Of the others, the ones with more room are
 * likelier: when a machine restarts everybody on it moves at once, and by
 * plain chance half of them would pile onto one that is already full while
 * another has just come back empty.
 */

/** "shared host=address,address", put there by .github/scripts/deploy-site.mjs. */
const BUILT_IN = process.env.NEXT_PUBLIC_SOCKET_HOSTS ?? "";
const STORAGE_KEY = "sharescreen:socketHosts";
const REFRESH_MS = 5 * 60_000;
// After a failure the list may be the reason, so it is asked for sooner.
const REFRESH_FAILING_MS = 30_000;
const FETCH_TIMEOUT_MS = 8_000;
// How full each machine is changes by the second while one restarts, so past
// this the numbers say nothing and any machine is as good as another.
const ROOM_FRESH_MS = 60_000;
// Tabs that drop together ask together; one that keeps dropping need not.
const ASK_AGAIN_MS = 5_000;
// One that says it has room and still does not take people must not be tried
// for ever: from this many failures in a row on, it is back to plain chance.
const CHANCE_AFTER_FAILURES = 2;
// A network that blocks the apps' addresses still gets in through the domain
// the site has always used, from this many failures in a row on.
const SHARED_AFTER_FAILURES = 3;

// Opening the site waits this long for the answer, no more.
const ANSWER_WAIT_MS = 500;
// How long a socket may take to open before a second machine is tried beside
// it. Longer when the API just said the first is up: then it is likely slow
// for everybody, and a second connection from each would only make it worse.
const PATIENCE_MS = 2_000;
const PATIENCE_IF_UP_MS = 4_000;

interface Known {
  /** The shared host this list belongs to. */
  shared: string;
  hosts: string[];
}

let known: Known | null | undefined;
let room: { at: number; by: Map<string, number> } | null = null;
let askedAt = 0;
let asking: Promise<void> | null = null;
let lastHost: string | null = null;

const isHost = (value: unknown): value is string =>
  typeof value === "string" && /^(?=.{4,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value);

/** What an API answered, or null when it is not a list to go by. */
export function readHosts(value: unknown): string[] | null {
  const hosts = (value as { hosts?: unknown } | null)?.hosts;
  if (!Array.isArray(hosts)) return null;
  const good = [...new Set(hosts.filter(isHost))];
  return good.length > 0 ? good : null;
}

/** How many more people each machine takes, or null when the API did not say. */
export function readRoom(value: unknown): Map<string, number> | null {
  const by = (value as { room?: unknown } | null)?.room;
  if (typeof by !== "object" || by === null) return null;
  const good = Object.entries(by).filter(
    (entry): entry is [string, number] => isHost(entry[0]) && Number.isFinite(entry[1]) && entry[1] >= 0
  );
  return good.length > 0 ? new Map(good) : null;
}

export function parseBuiltIn(text: string): Known | null {
  const [shared, list = ""] = text.split("=");
  const hosts = readHosts({ hosts: list.split(",") });
  return shared && hosts ? { shared, hosts } : null;
}

function load(): Known | null {
  if (known !== undefined) return known;
  known = parseBuiltIn(BUILT_IN);
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Known | null;
    const hosts = readHosts(saved);
    if (saved?.shared && hosts) known = { shared: saved.shared, hosts };
    // What another page was told a moment ago serves this one.
    const { at, room: by } = (saved ?? {}) as { at?: unknown; room?: unknown };
    const free = readRoom({ room: by });
    if (hosts && free && !room && typeof at === "number" && at <= Date.now()) room = { at, by: free };
  } catch {
    // No storage, or something else in it: the build's list serves.
  }
  return known;
}

/** Takes a list for `shared`, and the room in each when it came along, for this page and the next ones. */
export function learnHosts(shared: string, hosts: string[], by?: Map<string, number> | null): void {
  known = { shared, hosts };
  if (by !== undefined) room = by && { at: Date.now(), by };
  try {
    const free = room && { at: room.at, room: Object.fromEntries(room.by) };
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...known, ...free }));
  } catch {
    // Only this page will know.
  }
}

/** Asks for the list in the background, for the next connection. Never throws. */
function refresh(shared: string): Promise<void> {
  const mine = ask(shared).finally(() => {
    if (asking === mine) asking = null;
  });
  asking = mine;
  return mine;
}

async function ask(shared: string): Promise<void> {
  askedAt = Date.now();
  try {
    const res = await fetch(`https://${shared}/socket-hosts`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    // An API that cannot tell answers with none, and what is known stays.
    const answer: unknown = res.ok ? await res.json() : null;
    const hosts = readHosts(answer);
    if (!hosts) return;
    learnHosts(shared, hosts, readRoom(answer));
  } catch {
    // The list known so far goes on being used.
  }
}

/**
 * A socket just dropped and another is about to be opened: asks where there is
 * room, for the answer to be in by then. If it is not, the next machine is
 * drawn as if nothing had been asked.
 */
export function socketDropped(configured: string): void {
  if (typeof window === "undefined" || Date.now() - askedAt < ASK_AGAIN_MS) return;
  try {
    const url = new URL(configured);
    if (url.protocol === "wss:") void refresh(url.host);
  } catch {
    // Nowhere to ask.
  }
}

const roomIsFresh = () => room !== null && Date.now() - room.at < ROOM_FRESH_MS;

/**
 * What to wait for before choosing where to open the first socket, or null
 * when there is nothing to wait for. Settles as soon as the API says where
 * there is room, which leaves out a machine that is restarting, and in
 * ANSWER_WAIT_MS at most.
 */
export function roomToCome(configured: string): Promise<void> | null {
  if (typeof window === "undefined" || !configured.startsWith("wss:")) return null;
  const list = load();
  if (roomIsFresh() || !list || list.hosts.length < 2) return null;
  let host: string;
  try {
    host = new URL(configured).host;
  } catch {
    return null;
  }
  if (list.shared !== host) return null;
  // One that was asked and could not tell is not asked again right away.
  if (!asking && Date.now() - askedAt < ASK_AGAIN_MS) return null;
  const answer = asking ?? refresh(host);
  return Promise.race([answer, new Promise<void>((resolve) => setTimeout(resolve, ANSWER_WAIT_MS))]);
}

/** How long to give the socket just drawn before trying a second one. Spread out, for tabs not to do it together. */
export function patienceMs(random: () => number = Math.random): number {
  const up = lastHost !== null && roomIsFresh() && (room?.by.get(lastHost) ?? 0) > 0;
  return (up ? PATIENCE_IF_UP_MS : PATIENCE_MS) * (1 + random() / 2);
}

/** Another machine to try beside the one just drawn, or null when there is none. */
export function pickRivalUrl(configured: string): string | null {
  if (!configured.startsWith("wss:") || !hasOtherHost(lastHost)) return null;
  const url = pickSocketUrl(configured);
  return url === configured ? null : url;
}

/** One of `hosts`, the ones with more room likelier. */
function draw(hosts: string[], failures: number, random: () => number): string {
  const fresh = room && failures < CHANCE_AFTER_FAILURES && roomIsFresh() ? room.by : null;
  // Squared, so a nearly full one gets next to nobody while there is an empty
  // one, and ones about as full as each other still share.
  const weights = hosts.map((host) => (fresh?.get(host) ?? 0) ** 2);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0 && Number.isFinite(total))) return hosts[Math.min(hosts.length - 1, Math.floor(random() * hosts.length))];
  let left = random() * total;
  return hosts.find((_, i) => (left -= weights[i]) < 0) ?? hosts[weights.indexOf(Math.max(...weights))];
}

/** A socket opened on `host`: the next one drawn is another, however this one was reached. */
export function connectedTo(host: string | null): void {
  if (host) lastHost = host;
}

/** Whether there is any machine to go to besides `host`. */
export function hasOtherHost(host: string | null): boolean {
  return load()?.hosts.some((other) => other !== host) ?? false;
}

/** `path` on one of the machines by its own address, for `base` (the shared one). Null when none is known. */
export function pickHttpUrl(base: string, path: string, random: () => number = Math.random): string | null {
  const list = load();
  if (!list || base !== `https://${list.shared}`) return null;
  return `https://${draw(list.hosts, 0, random)}${path}`;
}

/** `configured` on one machine in particular, or null when it is not one of those known. */
export function socketUrlAt(configured: string, host: string): string | null {
  const list = load();
  if (!configured.startsWith("wss:") || !list?.hosts.includes(host)) return null;
  const url = new URL(configured);
  if (list.shared !== url.host) return null;
  url.host = lastHost = host;
  return url.toString();
}

/**
 * `configured` (the shared address) with its host swapped for one of the
 * apps'. Returned untouched when nothing is known of apps behind it, so local
 * and test setups keep their single server.
 *
 * @param failures attempts in a row that did not open, 0 for a first try
 */
export function pickSocketUrl(configured: string, failures = 0, random: () => number = Math.random): string {
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return configured;
  }
  // Without TLS it is a development server, which is the only machine there is.
  if (url.protocol !== "wss:") return configured;
  if (typeof window !== "undefined" && Date.now() - askedAt > (failures > 0 ? REFRESH_FAILING_MS : REFRESH_MS)) {
    void refresh(url.host);
  }
  const list = load();
  if (!list || list.shared !== url.host) return configured;
  // Half the tries from there on, so a full shared domain cannot trap somebody
  // whose apps' addresses work again. Drawn rather than alternated: callers cap
  // their count, and a capped count would always give the same answer.
  if (failures >= SHARED_AFTER_FAILURES && random() < 0.5) return configured;
  const others = list.hosts.filter((host) => host !== lastHost);
  const from = others.length > 0 ? others : list.hosts;
  lastHost = draw(from, failures, random);
  url.host = lastHost;
  return url.toString();
}
