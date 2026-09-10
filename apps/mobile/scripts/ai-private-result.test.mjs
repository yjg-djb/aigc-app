import assert from "node:assert/strict";
import test from "node:test";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { readPrivateImage, PRIVATE_IMAGE_MAX_BYTES } from "../src/platform/network/privateImageResponse.ts";
import { createAiPrivateResultController, privateResultContentPath } from "../src/shared/ai/aiPrivateResultController.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";

const id = "12345678-1234-4234-8234-123456789abc", binding = "synthetic-contract-session", path = privateResultContentPath(id);
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
const preview = () => ({ dataUri: `data:image/png;base64,${png.toString("base64")}`, expiresAt: new Date(Date.now() + 120000).toISOString() });
const headers = () => ({ "Content-Type": "image/png", "Content-Length": String(png.length), "Cache-Control": "private, no-store", "X-AI-Result-Expires-At": preview().expiresAt });
const image = (overrides = {}, bytes = png) => new Response(bytes, { headers: { ...headers(), ...overrides } });
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
const client = (overrides = {}) => createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }, metadata: { platform: "ios", version: "test" }, sessionProvider: syntheticSessionProvider({ readAccessToken: async () => "synthetic-access", recoverAccessToken: async () => "synthetic-renewed" }), fetchImplementation: async () => image(), ...overrides });
const readOptions = { auth: "required", responseType: "private-image" };

test("private images encode exactly without browser globals across padding, chunk and maximum-size boundaries", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "btoa");
  Object.defineProperty(globalThis, "btoa", { value: undefined, configurable: true });
  try {
    for (const length of [9, 10, 11, 24575, 24576, 24577, PRIVATE_IMAGE_MAX_BYTES]) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37) & 255);
      bytes.set([255, 216, 255]);
      const result = await readPrivateImage(image({ "Content-Type": "image/jpeg", "Content-Length": String(length) }, bytes), new AbortController().signal);
      assert.equal(result.dataUri, `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "btoa", original); else delete globalThis.btoa;
  }
});
function controller(overrides = {}) { return createAiPrivateResultController({ client: { request: async () => preview(), requestWithMetadata: async () => ({ status: 204, data: undefined }) }, generationId: id, sessionBinding: binding, currentSessionBinding: () => binding, ...overrides }); }

test("private image uses the authenticated fixed-origin transport without URL credentials or cookies", async () => {
  let normal = 0, sent;
  const api = client({ fetchImplementation: async () => { normal++; throw Error("wrong transport"); }, privateImageFetchImplementation: async (url, init) => { sent = { url, init }; return image(); } });
  assert.equal((await api.request(path, readOptions)).dataUri, preview().dataUri);
  assert.equal(normal, 0); assert.equal(sent.url, `https://synthetic.invalid${path}`);
  assert.equal(sent.init.headers.get("Authorization"), "Bearer synthetic-access");
  assert.equal(sent.init.credentials, "omit"); assert.equal(sent.init.redirect, "error"); assert.equal(sent.init.cache, "no-store");
});

