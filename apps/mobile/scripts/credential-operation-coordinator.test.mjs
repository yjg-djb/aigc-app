import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createCredentialOperationCoordinator } from "../src/platform/auth/credentialOperationCoordinator.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";

const error = code => Object.assign(new Error(code), { code });
const coordinator = () => createCredentialOperationCoordinator({ busy: () => error("BUSY"), superseded: () => error("SUPERSEDED") });
function deferred() { let resolve, reject; const promise = new Promise((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }

test("parallel recovery callers share one operation and its result", async () => {
  const owner = coordinator(), gate = deferred(); let calls = 0;
  const operation = () => { calls++; return gate.promise; }, first = owner.recover(operation), second = owner.recover(operation);
  await Promise.resolve(); assert.equal(calls, 1); gate.resolve("synthetic-result"); assert.deepEqual(await Promise.all([first, second]), ["synthetic-result", "synthetic-result"]);
  assert.equal(await owner.recover(async () => "next"), "next");
});

test("a shared rejection reaches every observer and releases recovery ownership", async () => {
  const owner = coordinator(), gate = deferred(), first = assert.rejects(owner.recover(() => gate.promise), { code: "NETWORK" }), second = assert.rejects(owner.recover(() => gate.promise), { code: "NETWORK" });
  gate.reject(error("NETWORK")); await Promise.all([first, second]); assert.equal(await owner.recover(async () => "retry"), "retry");
});

test("synchronous recovery errors also release ownership", async () => {
  const owner = coordinator(); await assert.rejects(owner.recover(() => { throw error("SYNC"); }), { code: "SYNC" }); assert.equal(await owner.recover(async () => "retry"), "retry");
});

test("identity waits for active refresh settlement before reading the current generation", async () => {
  const owner = coordinator(), gate = deferred(), events = [];
  const recovered = assert.rejects(owner.recover(async () => { events.push("refresh"); await gate.promise; events.push("stored"); return "old-observation"; }), { code: "SUPERSEDED" });
  const identity = owner.changeIdentity(async () => { events.push("identity"); return "signed-out"; });
  await Promise.resolve(); assert.deepEqual(events, ["refresh"]); gate.resolve(); assert.equal(await identity, "signed-out"); await recovered;
  assert.deepEqual(events, ["refresh", "stored", "identity"]);
});

test("failed refresh still permits explicit identity work without publishing its old invalidation", async () => {
  const owner = coordinator(), gate = deferred();
  const recovered = assert.rejects(owner.recover(() => gate.promise), { code: "SUPERSEDED" });
  const identity = owner.changeIdentity(async () => "new-login"); gate.reject(error("INVALID_GRANT"));
  assert.equal(await identity, "new-login"); await recovered;
});

for (const phase of ["waiting-refresh", "inside-identity"]) test(`new recovery, reads and another identity cannot enter while ${phase}`, async () => {
  const owner = coordinator(), gate = deferred(); let invoked = 0;
  const recovered = phase === "waiting-refresh" ? assert.rejects(owner.recover(() => gate.promise), { code: "SUPERSEDED" }) : null;
  const identity = owner.changeIdentity(async () => { if (phase === "inside-identity") await gate.promise; });
  const forbidden = async () => { invoked++; };
  await assert.rejects(owner.recover(forbidden), { code: "BUSY" }); await assert.rejects(owner.observe(forbidden), { code: "BUSY" }); await assert.rejects(owner.changeIdentity(forbidden), { code: "BUSY" }); assert.equal(invoked, 0);
  gate.resolve(); await identity; await recovered; assert.equal(await owner.observe(async () => "ready"), "ready");
});

test("identity failure releases the lock and remains an error", async () => {
  const owner = coordinator(); await assert.rejects(owner.changeIdentity(async () => { throw error("CANCELLED"); }), { code: "CANCELLED" });
  assert.equal(await owner.recover(async () => "unchanged-session"), "unchanged-session"); assert.equal(await owner.changeIdentity(async () => "retry"), "retry");
});

test("synchronous identity failure cannot leave later operations locked", async () => {
  const owner = coordinator(); await assert.rejects(owner.changeIdentity(() => { throw error("SYNC"); }), { code: "SYNC" }); assert.equal(await owner.changeIdentity(async () => "retry"), "retry");
});

for (const outcome of ["success", "error"]) test(`a token read spanning an entire identity change rejects its late ${outcome}`, async () => {
  const owner = coordinator(), gate = deferred(), reading = assert.rejects(owner.observe(() => gate.promise), { code: "SUPERSEDED" });
  await owner.changeIdentity(async () => {}); if (outcome === "success") gate.resolve("old-token"); else gate.reject(error("OLD_READ_FAILURE")); await reading;
});

test("an old recovery observer stays superseded even if the identity change has already completed", async () => {
  const owner = coordinator(), gate = deferred(), old = assert.rejects(owner.recover(() => gate.promise), { code: "SUPERSEDED" });
  const identity = owner.changeIdentity(async () => {}); gate.resolve("old-token"); await identity; await old;
  assert.equal(await owner.recover(async () => "new-token"), "new-token");
});

for (const scenario of [
  { code: "SESSION_OPERATION_IN_PROGRESS", kind: "server", retryable: true, sessionInvalidated: false, expected: "server" },
  { code: "SESSION_SUPERSEDED", kind: "authentication", retryable: false, sessionInvalidated: false, expected: "server" },
  { code: "SESSION_READ_FAILED", kind: "authentication", retryable: false, sessionInvalidated: true, expected: "authentication" },
]) test(`API token reads preserve ${scenario.code} without inventing invalidation`, async () => {
  let sent = 0;
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }, metadata: { platform: "ios", version: "test" }, createRequestId: () => "synthetic-request", sessionProvider: syntheticSessionProvider({ readAccessToken: async () => { throw Object.assign(new Error("Synthetic identity state"), scenario); }, recoverAccessToken: async () => null }), fetchImplementation: async () => { sent++; return new Response("{}"); } });
  await assert.rejects(client.request("/api/account"), error => error.code === scenario.code && error.kind === scenario.expected && error.retryable === scenario.retryable); assert.equal(sent, 0);
});
