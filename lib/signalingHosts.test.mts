import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  connectedTo,
  hasOtherHost,
  learnHosts,
  parseBuiltIn,
  patienceMs,
  pickRivalUrl,
  pickSocketUrl,
  readHosts,
  readRoom,
  roomToCome,
  socketDropped,
  socketUrlAt,
} from "./signalingHosts.ts";

const SHARED = "wss://api.example.com/ws";
const APPS = ["um.example.app", "dois.example.app", "tres.example.app", "quatro.example.app"];
const host = (url: string) => new URL(url).host;

beforeEach(() => learnHosts("api.example.com", APPS));

test("sockets are spread over every app there is, never the shared domain", () => {
  for (const apps of [APPS.slice(0, 2), APPS, [...APPS, "cinco.example.app"]]) {
    learnHosts("api.example.com", apps);
    const seen = new Map<string, number>();
    for (let i = 0; i < 1000 * apps.length; i++) {
      const h = host(pickSocketUrl(SHARED));
      seen.set(h, (seen.get(h) ?? 0) + 1);
    }
    assert.deepEqual([...seen.keys()].sort(), [...apps].sort());
    for (const [h, n] of seen) assert.ok(n > 800 && n < 1200, `${h}: ${n}`);
  }
});

test("a retry never goes to the machine just tried", () => {
  let last = host(pickSocketUrl(SHARED));
  for (let i = 0; i < 500; i++) {
    const next = host(pickSocketUrl(SHARED, 1));
    assert.notEqual(next, last);
    last = next;
  }
});

test("switching leaves the machine the API said it was, however it was reached", () => {
  for (let i = 0; i < 200; i++) {
    pickSocketUrl(SHARED);
    connectedTo("dois.example.app");
    assert.notEqual(host(pickSocketUrl(SHARED, 1)), "dois.example.app");
  }
  assert.equal(hasOtherHost("dois.example.app"), true);
  learnHosts("api.example.com", ["dois.example.app"]);
  assert.equal(hasOtherHost("dois.example.app"), false);
});

test("an admin's choice is followed only to a machine that is known", () => {
  assert.equal(socketUrlAt(SHARED, "tres.example.app"), "wss://tres.example.app/ws");
  assert.notEqual(host(pickSocketUrl(SHARED, 1)), "tres.example.app");
  assert.equal(socketUrlAt(SHARED, "outro.example.com"), null);
  assert.equal(socketUrlAt("wss://other.example.com/ws", "tres.example.app"), null);
  assert.equal(socketUrlAt("ws://localhost:4002/ws", "tres.example.app"), null);
});

test("a single app is used again rather than nothing", () => {
  learnHosts("api.example.com", ["um.example.app"]);
  for (let i = 0; i < 5; i++) assert.equal(host(pickSocketUrl(SHARED)), "um.example.app");
});

test("a network that blocks the apps also tries the shared domain, from the third failure on", () => {
  const shared = (failures: number) =>
    Array.from({ length: 400 }, () => host(pickSocketUrl(SHARED, failures))).filter((h) => h === host(SHARED)).length;
  for (const failures of [0, 1, 2]) assert.equal(shared(failures), 0);
  for (const failures of [3, 6, 20]) assert.ok(shared(failures) > 130 && shared(failures) < 270);
});

test("path and query survive, and the scheme stays secure", () => {
  const url = new URL(pickSocketUrl(`${SHARED}?lang=pt`));
  assert.equal(url.protocol, "wss:");
  assert.equal(url.pathname, "/ws");
  assert.equal(url.searchParams.get("lang"), "pt");
});

test("any other server is left alone", () => {
  for (const url of ["ws://localhost:4002/ws", "ws://api.example.com/ws", "wss://events.example.com/ws", "nada"]) {
    assert.equal(pickSocketUrl(url), url);
  }
});

test("only a real list of addresses is taken", () => {
  assert.deepEqual(readHosts({ hosts: ["a.app", "a.app", "b.app/x", "http://c.app", "", 3, "d.e.app"] }), ["a.app", "d.e.app"]);
  for (const bad of [null, {}, { hosts: [] }, { hosts: "a.app" }, { hosts: ["localhost"] }, []]) assert.equal(readHosts(bad), null);
});

test("the list the build carries", () => {
  assert.deepEqual(parseBuiltIn("api.example.com=a.app,b.app"), { shared: "api.example.com", hosts: ["a.app", "b.app"] });
  for (const bad of ["", "api.example.com", "api.example.com=", "=a.app"]) assert.equal(parseBuiltIn(bad), null);
});

test("in a browser, a machine added later is learned in the background", async (t) => {
  const asked: string[] = [];
  let answer: unknown = { hosts: [...APPS, "cinco.example.app"] };
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(answer));
  });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  Object.assign(globalThis, { window: {} });
  t.after(() => void Reflect.deleteProperty(globalThis, "window"));
  const reachable = () => new Set(Array.from({ length: 400 }, () => host(pickSocketUrl(SHARED)))).size;
  const answered = () => new Promise((resolve) => setImmediate(resolve));

  pickSocketUrl(SHARED);
  assert.deepEqual(asked, ["https://api.example.com/socket-hosts"]);
  await answered();
  assert.equal(reachable(), 5);
  assert.equal(asked.length, 1);

  // An API that cannot tell does not take away what is known.
  now += 10 * 60_000;
  answer = { hosts: [] };
  pickSocketUrl(SHARED);
  await answered();
  assert.equal(asked.length, 2);
  assert.equal(reachable(), 5);
});

