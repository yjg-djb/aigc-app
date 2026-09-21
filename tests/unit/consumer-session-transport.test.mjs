import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { createConsumerSessionTransport } from "../../ops/mobile-candidate/consumer-session-transport.mjs";
import { runConsumerSessionMaintenance } from "../../ops/mobile-candidate/consumer-session-controller.mjs";
import { ConsumerSessionMaintenanceFailed } from "../../ops/mobile-candidate/consumer-session-maintenance-flow.mjs";
import { decryptSessionBaseline } from "../../ops/mobile-candidate/consumer-session-baseline.mjs";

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
for (const fault of ["none", "lost-put-response", "backup", "corrupt-baseline"]) test(`controller with real loopback HTTP: ${fault}`, async () => {
  const rows = [target, "master", "ido-store", "ido-platform"].map((realm, i) => ({
    realm: { id: `realm-${i}`, realm, enabled: true, ssoSessionIdleTimeout: 300, ssoSessionMaxLifespan: 600,
      accessTokenLifespan: 60, revokeRefreshToken: true, refreshTokenMaxReuse: 0 },
    clients: [{ id: `client-${i}`, clientId: i === 0 ? "ido-mobile" : `name-${i}`, enabled: true }],
  }));
  const adminId = "00000000-0000-4000-8000-000000000001";
  rows[1].clients.push({ id: adminId, clientId: form.client_id, enabled: true });
  let deleted = false, writes = 0, deletes = 0, encrypted, created = false, open = true;
  const events = [];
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
    const transport = createConsumerSessionTransport(async (url, options) => {
      assert.ok(url.startsWith("http://127.0.0.1:8080/"));
      const response = await fetch(url.replace(":8080/", `:${server.address().port}/`), options);
      if (options.method === "PUT" && fault === "lost-put-response") {
        await response.body?.cancel(); throw Error("synthetic-lost-response");
      }
      return response;
    });
    const binding = { runtimeSha256: "b".repeat(64), manifestSha256: "c".repeat(64), identityVolume: "fixture" };
    const runId = "a".repeat(24), key = Buffer.alloc(32, 2), secret = Buffer.alloc(32, 1);
    const host = {
      assertMaintenanceAuthorization: async () => true,
      assertLeaseAndBinding: async actual => { assert.deepEqual(actual, binding); return true; },
      inspectEntry: async () => ({ admissionOpen: open }),
      verifyReady: async expected => open === expected, verifyIdle: async () => true,
      verifyRestartPrerequisites: async () => true, journalIntent: async stage => { events.push(stage); },
      closeAdmission: async () => { open = false; }, openAdmission: async () => { open = true; },
      stopCurrentRuntime: async () => {}, verifyAllStopped: async () => true,
      startIdentityDatabase: async () => {}, backupAndVerifyRestore: async () => fault !== "backup",
      startTemporaryAdmin: async (name, supplied) => {
        assert.equal(name, form.client_id); assert.equal(supplied.toString("hex"), form.client_secret); created = true;
      },
      assertOwnedAdministrator: async name => created && name === form.client_id,
      verifyAdministratorAbsent: async () => deleted,
      verifyOriginalIdentityPreserved: async () => true,
      stopOfflineResources: async () => {}, verifyNoOfflineWriters: async () => true,
      restoreCurrentRuntimeClosed: async () => { open = false; },
      closeOwnedAdmissionOnFailure: async () => { open = false; },
    };
    let report;
    try {
      report = await runConsumerSessionMaintenance({ host, binding, runId, secret, key, transport,
        store: { writeNew: async bytes => { assert.equal(encrypted, undefined); encrypted = Buffer.from(bytes); },
          read: async () => { const bytes = Buffer.from(encrypted); if (fault === "corrupt-baseline") bytes[bytes.length - 1] ^= 1; return bytes; } } });
      assert.equal(fault, "none");
    } catch (error) {
      assert.ok(error instanceof ConsumerSessionMaintenanceFailed); assert.notEqual(fault, "none"); report = error.report;
    }
    const applied = ["none", "lost-put-response"].includes(fault);
    assert.equal(report.status, fault === "none" ? "policy-applied-runtime-restored" : "failed");
    assert.equal(report.policyState, applied ? "applied" : "not_attempted");
    assert.equal(writes, applied ? 1 : 0); assert.equal(deletes, fault === "backup" ? 0 : 1);
    assert.equal(created, fault !== "backup"); assert.equal(open, true);
    assert.equal(report.runtimeRestored, true); assert.equal(report.handoffRequired, false);
    if (applied) {
      const baseline = decryptSessionBaseline(encrypted, key, { ...binding, runId });
      assert.equal(baseline.snapshot.find(v => v.realm.realm === target).realm.ssoSessionIdleTimeout, 300);
      assert.ok(events.indexOf("backup-and-restore-rehearsal") < events.indexOf("start-admin"));
      assert.ok(events.indexOf("seal-baseline") < events.indexOf("apply-policy"));
      assert.ok(events.indexOf("revoke-admin") < events.indexOf("remove-offline"));
    }
    assert.deepEqual(secret, Buffer.alloc(32, 1)); assert.deepEqual(key, Buffer.alloc(32, 2));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
