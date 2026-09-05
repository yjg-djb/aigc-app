import assert from "node:assert/strict";
import test from "node:test";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";

const session = (owner = "a", generation = 1) => ({ accessToken: `synthetic-access-${owner}-${generation}`, sessionBinding: `synthetic-session-${owner}` });
function deferred() { let resolve, reject; const promise = new Promise((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
const response = (status = 200) => new Response('{"accepted":true}', { status, headers: { "X-Request-Id": "synthetic-server" } });
function fixture() {
  let current = session(), read = async () => current, recover = async expected => ({ ...expected, accessToken: "synthetic-refreshed-access" }), transport = async () => response();
  const sends = [], recoveries = [];
  const provider = { readAccessSession: () => read(), recoverAccessSession: async expected => { recoveries.push(expected); return recover(expected); } };
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }, metadata: { platform: "ios", version: "test" }, createRequestId: () => "synthetic-request", sessionProvider: provider,
    fetchImplementation: async (url, options) => { sends.push({ url, token: options.headers.get("Authorization"), method: options.method, key: options.headers.get("Idempotency-Key"), body: options.body }); return transport(url, options); } });
  return { client, sends, recoveries, current: () => current, set(value) { current = value; }, read(fn) { read = fn; }, recover(fn) { recover = fn; }, transport(fn) { transport = fn; } };
}

test("authenticated requests require a complete bound credential snapshot", async () => {
  for (const invalid of [undefined, "token-only", { accessToken: "synthetic" }, { accessToken: "", sessionBinding: "synthetic-session-a" }, { accessToken: "synthetic", sessionBinding: "short" }]) {
    const f = fixture(); f.set(invalid); await assert.rejects(f.client.request("/api/account"), { code: "ACCESS_SESSION_INVALID" }); assert.equal(f.sends.length, 0);
  }
});

test("token-only legacy providers fail closed instead of silently bypassing session ownership", async () => {
  let sent = 0;
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }, metadata: { platform: "ios", version: "test" }, sessionProvider: { readAccessToken: async () => "legacy-token" }, fetchImplementation: async () => { sent++; return response(); } });
  await assert.rejects(client.request("/api/account"), { code: "SESSION_READ_FAILED" }); assert.equal(sent, 0);
});

test("an identity switch between credential acquisition and first send prevents transport", async () => {
  const f = fixture(); let reads = 0; f.read(async () => ++reads === 1 ? session("a") : session("b"));
  await assert.rejects(f.client.request("/api/account"), { code: "REQUEST_SESSION_CHANGED" }); assert.equal(f.sends.length, 0);
});

for (const status of [200, 401]) test(`a delayed HTTP ${status} cannot recover or publish under a new identity`, async () => {
  const f = fixture(), gate = deferred(), entered = deferred(); f.transport(() => { entered.resolve(); return gate.promise; });
  const pending = assert.rejects(f.client.request("/api/account"), { code: "REQUEST_SESSION_CHANGED" }); await entered.promise; f.set(session("b")); gate.resolve(response(status)); await pending;
  assert.equal(f.sends.length, 1); assert.equal(f.recoveries.length, 0);
});

test("a logout while the original request is pending cannot trigger refresh", async () => {
  const f = fixture(), gate = deferred(), entered = deferred(); f.transport(() => { entered.resolve(); return gate.promise; });
  const pending = assert.rejects(f.client.request("/api/account"), { code: "REQUEST_SESSION_CHANGED" }); await entered.promise; f.set(null); gate.resolve(response(401)); await pending; assert.equal(f.recoveries.length, 0);
});

test("recovery receives the immutable original credential, even after provider object mutation", async () => {
  const f = fixture(), original = session(), gate = deferred(), entered = deferred(); f.set(original); f.transport(() => { if (f.sends.length === 1) { entered.resolve(); return gate.promise; } return Promise.resolve(response()); });
  const pending = f.client.request("/api/account"); await entered.promise; original.accessToken = "synthetic-mutated-token"; gate.resolve(response(401)); await pending;
  assert.deepEqual(f.recoveries[0], session()); assert.equal(Object.isFrozen(f.recoveries[0]), true); assert.equal(f.sends[0].token, `Bearer ${session().accessToken}`);
});

test("a recovered credential from another binding is rejected before replay", async () => {
  const f = fixture(); f.transport(async () => response(401)); f.recover(async () => session("b"));
  await assert.rejects(f.client.request("/api/account"), { code: "REQUEST_SESSION_CHANGED" }); assert.equal(f.sends.length, 1);
});

