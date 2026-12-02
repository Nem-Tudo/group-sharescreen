// Short sessions on the client (accountApi.ts): the token is renewed in the
// background, an expired one is renewed before /auth/me can call it a
// logout, and nothing but the API saying "sessionEnded" signs anyone out.
import assert from "node:assert/strict";
import test from "node:test";

// The browser bits accountApi touches.
const g = globalThis as unknown as Record<string, unknown>;
const store = new Map<string, string>();
g.window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
  setTimeout: () => 0,
  setInterval: () => 0,
  addEventListener: () => {},
  location: { protocol: "https:", host: "golive.test", hostname: "golive.test" },
};
g.document = { addEventListener: () => {}, visibilityState: "visible" };

type Reply = { status: number; body?: unknown } | "network-error";
let replies: Record<string, Reply[]> = {};
const calls: string[] = [];
g.fetch = async (url: string) => {
  const path = new URL(url).pathname;
  calls.push(path);
  const next = replies[path]?.shift();
  if (!next) throw new Error(`unexpected ${path}`);
  if (next === "network-error") throw new TypeError("Failed to fetch");
  return {
    ok: next.status >= 200 && next.status < 300,
    status: next.status,
    json: async () => next.body ?? {},
  };
};

const api = await import("./accountApi.ts");

function jwtWith(claims: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64(claims)}.sig`;
}
const now = () => Math.floor(Date.now() / 1000);
const fresh = jwtWith({ sub: "a", sid: "s1", iat: now(), exp: now() + 7 * 86400 });
const dayOld = jwtWith({ sub: "a", sid: "s1", iat: now() - 2 * 86400, exp: now() + 5 * 86400 });
const expired = jwtWith({ sub: "a", sid: "s1", iat: now() - 9 * 86400, exp: now() - 2 * 86400 });
const legacy = jwtWith({ sub: "a", iat: now() - 400 * 86400, exp: now() + 8000 * 86400 });
const renewed = jwtWith({ sub: "a", sid: "s1", iat: now(), exp: now() + 7 * 86400 });
const me = { status: 200, body: { account: { id: "a" }, connections: { providers: [], hasPassword: true } } };

function reset(token: string | null, r: Record<string, Reply[]>) {
  api.setAccountToken(token);
  replies = r;
  calls.length = 0;
}

test("a fresh token is used as is", async () => {
  reset(fresh, { "/auth/me": [me] });
  assert.ok(await api.fetchMe());
  assert.deepEqual(calls, ["/auth/me"]);
  assert.equal(api.getAccountToken(), fresh);
});

test("a token that ran out while the app was closed is renewed first, not logged out", async () => {
  reset(expired, { "/auth/session/refresh": [{ status: 200, body: { token: renewed } }], "/auth/me": [me] });
  assert.ok(await api.fetchMe());
  assert.deepEqual(calls, ["/auth/session/refresh", "/auth/me"]);
  assert.equal(api.getAccountToken(), renewed);
});

test("a 401 from /auth/me is retried after a renewal before anyone is signed out", async () => {
  reset(fresh, {
    "/auth/me": [{ status: 401 }, me],
    "/auth/session/refresh": [{ status: 200, body: { token: renewed } }],
  });
  assert.ok(await api.fetchMe());
  assert.equal(api.getAccountToken(), renewed);
});

test("network trouble while renewing keeps the token (no logout)", async () => {
  reset(expired, { "/auth/session/refresh": ["network-error"], "/auth/me": [{ status: 401 }, me] });
  // The expired-token renewal fails; /auth/me says 401; the forced renewal
  // fails again: keep the token and let AuthContext try later.
  replies["/auth/session/refresh"].push("network-error");
  await assert.rejects(api.fetchMe());
  assert.equal(api.getAccountToken(), expired);
});

test("a server error while renewing keeps the token (no logout)", async () => {
  reset(fresh, { "/auth/me": [{ status: 401 }], "/auth/session/refresh": [{ status: 503 }] });
  await assert.rejects(api.fetchMe());
  assert.equal(api.getAccountToken(), fresh);
});

test("only the API saying the session ended signs out", async () => {
  reset(expired, { "/auth/session/refresh": [{ status: 401, body: { sessionEnded: true } }] });
  assert.equal(await api.fetchMe(), null);
  assert.equal(api.getAccountToken(), null);
});

test("a bare 401 from the refresh route (no verdict) keeps the token", async () => {
  reset(dayOld, { "/auth/session/refresh": [{ status: 401 }] });
  assert.equal(await api.refreshAccountToken({ force: true }), "unavailable");
  assert.equal(api.getAccountToken(), dayOld);
});

test("an API without sessions (404) behaves exactly as before", async () => {
  reset(legacy, { "/auth/me": [me] });
  assert.ok(await api.fetchMe());
  reset(legacy, { "/auth/me": [{ status: 401 }], "/auth/session/refresh": [{ status: 404 }] });
  assert.equal(await api.fetchMe(), null, "a 401 there is the verdict it always was");
});

test("after a failure, background renewal waits instead of hammering the API", async () => {
  reset(dayOld, { "/auth/session/refresh": [{ status: 503 }] });
  assert.equal(await api.refreshAccountToken({ force: true }), "unavailable");
  calls.length = 0;
  api.renewAccountTokenIfDue();
  assert.equal(await api.refreshAccountToken(), "unavailable");
  assert.deepEqual(calls, [], "no request inside the 10-minute wait");
});

test("renewal is due a day in, and right away for a token from before sessions", async () => {
  // A success clears the wait left by the previous test.
  reset(dayOld, { "/auth/session/refresh": [{ status: 200, body: { token: renewed } }] });
  assert.equal(await api.refreshAccountToken({ force: true }), "renewed");
  reset(dayOld, { "/auth/session/refresh": [{ status: 200, body: { token: renewed } }] });
  api.renewAccountTokenIfDue();
  await api.refreshAccountToken();
  assert.equal(api.getAccountToken(), renewed);
  reset(fresh, {});
  api.renewAccountTokenIfDue();
  assert.deepEqual(calls, [], "a fresh token is left alone");
  reset(legacy, { "/auth/session/refresh": [{ status: 200, body: { token: renewed } }] });
  assert.equal(await api.refreshAccountToken({ force: true }), "renewed");
  assert.equal(api.getAccountToken(), renewed);
});

test("a login that happens while a renewal is in flight is not overwritten", async () => {
  reset(dayOld, { "/auth/session/refresh": [{ status: 200, body: { token: renewed } }] });
  const pending = api.refreshAccountToken({ force: true });
  api.setAccountToken("someone-else");
  await pending;
  assert.equal(api.getAccountToken(), "someone-else");
});

test("guests are never renewed", async () => {
  const guest = jwtWith({ sub: "g", guest: true, iat: now() - 99 * 86400 });
  reset(guest, {});
  api.renewAccountTokenIfDue();
  assert.equal(api.isAccountSessionToken(guest), false);
  assert.deepEqual(calls, []);
});
