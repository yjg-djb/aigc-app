import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createMobileNativeGateway } from "../../server/auth/mobileNativeGateway.ts";

async function fixture(t, { quota = true, provider = () => new Response(JSON.stringify({ authorization_code: "synthetic-code" }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }) } = {}) {
  const calls = [], quotas = [];
  const handler = createMobileNativeGateway({ issuer: "https://identity.example/realms/ido", gatewayClientId: "gateway", gatewaySecret: "s".repeat(40),
    mobileClientId: "ido-mobile", quotaSecret: randomBytes(32), quota: { reserve: async keys => { quotas.push(keys); if (quota instanceof Error) throw quota; return quota; } },
    networkIdentity: request => request.socket.remoteAddress,
    fetch: async (url, options) => { calls.push({ url, options }); return provider(); } });
  const server = createServer((request, reply) => { void handler(request, reply); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const form = new URLSearchParams({ client_id: "ido-mobile", response_type: "code", login_hint: "+8613800138000", password: "synthetic-password",
    code_challenge: "A".repeat(43), code_challenge_method: "S256" });
  return { calls, quotas, form, async post(body = form, headers = {}) {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/realms/ido/ido-native-public/challenge`, { method: "POST", body,
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers } });
    return { status: result.status, body: await result.json(), cache: result.headers.get("cache-control") };
  } };
}
test("gateway owns destination/client credentials and reserves hashed quotas", async t => {
  const f = await fixture(t); const result = await f.post();
  assert.equal(result.status, 200); assert.equal(result.cache, "no-store");
  assert.equal(f.calls[0].url, "https://identity.example/realms/ido/ido-native/challenge");
  const forwarded = new URLSearchParams(f.calls[0].options.body);
  assert.equal(forwarded.get("client_id"), "gateway"); assert.equal(forwarded.get("target_client_id"), "ido-mobile");
  assert.equal(f.calls[0].options.redirect, "error"); assert.equal(f.quotas[0].length, 3);
  assert.ok(f.quotas[0].every(key => /^[0-9a-f]{64}$/u.test(key.key)));
});
test("quota denial/storage failure never contacts identity provider", async t => {
  for (const [quota, status] of [[false, 429], [new Error("private-storage-details"), 503]]) {
    const f = await fixture(t, { quota }); const result = await f.post(); assert.equal(result.status, status); assert.equal(f.calls.length, 0);
    assert.ok(!JSON.stringify(result).includes("private-storage-details"));
  }
});
test("duplicate parameters, client injection and browser credentials fail closed", async t => {
  const f = await fixture(t);
  const duplicate = new URLSearchParams(f.form); duplicate.append("client_id", "evil"); assert.equal((await f.post(duplicate)).status, 400);
  const injected = new URLSearchParams(f.form); injected.set("target_client_id", "admin"); assert.equal((await f.post(injected)).status, 400);
  for (const headers of [{ Cookie: "sso=private" }, { Authorization: "Bearer private" }, { Origin: "https://evil.example" }]) assert.equal((await f.post(f.form, headers)).status, 400);
  assert.equal(f.calls.length, 0);
});
test("provider errors, unexpected tokens and oversized bodies cannot leak", async t => {
  for (const body of [{ authorization_code: "code", access_token: "private-token" }, { error: "invalid_client", error_description: "private-description" }, { data: "x".repeat(17000) }]) {
    const f = await fixture(t, { provider: () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }) });
    assert.deepEqual((await f.post()).body, { error: "temporarily_unavailable" });
  }
});
