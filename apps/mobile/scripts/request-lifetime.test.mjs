import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { createMobileRequestLifetime } from "../src/platform/network/requestLifetime.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

function deferred() { let resolve, reject; const promise = new Promise((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
const token = "synthetic-access-token-for-request";
const response = (status = 200) => new Response(JSON.stringify({ accepted: true }), { status, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-server" } });
const client = (overrides = {}) => createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }, metadata: { platform: "ios", version: "test" }, createRequestId: () => "synthetic-request", sessionProvider: syntheticSessionProvider({ readAccessToken: async () => token, recoverAccessToken: async () => token }), fetchImplementation: async () => response(), ...overrides });
const flush = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };

test("a pre-cancelled request never reads credentials or calls transport", async () => {
  const controller = new AbortController(); controller.abort(); let reads = 0, sends = 0;
  const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: async () => { reads++; return token; }, recoverAccessToken: async () => token }), fetchImplementation: async () => { sends++; return response(); } });
  await assert.rejects(api.request("/api/account", { signal: controller.signal }), { code: "REQUEST_CANCELLED" }); assert.equal(reads, 0); assert.equal(sends, 0);
});

for (const phase of ["token", "headers", "recovery", "body"]) {
  for (const stop of ["cancel", "timeout"]) test(`${stop} during ${phase} settles promptly and discards ignored late completion`, async t => {
    if (stop === "timeout") t.mock.timers.enable({ apis: ["setTimeout"] });
    const controller = new AbortController(), gate = deferred(), entered = deferred(); let sends = 0, recoveries = 0, bodyReads = 0, sentSignal;
    const stalled = () => { entered.resolve(); return gate.promise; };
    const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: async () => phase === "token" ? stalled() : token, recoverAccessToken: async () => { recoveries++; return phase === "recovery" ? stalled() : token; } }), fetchImplementation: async (_url, options) => {
      sends++; sentSignal = options.signal;
      if (phase === "headers") return stalled();
      if (phase === "recovery" && sends === 1) return response(401);
      if (phase === "body") { const value = response(); value.text = () => { bodyReads++; return stalled(); }; return value; }
      return response();
    } });
    const pending = assert.rejects(api.request("/api/account", { signal: controller.signal }), { code: stop === "cancel" ? "REQUEST_CANCELLED" : "REQUEST_TIMEOUT" });
    await entered.promise; if (stop === "cancel") controller.abort(); else t.mock.timers.tick(1000); await pending;
    const callsAtStop = sends; if (sentSignal) assert.equal(sentSignal.aborted, true);
    gate.resolve(phase === "headers" ? response() : phase === "body" ? '{"accepted":true}' : token); await flush();
    assert.equal(sends, callsAtStop); assert.equal(recoveries, phase === "recovery" ? 1 : 0); assert.equal(bodyReads, phase === "body" ? 1 : 0);
  });
}

test("a single deadline covers token acquisition and response reading without resetting", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const credentials = deferred(), body = deferred(), bodyEntered = deferred();
  const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: () => credentials.promise, recoverAccessToken: async () => token }), fetchImplementation: async () => { const result = response(); result.text = () => { bodyEntered.resolve(); return body.promise; }; return result; } });
  const pending = assert.rejects(api.request("/api/account"), { code: "REQUEST_TIMEOUT" }); await flush(); t.mock.timers.tick(600); credentials.resolve(token); await bodyEntered.promise;
  t.mock.timers.tick(400); await pending; body.resolve("{}"); await flush();
});

test("the deadline also covers 401 recovery and replay body as one request", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); const recovery = deferred(), entered = deferred(), body = deferred(), bodyEntered = deferred(); let sends = 0;
  const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: async () => token, recoverAccessToken: () => { entered.resolve(); return recovery.promise; } }), fetchImplementation: async () => {
    sends++; if (sends === 1) return response(401); const result = response(); result.text = () => { bodyEntered.resolve(); return body.promise; }; return result;
  } });
  const pending = assert.rejects(api.request("/api/account"), { code: "REQUEST_TIMEOUT" }); await entered.promise; t.mock.timers.tick(750); recovery.resolve(token); await bodyEntered.promise; t.mock.timers.tick(250); await pending;
  assert.equal(sends, 2); body.resolve("{}"); await flush();
});

