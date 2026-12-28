import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { learnHosts, parseBuiltIn, pickSocketUrl, readHosts } from "./signalingHosts.ts";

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
