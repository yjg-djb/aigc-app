import assert from "node:assert/strict";
import test from "node:test";
import { createFirstPartyChallengeTransport } from "../spikes/first-party-phone-auth/src/firstPartyChallengeTransport.ts";
const configuration = { issuer: "https://identity.example/realms/ido", endpoint: "https://identity.example/realms/ido/native/challenge", clientId: "ido-mobile" };
const input = { kind: "password", username: "synthetic-user", password: "synthetic+password&", codeChallenge: "a".repeat(43) };
const response = (body = { authorization_code: "synthetic-code" }, headers = {}) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
test("credentials only go to pinned realm POST body without cookies or retries", async () => {
  let calls = 0;
  const send = createFirstPartyChallengeTransport(configuration, { fetch: async (url, options) => {
    calls++; assert.equal(url, configuration.endpoint); assert.equal(options.redirect, "error"); assert.equal(options.credentials, "omit");
    const body = new URLSearchParams(options.body); assert.equal(body.get("password"), input.password); assert.equal(body.has("grant_type"), false);
    return response();
  } });
  assert.equal((await send(input, new AbortController().signal)).kind, "code"); assert.equal(calls, 1);
});
test("unsafe endpoints are rejected before any request", () => {
  for (const endpoint of ["http://identity.example/realms/ido/native", "https://other.example/realms/ido/native", "https://identity.example/realms/ido-other/native", "https://identity.example/realms/ido/native?x=1"]) {
    assert.throws(() => createFirstPartyChallengeTransport({ ...configuration, endpoint }), { code: "UNAVAILABLE" });
  }
});
test("HTML, cacheable and oversized responses fail closed", async () => {
  for (const headers of [{ "Content-Type": "text/html" }, { "Cache-Control": "public" }, { "Content-Length": "16385" }]) {
    const send = createFirstPartyChallengeTransport(configuration, { fetch: async () => response({}, headers) });
    await assert.rejects(send(input, new AbortController().signal), { code: "PROTOCOL" });
  }
});
test("body hangs and ignored abort signals cannot keep a request pending", async () => {
  const send = createFirstPartyChallengeTransport(configuration, { timeoutMs: 10, fetch: async () => ({ headers: new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" }), text: () => new Promise(() => {}) }) });
  await assert.rejects(send(input, new AbortController().signal), { code: "UNAVAILABLE" });
});
test("explicit cancellation rejects even a transport ignoring abort", async () => {
  const controller = new AbortController();
  const send = createFirstPartyChallengeTransport(configuration, { fetch: () => new Promise(() => {}) });
  const pending = send(input, controller.signal); controller.abort();
  await assert.rejects(pending, { code: "CANCELLED" });
});