for (const [name, change] of Object.entries({ oversize: { "Content-Length": String(PRIVATE_IMAGE_MAX_BYTES + 1) }, negative: { "Content-Length": "-1" }, leadingZero: { "Content-Length": "068" }, missingLength: { "Content-Length": "" }, wrongMime: { "Content-Type": "text/html" }, cacheable: { "Cache-Control": "private" }, shared: { "Cache-Control": "no-store" }, expired: { "X-AI-Result-Expires-At": "2020-01-01T00:00:00.000Z" }, invalidExpiry: { "X-AI-Result-Expires-At": "invalid" } })) {
  test(`private image rejects ${name} metadata before consuming bytes`, async () => {
    let pulls = 0, cancelled = 0;
    const response = new Response(new ReadableStream({ pull(c) { pulls++; c.enqueue(png); }, cancel() { cancelled++; } }, { highWaterMark: 0 }), { headers: { ...headers(), ...change } });
    await assert.rejects(readPrivateImage(response, new AbortController().signal), { code: "PRIVATE_IMAGE_RESPONSE_INVALID" });
    assert.equal(pulls, 0); assert.equal(cancelled, 1);
  });
}
for (const [name, bytes, length] of [["overflow", Buffer.concat([png, png]), png.length], ["short body", png, png.length + 1], ["wrong signature", Buffer.alloc(png.length), png.length]]) {
  test(`private image rejects ${name}`, async () => { await assert.rejects(readPrivateImage(image({ "Content-Length": String(length) }, bytes), new AbortController().signal), { code: "PRIVATE_IMAGE_RESPONSE_INVALID" }); });
}
test("private image rejects unavailable native streaming", async () => {
  await assert.rejects(readPrivateImage(new Response(null, { headers: headers() }), new AbortController().signal), { code: "PRIVATE_IMAGE_STREAM_UNAVAILABLE" });
});
test("private image limits pathological chunk counts", async () => {
  const response = new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array()); } }), { headers: headers() });
  await assert.rejects(readPrivateImage(response, new AbortController().signal), { code: "PRIVATE_IMAGE_RESPONSE_INVALID" });
});
for (const stop of ["cancel", "timeout"]) test(`private stream ${stop} cancels the reader and returns no preview`, async t => {
  if (stop === "timeout") t.mock.timers.enable({ apis: ["setTimeout"] });
  let cancelled = 0; const entered = deferred(), abort = new AbortController();
  const api = client({ fetchImplementation: async () => new Response(new ReadableStream({ pull() { entered.resolve(); }, cancel() { cancelled++; } }, { highWaterMark: 0 }), { headers: headers() }) });
  const pending = assert.rejects(api.request(path, { ...readOptions, signal: abort.signal }), { code: stop === "cancel" ? "REQUEST_CANCELLED" : "REQUEST_TIMEOUT" });
  await entered.promise; if (stop === "cancel") abort.abort(); else t.mock.timers.tick(1000);
  await pending; await flush(); assert.equal(cancelled, 1);
});
test("private read shares one auth refresh across concurrent reads", async () => {
  let renewals = 0; const gate = deferred();
  const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: async () => "old", recoverAccessToken: async () => { renewals++; await gate.promise; return "new"; } }), fetchImplementation: async (_url, init) => init.headers.get("Authorization") === "Bearer old" ? new Response("private error", { status: 401 }) : image() });
  const first = api.request(path, readOptions), second = api.request(path, readOptions); await flush(); gate.resolve();
  assert.equal((await first).dataUri, preview().dataUri); await second; assert.equal(renewals, 1);
});
test("private read rejects an unexpected response origin and closes its body", async () => {
  let cancelled = 0;
  const response = new Response(new ReadableStream({ cancel() { cancelled++; } }), { headers: headers() });
  Object.defineProperty(response, "url", { value: "https://another.invalid/content" });
  await assert.rejects(client({ fetchImplementation: async () => response }).request(path, readOptions), { code: "PRIVATE_IMAGE_REDIRECT_FORBIDDEN" }); assert.equal(cancelled, 1);
});
test("private read never decodes an unbounded error body", async () => {
  let reads = 0, cancelled = 0;
  const api = client({ fetchImplementation: async () => new Response(new ReadableStream({ pull() { reads++; }, cancel() { cancelled++; } }, { highWaterMark: 0 }), { status: 403 }) });
  await assert.rejects(api.request(path, readOptions), { status: 403 }); assert.equal(reads, 0); assert.equal(cancelled, 1);
});
for (const [candidate, options] of [[path + "?token=x", readOptions], ["https://external.invalid/x", readOptions], [path, { ...readOptions, auth: "optional" }], [path, { ...readOptions, method: "POST" }]]) {
  test(`private request rejects invalid scope ${candidate} ${options.method ?? options.auth}`, async () => {
    let sends = 0; await assert.rejects(client({ fetchImplementation: async () => { sends++; return image(); } }).request(candidate, options)); assert.equal(sends, 0);
  });
}
test("session swap while reading rejects completed bytes", async () => {
  let current = binding; const gate = deferred(), entered = deferred();
  const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: async () => "token", recoverAccessToken: async () => "token" }, () => current), fetchImplementation: async () => new Response(new ReadableStream({ async start(c) { entered.resolve(); await gate.promise; c.enqueue(png); c.close(); } }), { headers: headers() }) });
  const pending = assert.rejects(api.request(path, readOptions), { code: "REQUEST_SESSION_CHANGED" }); await entered.promise; current = "replacement-account-binding"; gate.resolve(); await pending;
});
test("session swap at headers cancels the unread private response", async () => {
  let current = binding, cancelled = 0;
  const api = client({ sessionProvider: syntheticSessionProvider({ readAccessToken: async () => "token", recoverAccessToken: async () => "token" }, () => current), fetchImplementation: async () => {
    current = "replacement-account-binding";
    return new Response(new ReadableStream({ cancel() { cancelled++; } }), { headers: headers() });
  } });
  await assert.rejects(api.request(path, readOptions), { code: "REQUEST_SESSION_CHANGED" }); assert.equal(cancelled, 1);
});

