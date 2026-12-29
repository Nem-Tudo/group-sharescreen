import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { TestContext } from "node:test";

process.env.NEXT_PUBLIC_SIGNALING_URL = "wss://api.example.com/ws";
const { fetchAnyNode } = await import("./anyNode.ts");
const { learnHosts } = await import("./signalingHosts.ts");

const APPS = ["um.example.app", "dois.example.app", "tres.example.app"];
beforeEach(() => learnHosts("api.example.com", APPS, new Map(APPS.map((app) => [app, app === "um.example.app" ? 0 : 500]))));

type Answer = { status?: number; after?: number; fail?: boolean };
/** What the shared domain and then the machine asked second do. */
function api(t: TestContext, shared: Answer, other: Answer) {
  const asked: { url: string; aborted: () => boolean; auth: unknown }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    asked.push({ url, aborted: () => init.signal!.aborted, auth: (init.headers as Record<string, string>)?.Authorization });
    const { status = 200, after, fail } = url.startsWith("https://api.example.com/") ? shared : other;
    return new Promise((resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new DOMException("x", "AbortError")));
      if (after !== undefined) setTimeout(() => (fail ? reject(new TypeError("x")) : resolve(new Response(url, { status }))), after);
    });
  });
  return asked;
}
const ask = (signal?: AbortSignal) => fetchAnyNode("/auth/me", { headers: { Authorization: "Bearer t" }, signal });

test("one that answers is asked once", async (t) => {
  const asked = api(t, { after: 5 }, { after: 5 });
  assert.equal(await (await ask()).text(), "https://api.example.com/auth/me");
  assert.deepEqual([asked.length, asked[0].aborted()], [1, false]);
});

test("one that hangs is asked again of a machine that is up, in 2 to 3 seconds", async (t) => {
  const asked = api(t, {}, { after: 5 });
  const started = performance.now();
  const res = await ask();
  const took = performance.now() - started;
  assert.ok(took > 1_900 && took < 3_300, String(took));
  assert.match(res.url || (await res.text()), /^https:\/\/(dois|tres)\.example\.app\/auth\/me$/);
  assert.deepEqual([asked.length, asked[0].aborted(), asked[1].aborted(), asked[1].auth], [2, true, false, "Bearer t"]);
});

test("one that is down is asked again at once, and a verdict is not", async (t) => {
  for (const shared of [{ after: 5, status: 503 }, { after: 5, fail: true }]) {
    const started = performance.now();
    api(t, shared, { after: 5, status: 401 });
    assert.equal((await ask()).status, 401);
    assert.ok(performance.now() - started < 500);
    t.mock.restoreAll();
  }
  const asked = api(t, { after: 5, status: 401 }, { after: 5 });
  assert.equal((await ask()).status, 401);
  assert.equal(asked.length, 1);
});

test("with both down the failure is told, and twice is all it asks", async (t) => {
  let asked = api(t, { after: 5, status: 503 }, { after: 5, status: 502 });
  assert.equal((await ask()).status, 502);
  assert.equal(asked.length, 2);
  t.mock.restoreAll();
  asked = api(t, { after: 5, fail: true }, { after: 5, fail: true });
  await assert.rejects(ask(), TypeError);
  assert.equal(asked.length, 2);
});

test("the caller's limit still ends it, and a single machine is asked once", async (t) => {
  let asked = api(t, {}, {});
  await assert.rejects(ask(AbortSignal.timeout(50)), { name: "AbortError" });
  assert.deepEqual([asked.length, asked[0].aborted()], [1, true]);
  t.mock.restoreAll();
  learnHosts("other.example.com", APPS);
  asked = api(t, { after: 5, status: 503 }, { after: 5 });
  assert.equal((await ask()).status, 503);
  assert.equal(asked.length, 1);
});