test("only real numbers of free places are taken", () => {
  assert.deepEqual(
    [...readRoom({ room: { "a.app": 10, "b.app": 0, "c.app": -1, "d.app": "9", "e.app": null, "f/g": 3 } })!],
    [["a.app", 10], ["b.app", 0]]
  );
  for (const bad of [null, {}, { room: null }, { room: {} }, { room: "x" }, { room: [1] }]) assert.equal(readRoom(bad), null);
});

test("after a drop, people go where there is room", async (t) => {
  const [full, empty, starting, half] = APPS;
  const asked: string[] = [];
  let room: unknown = { [full]: 500, [empty]: 10_000, [starting]: 0, [half]: 5_000 };
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(url);
    if (room === "down") throw new Error("down");
    return new Response(JSON.stringify({ hosts: APPS, room }));
  });
  let now = Date.now() + 60 * 60_000;
  t.mock.method(Date, "now", () => now);
  Object.assign(globalThis, { window: {} });
  t.after(() => void Reflect.deleteProperty(globalThis, "window"));
  const share = (failures = 0) => {
    const seen = Object.fromEntries(APPS.map((app) => [app, 0]));
    for (let i = 0; i < 2000; i++) {
      // From a fifth machine every time, so all four may be drawn.
      learnHosts("api.example.com", ["outra.example.app"]);
      pickSocketUrl(SHARED);
      learnHosts("api.example.com", APPS);
      seen[host(pickSocketUrl(SHARED, failures))] += 1 / 2000;
    }
    return seen;
  };
  const drop = async () => {
    socketDropped(SHARED);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const even = (seen: Record<string, number>) => Object.values(seen).every((part) => part > 0.2 && part < 0.3);

  await drop();
  await drop();
  assert.deepEqual(asked, ["https://api.example.com/socket-hosts"]);
  let seen = share();
  assert.ok(seen[empty] > 0.74 && seen[empty] < 0.86, JSON.stringify(seen));
  assert.ok(seen[half] > 0.14 && seen[half] < 0.26, JSON.stringify(seen));
  assert.ok(seen[full] < 0.01 && seen[starting] === 0, JSON.stringify(seen));

  // A machine that says it has room and refuses people is not insisted on.
  assert.ok(even(share(2)));

  // Old numbers, none, all full, or an API that does not say: plain chance.
  now += 61_000;
  assert.ok(even(share()));
  for (room of [undefined, {}, Object.fromEntries(APPS.map((app) => [app, 0])), "down"]) {
    now += 61_000;
    await drop();
    seen = share();
    assert.ok(even(seen), JSON.stringify([room, seen]));
  }

  const before = asked.length;
  now += 61_000;
  socketDropped("ws://localhost:4002/ws");
  socketDropped("nada");
  assert.equal(asked.length, before);
});

test("opening waits for the answer, half a second at most, and not when it is known", async (t) => {
  const [closing, up] = APPS;
  learnHosts("api.example.com", APPS, null);
  // Later than any answer the other tests got.
  let now = Date.now() + 5 * 60 * 60_000;
  t.mock.method(Date, "now", () => now);
  assert.equal(roomToCome(SHARED), null, "nothing to ask with on the server");
  Object.assign(globalThis, { window: {} });
  t.after(() => void Reflect.deleteProperty(globalThis, "window"));
  let asked = 0;
  let answer: () => void = () => {};
  t.mock.method(globalThis, "fetch", () => {
    asked++;
    const room = Object.fromEntries(APPS.map((app) => [app, app === closing ? 0 : 5_000]));
    return new Promise((resolve) => (answer = () => resolve(new Response(JSON.stringify({ hosts: APPS, room })))));
  });

  // An answer that takes too long.
  let started = performance.now();
  const both = [roomToCome(SHARED), roomToCome(SHARED)];
  assert.ok(both[0] && both[1]);
  await Promise.all(both);
  const waited = performance.now() - started;
  assert.ok(waited > 450 && waited < 900, String(waited));
  assert.equal(asked, 1);

  // It arrives while somebody waits: they go on at once, and not to the one closing.
  started = performance.now();
  const wait = roomToCome(SHARED);
  answer();
  await wait;
  assert.ok(performance.now() - started < 200);
  for (let i = 0; i < 300; i++) assert.notEqual(host(pickSocketUrl(SHARED)), closing);
  assert.equal(roomToCome(SHARED), null);
  now += 61_000;
  assert.ok(roomToCome(SHARED));
  answer();

  assert.equal(roomToCome("ws://localhost:4002/ws"), null);
  learnHosts("api.example.com", [up]);
  assert.equal(roomToCome(SHARED), null);
});

test("a second machine is tried sooner when the first is not known to be up, and never the same one", () => {
  learnHosts("api.example.com", APPS, null);
  pickSocketUrl(SHARED);
  assert.deepEqual([patienceMs(() => 0), patienceMs(() => 1)], [2_000, 3_000]);
  learnHosts("api.example.com", APPS, new Map(APPS.map((app) => [app, 100])));
  assert.deepEqual([patienceMs(() => 0), patienceMs(() => 1)], [4_000, 6_000]);
  for (let i = 0; i < 300; i++) {
    const first = host(pickSocketUrl(SHARED));
    const rival = pickRivalUrl(SHARED);
    assert.ok(rival && host(rival) !== first);
  }
  learnHosts("api.example.com", ["um.example.app"]);
  pickSocketUrl(SHARED);
  assert.equal(pickRivalUrl(SHARED), null);
  assert.equal(pickRivalUrl("ws://localhost:4002/ws"), null);
});