test("private controller requires confirmation and a real 204 acknowledgement", async t => {
  const calls = []; const c = controller({ client: { request: async (...args) => { calls.push(args); return preview(); }, requestWithMetadata: async (...args) => { calls.push(args); return { status: 204 }; } } }); t.after(() => c.dispose());
  await c.remove(); assert.equal(calls.length, 0); await c.load(); assert.equal(c.getState().phase, "ready");
  c.askRemoval(); assert.deepEqual(c.getState(), { phase: "confirming", dataUri: null }); assert.equal(calls.length, 1);
  c.cancelRemoval(); assert.equal(c.getState().phase, "idle"); c.askRemoval(); await c.remove(); assert.equal(c.getState().phase, "revoked");
  assert.equal(calls[1][0], path.slice(0, -8)); assert.equal(calls[1][1].method, "DELETE"); assert.equal(calls[1][1].replayPolicy, "never");
  await c.load(); assert.equal(calls.length, 2);
});
for (const reply of ["lost", 200, 202, 404]) test(`revocation ${reply} remains unknown until an explicit successful retry`, async t => {
  let writes = 0, reads = 0; const c = controller({ client: { request: async () => { reads++; return preview(); }, requestWithMetadata: async () => { writes++; if (writes > 1) return { status: 204 }; if (reply === "lost") throw Error("lost acknowledgement"); return { status: reply }; } } }); t.after(() => c.dispose());
  c.askRemoval(); await c.remove(); assert.equal(c.getState().phase, "unknown"); assert.equal(c.getState().dataUri, null);
  c.pause(); c.cancelRemoval(); await c.load(); assert.equal(reads, 0); assert.equal(writes, 1); assert.equal(c.getState().phase, "unknown");
  await c.remove(); assert.equal(c.getState().phase, "revoked"); assert.equal(writes, 2);
});
for (const action of ["pause", "dispose", "switch"]) test(`late preview cannot survive ${action}`, async () => {
  let current = binding; const gate = deferred(); const c = controller({ currentSessionBinding: () => current, client: { request: async () => gate.promise } });
  const pending = c.load(); if (action === "switch") current = "replacement-account-binding"; else c[action]();
  gate.resolve(preview()); await pending; assert.equal(c.getState().dataUri, null); assert.notEqual(c.getState().phase, "ready"); c.dispose();
});
test("background interruption of deletion retains uncertainty and discards its late acknowledgement", async () => {
  const gate = deferred(); const c = controller({ client: { requestWithMetadata: async () => gate.promise } }); c.askRemoval(); const pending = c.remove();
  c.pause(); gate.resolve({ status: 204 }); await pending; assert.equal(c.getState().phase, "unknown"); c.dispose();
});
test("repeated clicks cannot duplicate reads or writes", async () => {
  let reads = 0, writes = 0; const gate = deferred(); const c = controller({ client: { request: async () => { reads++; return gate.promise; }, requestWithMetadata: async () => { writes++; await flush(); return { status: 204 }; } } });
  const pending = c.load(); await c.load(); c.askRemoval(); assert.equal(c.getState().phase, "loading"); gate.resolve(preview()); await pending;
  c.askRemoval(); const removal = c.remove(); await c.remove(); await removal; assert.equal(reads, 1); assert.equal(writes, 1); c.dispose();
});
for (const duration of [500, 120000]) test(`preview expires at the shorter local/server lifetime (${duration})`, async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] }); const c = controller({ client: { request: async () => ({ ...preview(), expiresAt: new Date(Date.now() + duration).toISOString() }) } });
  await c.load(); assert.equal(c.getState().phase, "ready"); t.mock.timers.tick(Math.min(duration, 60000)); assert.deepEqual(c.getState(), { phase: "paused", dataUri: null }); c.dispose();
});
for (const result of [{ dataUri: "https://public.invalid/result.png", expiresAt: preview().expiresAt }, { ...preview(), expiresAt: "2020-01-01T00:00:00.000Z" }]) test("invalid preview is never exposed", async () => {
  const c = controller({ client: { request: async () => result } }); await c.load(); assert.deepEqual(c.getState(), { phase: "error", dataUri: null }); c.dispose();
});
for (const status of [401, 403, 404, 410, 503]) test(`private read failure ${status} has a safe local state`, async () => {
  const c = controller({ client: { request: async () => { throw new MobileApiError({ kind: "server", code: "SYNTHETIC", message: "untrusted", status }); } } });
  await c.load(); assert.deepEqual(c.getState(), { phase: status === 503 ? "error" : "unavailable", dataUri: null }); c.dispose();
});
test("image decode failure removes bytes and permits a manual retry", async () => {
  const c = controller(); await c.load(); c.imageFailed(); assert.deepEqual(c.getState(), { phase: "error", dataUri: null }); await c.load(); assert.equal(c.getState().phase, "ready"); c.dispose();
});
