import assert from "node:assert/strict";
import { test } from "node:test";
import { pickSocketUrl } from "./signalingHosts.ts";

const SHARED = "wss://apigolive.nemtudo.me/ws";
const host = (url: string) => new URL(url).host;

test("sockets are spread over the three apps, never the shared domain", () => {
  const seen = new Map<string, number>();
  for (let i = 0; i < 3000; i++) {
    const h = host(pickSocketUrl(SHARED));
    seen.set(h, (seen.get(h) ?? 0) + 1);
  }
  assert.equal(seen.size, 3);
  for (const [h, n] of seen) {
    assert.ok(h.endsWith(".squareweb.app"), h);
    assert.ok(n > 800 && n < 1200, `${h}: ${n}`);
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
  for (const url of ["ws://localhost:4002/ws", "ws://192.168.0.10:4000/ws", "wss://golive-events-api.nemtudo.me/ws", "nada"]) {
    assert.equal(pickSocketUrl(url), url);
  }
});
