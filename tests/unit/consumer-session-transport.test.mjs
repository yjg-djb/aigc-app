import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { createConsumerSessionTransport } from "../../ops/mobile-candidate/consumer-session-transport.mjs";
import { createConsumerSessionAdmin } from "../../ops/mobile-candidate/consumer-session-admin.mjs";
import { createConsumerSessionPolicyClient } from "../../ops/mobile-candidate/consumer-session-policy-client.mjs";
import { prepareConsumerSessionPolicy, verifyConsumerSessionPolicyChange } from "../../ops/mobile-candidate/consumer-session-policy-guard.mjs";
import { sealAndVerifySessionBaseline } from "../../ops/mobile-candidate/consumer-session-baseline.mjs";

const target = "ido-candidate-34bcd68236c945dcaa6c181b1d505867", root = `/admin/realms/${target}`;
const tokenPath = "/realms/master/protocol/openid-connect/token";
const form = { grant_type: "client_credentials", client_id: "session-maintenance-" + "a".repeat(24), client_secret: "01".repeat(32) };
test("fixed loopback, timeout signal and no redirects on authenticated requests", async () => {
  let seen;
  const request = createConsumerSessionTransport(async (url, options) => { seen = { url, options }; return Response.json({ ok: true }); });
  assert.equal((await request(root, "GET", undefined, "fixture-token")).status, 200);
  assert.equal(seen.url, `http://127.0.0.1:8080${root}`); assert.equal(seen.options.redirect, "error");
  assert.ok(seen.options.signal instanceof AbortSignal); assert.equal(seen.options.headers.Authorization, "Bearer fixture-token");
});
test("unapproved paths, malformed bearer and extra write fields never reach fetch", async () => {
  let calls = 0; const request = createConsumerSessionTransport(async () => { calls++; });
  for (const path of ["https://foreign.invalid", "//foreign.invalid", root + "/../master", root + "%2fclients", root + "#fragment"])
    await assert.rejects(request(path, "GET", undefined, "fixture-token"));
  await assert.rejects(request(root, "GET", undefined, "token\r\nX: leaked"));
  await assert.rejects(request(root, "PUT", { enabled: true }, "fixture-token")); assert.equal(calls, 0);
});
test("only the standard invalid_client code survives an authentication error", async () => {
  const request = createConsumerSessionTransport(async () => Response.json({ error: "invalid_client", error_description: "secret", access_token: "secret" }, { status: 401 }));
  assert.deepEqual(await request(tokenPath, "POST", form, null, true), { status: 401, value: { error: "invalid_client" } });
  const generic = createConsumerSessionTransport(async () => Response.json({ error: "invalid_request", secret: "hidden" }, { status: 400 }));
  assert.deepEqual(await generic(tokenPath, "POST", form, null, true), { status: 400 });
});
test("redirect, non-JSON, invalid UTF8 and oversized bodies fail closed", async () => {
  for (const response of [new Response(null, { status: 302, headers: { location: "https://foreign.invalid" } }),
    new Response("secret", { headers: { "content-type": "text/html" } }),
    new Response(new Uint8Array([255]), { headers: { "content-type": "application/json" } }),
    Response.json({ secret: "x".repeat(1024 * 1024) })]) {
    await assert.rejects(createConsumerSessionTransport(async () => response)(root, "GET", undefined, "token"), { message: "SESSION_TRANSPORT_REFUSED" });
  }
});
test("network failures expose a fixed error and never retry", async () => {
  let calls = 0;
  const request = createConsumerSessionTransport(async () => { calls++; throw Error("secret-request-body"); });
  await assert.rejects(request(root, "GET", undefined, "token"), { message: "SESSION_TRANSPORT_REFUSED" }); assert.equal(calls, 1);
});
test("real loopback HTTP composes authentication, snapshots, encryption, two-field update and revocation", async () => {
  const rows = [target, "master", "ido-store", "ido-platform"].map((realm, i) => ({
    realm: { id: `realm-${i}`, realm, enabled: true, ssoSessionIdleTimeout: 300, ssoSessionMaxLifespan: 600,
      accessTokenLifespan: 60, revokeRefreshToken: true, refreshTokenMaxReuse: 0 },
    clients: [{ id: `client-${i}`, clientId: i === 0 ? "ido-mobile" : `name-${i}`, enabled: true }],
  }));
  const adminId = "00000000-0000-4000-8000-000000000001";
  rows[1].clients.push({ id: adminId, clientId: form.client_id, enabled: true });
  let deleted = false, writes = 0, deletes = 0, encrypted;
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const reply = (status, value) => { res.writeHead(status, { "content-type": "application/json" }); res.end(value === undefined ? undefined : JSON.stringify(value)); };
    if (req.url === tokenPath) {
      const input = new URLSearchParams(raw);
      if (deleted || input.get("client_secret") !== form.client_secret) return reply(401, { error: "invalid_client", error_description: "not-forwarded" });
      return reply(200, { access_token: "fixture-token", expires_in: 120 });
    }
    if (deleted || req.headers.authorization !== "Bearer fixture-token") return reply(401, {});
    const url = new URL(req.url, "http://fixture.invalid"), parts = url.pathname.split("/"), row = rows.find(v => v.realm.realm === parts[3]);
    if (!row) return reply(404, {});
    if (req.method === "DELETE" && parts[5] === adminId) { deletes++; deleted = true; return reply(204); }
    if (req.method === "PUT" && parts.length === 4 && parts[3] === target) { writes++; Object.assign(row.realm, JSON.parse(raw)); return reply(204); }
    if (parts.length === 4) return reply(200, row.realm);
    if (parts.length === 6) return reply(200, row.clients.find(v => v.id === parts[5]));
    if (url.searchParams.has("clientId")) return reply(200, row.clients.filter(v => v.clientId === url.searchParams.get("clientId")));
    return reply(200, row.clients.slice(Number(url.searchParams.get("first")), Number(url.searchParams.get("first")) + 100));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  try {
    // Only the test maps the fixed endpoint to its ephemeral loopback fixture.
    const transport = createConsumerSessionTransport((url, options) => {
      assert.ok(url.startsWith("http://127.0.0.1:8080/"));
      return fetch(url.replace(":8080/", `:${server.address().port}/`), options);
    });
    const admin = createConsumerSessionAdmin({ runId: "a".repeat(24), secret: Buffer.alloc(32, 1), transport,
      assertMaintenance: async () => true, assertOwnedAdministrator: async () => true, verifyAdministratorAbsent: async () => deleted });
    await admin.authenticate();
    const client = createConsumerSessionPolicyClient({ request: admin.request, assertMaintenance: async () => true });
    const before = await client.readPolicySnapshot(), plan = prepareConsumerSessionPolicy(before);
    assert.equal(await sealAndVerifySessionBaseline({ snapshot: before, expectedSha256: plan.snapshotSha256,
      key: Buffer.alloc(32, 2), context: { runId: "a".repeat(24), runtimeSha256: "b".repeat(64), manifestSha256: "c".repeat(64), identityVolume: "fixture" },
      store: { assertLease: async () => true, writeNew: async bytes => { assert.equal(encrypted, undefined); encrypted = Buffer.from(bytes); }, read: async () => Buffer.from(encrypted) } }), true);
    await client.applyPolicy(plan.request);
    assert.equal(verifyConsumerSessionPolicyChange(before, await client.readPolicySnapshot()).status, "supplied_readback_matches");
    assert.equal((await admin.revoke()).adminRevoked, true); assert.equal(writes, 1); assert.equal(deletes, 1);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