test("switching identity during recovery prevents even a correctly bound old result from replaying", async () => {
  const f = fixture(), gate = deferred(), entered = deferred(); f.transport(async () => response(401)); f.recover(() => { entered.resolve(); return gate.promise; });
  const pending = assert.rejects(f.client.request("/api/account"), { code: "REQUEST_SESSION_CHANGED" }); await entered.promise; f.set(session("b")); gate.resolve(session("a", 2)); await pending; assert.equal(f.sends.length, 1);
});

test("a new binding never joins an older binding's client recovery promise", async () => {
  const f = fixture(), old = deferred(), next = deferred(), firstEntered = deferred(), nextEntered = deferred();
  f.transport(async (_url, options) => response(options.headers.get("Authorization").endsWith("-2") ? 200 : 401));
  f.recover(expected => { if (expected.sessionBinding === session("a").sessionBinding) { firstEntered.resolve(); return old.promise; } nextEntered.resolve(); return next.promise; });
  const a = assert.rejects(f.client.request("/api/account"), { code: "REQUEST_SESSION_CHANGED" }); await firstEntered.promise;
  f.set(session("b")); const b = f.client.request("/api/account"); await nextEntered.promise; old.resolve(session("a", 2)); await a;
  const c = f.client.request("/api/account"); await new Promise(resolve => setImmediate(resolve)); assert.equal(f.recoveries.length, 2);
  next.resolve(session("b", 2)); assert.deepEqual(await Promise.all([b, c]), [{ accepted: true }, { accepted: true }]);
  assert.equal(f.recoveries.length, 2);
});

test("same-binding token rotation is allowed during a successful response", async () => {
  const f = fixture(), gate = deferred(), entered = deferred(); f.transport(() => { entered.resolve(); return gate.promise; });
  const pending = f.client.request("/api/account"); await entered.promise; f.set(session("a", 2)); gate.resolve(response()); assert.deepEqual(await pending, { accepted: true });
});

test("identity changes during response body reading discard decoded old-account data", async () => {
  const f = fixture(), gate = deferred(), entered = deferred(); f.transport(async () => { const result = response(); result.text = () => { entered.resolve(); return gate.promise; }; return result; });
  const pending = assert.rejects(f.client.request("/api/account"), { code: "REQUEST_SESSION_CHANGED" }); await entered.promise; f.set(session("b")); gate.resolve('{"accepted":true}'); await pending;
});

test("an anonymous optional request cannot adopt a login during a delayed 401", async () => {
  const f = fixture(), gate = deferred(), entered = deferred(); f.set(null); f.transport(() => { entered.resolve(); return gate.promise; });
  const pending = assert.rejects(f.client.request("/api/public", { auth: "optional" }), { code: "REQUEST_SESSION_CHANGED" }); await entered.promise; f.set(session("b")); gate.resolve(response(401)); await pending;
  assert.equal(f.sends[0].token, null); assert.equal(f.recoveries.length, 0);
});

test("anonymous optional 401 does not create a recovery operation", async () => {
  const f = fixture(); f.set(null); f.transport(async () => response(401)); await assert.rejects(f.client.request("/api/public", { auth: "optional" }), { code: "UNAUTHORIZED" }); assert.equal(f.recoveries.length, 0);
});

test("auth none never reads or recovers credentials", async () => {
  const f = fixture(); f.read(async () => { assert.fail("Unexpected credential access"); }); assert.deepEqual(await f.client.request("/api/public", { auth: "none" }), { accepted: true }); assert.equal(f.sends[0].token, null);
});

test("keyed replay retains method, original body and key under the original binding", async () => {
  const f = fixture(); f.transport(async () => response(f.sends.length === 1 ? 401 : 200));
  await f.client.request("/api/account/profile", { method: "PATCH", idempotencyKey: "synthetic-original-key", body: { version: 1 } });
  assert.equal(f.sends.length, 2); assert.equal(f.sends[0].key, f.sends[1].key); assert.equal(f.sends[0].body, f.sends[1].body); assert.equal(f.sends[1].method, "PATCH");
});

test("non-replayable writes still do not refresh after 401", async () => {
  const f = fixture(); f.transport(async () => response(401)); await assert.rejects(f.client.request("/api/command", { method: "POST", body: {} }), { code: "UNAUTHORIZED" }); assert.equal(f.recoveries.length, 0); assert.equal(f.sends.length, 1);
});

test("structured recovery errors remain visible and a later explicit retry is allowed", async () => {
  const f = fixture(); f.transport(async () => response(401)); f.recover(() => { throw Object.assign(new Error("Synthetic network failure"), { code: "REFRESH_FAILED", kind: "network", retryable: true, sessionInvalidated: false }); });
  await assert.rejects(f.client.request("/api/account"), error => error.code === "REFRESH_FAILED" && error.retryable); await assert.rejects(f.client.request("/api/account"), { code: "REFRESH_FAILED" }); assert.equal(f.recoveries.length, 2);
});