for (const stop of ["cancel", "timeout"]) test(`one caller's ${stop} does not cancel another caller's shared refresh`, async t => {
  if (stop === "timeout") t.mock.timers.enable({ apis: ["setTimeout"] });
  const gate = deferred(), recoveryEntered = deferred(), controller = new AbortController(); let recoveries = 0, sends = 0;
  const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: async () => "old-synthetic-token", recoverAccessToken: () => { recoveries++; recoveryEntered.resolve(); return gate.promise; } }), fetchImplementation: async (_url, options) => { sends++; return response(options.headers.get("Authorization") === `Bearer ${token}` ? 200 : 401); } });
  const first = assert.rejects(api.request("/api/account", { signal: controller.signal, timeoutMs: 1000 }), { code: stop === "cancel" ? "REQUEST_CANCELLED" : "REQUEST_TIMEOUT" });
  const second = api.request("/api/account", { timeoutMs: 2000 }); await recoveryEntered.promise; await flush(); assert.equal(recoveries, 1); assert.equal(sends, 2);
  if (stop === "cancel") controller.abort(); else t.mock.timers.tick(1000); await first; gate.resolve(token);
  assert.deepEqual(await second, { accepted: true }); assert.equal(sends, 3); assert.equal(recoveries, 1);
});

test("cancellation after a received 401 prevents starting recovery", async () => {
  const controller = new AbortController(); let recoveries = 0;
  const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: async () => token, recoverAccessToken: async () => { recoveries++; return token; } }), fetchImplementation: async () => { controller.abort(); return response(401); } });
  await assert.rejects(api.request("/api/account", { signal: controller.signal }), { code: "REQUEST_CANCELLED" }); assert.equal(recoveries, 0);
});

test("late rejected work is observed after cancellation without replacing its public error", async () => {
  const controller = new AbortController(), gate = deferred(), entered = deferred();
  const api = client({ fetchImplementation: () => { entered.resolve(); return gate.promise; } });
  const pending = assert.rejects(api.request("/api/account", { signal: controller.signal }), { code: "REQUEST_CANCELLED" }); await entered.promise; controller.abort(); await pending;
  gate.reject(new Error("synthetic late network failure")); await flush();
});

test("response-body transport failure is mapped as network failure", async () => {
  const api = client({ fetchImplementation: async () => { const value = response(); value.text = async () => { throw new TypeError("synthetic stream failure"); }; return value; } });
  await assert.rejects(api.request("/api/account"), error => error.code === "RESPONSE_BODY_READ_FAILED" && error.kind === "network" && error.retryable);
});

test("cancel and deadline apply to error response bodies too", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); const gate = deferred(), entered = deferred();
  const api = client({ fetchImplementation: async () => { const value = response(503); value.text = () => { entered.resolve(); return gate.promise; }; return value; } });
  const pending = assert.rejects(api.request("/api/account"), { code: "REQUEST_TIMEOUT" }); await entered.promise; t.mock.timers.tick(1000); await pending; gate.resolve("{}"); await flush();
});

test("an expired account scope during body decoding never publishes its response", async () => {
  const gate = deferred(), entered = deferred(); let active = true;
  const api = client({ fetchImplementation: async () => { const value = response(); value.text = () => { entered.resolve(); return gate.promise; }; return value; } });
  const pending = assert.rejects(api.request("/api/account", { assertSessionBinding: () => { if (!active) throw new MobileApiError({ kind: "authentication", code: "SCOPE_CLOSED", message: "Synthetic old scope" }); } }), { code: "SCOPE_CLOSED" });
  await entered.promise; active = false; gate.resolve("{}"); await pending;
});

test("caller mutation cannot replace the original cancellation signal or replay policy", async () => {
  const original = new AbortController(), replacement = new AbortController(), gate = deferred(), entered = deferred(); let recoveries = 0;
  const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: () => { entered.resolve(); return gate.promise; }, recoverAccessToken: async () => { recoveries++; return token; } }), fetchImplementation: async () => response(401) });
  const options = { signal: original.signal, replayPolicy: "never" }, pending = assert.rejects(api.request("/api/account", options), { code: "REQUEST_CANCELLED" });
  await entered.promise; options.signal = replacement.signal; options.replayPolicy = "safe-read"; original.abort(); await pending; gate.resolve(token); await flush(); assert.equal(recoveries, 0);
});

test("invalid paths are rejected before reading credentials", async () => {
  let reads = 0; const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: async () => { reads++; return token; }, recoverAccessToken: async () => token }) });
  await assert.rejects(api.request("https://outside.invalid"), { code: "INVALID_API_PATH" }); assert.equal(reads, 0);
});

test("normal completion removes caller listeners and cannot become timed out later", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); const controller = new AbortController(); let attached = 0, removed = 0;
  const add = controller.signal.addEventListener.bind(controller.signal), remove = controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.addEventListener = (...args) => { attached++; add(...args); }; controller.signal.removeEventListener = (...args) => { removed++; remove(...args); };
  assert.deepEqual(await client().request("/api/account", { signal: controller.signal }), { accepted: true }); assert.equal(attached, 1); assert.equal(removed, 1); t.mock.timers.tick(5000); controller.abort();
});

test("lifetime preserves a rejection whose value is undefined", async () => {
  const lifetime = createMobileRequestLifetime({ timeoutMs: 1000 });
  try { await lifetime.wait(() => Promise.reject(undefined)).then(() => assert.fail("Rejection became success"), value => assert.equal(value, undefined)); } finally { lifetime.dispose(); }
});
