import assert from "node:assert/strict";
import test from "node:test";
import { createConsumerSessionAdmin } from "../../ops/mobile-candidate/consumer-session-admin.mjs";

const target = "ido-candidate-34bcd68236c945dcaa6c181b1d505867";
function fixture() {
  const f = { clock: 1000, deleted: false, allowed: true, absent: true, invalid: "invalid_client", old: 401,
    id: "00000000-0000-4000-8000-000000000001", calls: [], waits: [], lostDelete: false };
  f.client = createConsumerSessionAdmin({ runId: "a".repeat(24), secret: Buffer.alloc(32, 1),
    now: () => f.clock, sleep: async ms => { f.waits.push(ms); f.clock += ms; },
    assertMaintenance: async () => f.allowed, assertOwnedAdministrator: async () => f.allowed,
    verifyAdministratorAbsent: async () => f.absent,
    transport: async (path, method, body, bearer) => {
      f.calls.push({ path, method, bearer });
      if (path.endsWith("/token")) {
        assert.equal(bearer, null);
        return f.deleted ? { status: 401, value: { error: f.invalid } }
          : { status: 200, value: { access_token: "synthetic-private-token", expires_in: 120 } };
      }
      if (path.includes("?clientId=")) return { status: 200, value: [{ id: f.id, clientId: "session-maintenance-" + "a".repeat(24) }] };
      if (method === "DELETE") { f.deleted = true; if (f.lostDelete) throw Error("synthetic-secret"); return { status: 204 }; }
      if (f.deleted) return { status: f.old === "expiry" ? (f.clock >= 123000 ? 401 : 200) : f.old };
      return { status: 200, value: { realm: target } };
    } });
  return f;
}
test("authenticates owned administrator and proves deletion plus old/new token rejection", async () => {
  const f = fixture(); assert.equal(await f.client.authenticate(), true);
  assert.equal((await f.client.request(`/admin/realms/${target}`)).status, 200);
  const result = await f.client.revoke(); assert.equal(result.adminRevoked, true); assert.equal(result.handoffRequired, false);
  assert.equal(JSON.stringify(result).includes("synthetic"), false);
  await f.client.revoke(); assert.equal(f.calls.filter(c => c.method === "DELETE").length, 1);
  await assert.rejects(f.client.request(`/admin/realms/${target}`));
});
test("rejects wrong scope and writes outside the approved fields", async () => {
  const f = fixture(); await f.client.authenticate(); const before = f.calls.length;
  for (const [path, method, body] of [["https://foreign.invalid", "GET"], ["/admin/realms/master", "PUT", {}],
    [`/admin/realms/${target}`, "PUT", { ssoSessionIdleTimeout: 2592000, ssoSessionMaxLifespan: 7776000, enabled: false }]]) {
    await assert.rejects(f.client.request(path, method, body));
  }
  assert.equal(f.calls.length, before);
});
test("missing ownership prevents authentication and cleanup writes", async () => {
  const f = fixture(); f.allowed = false; await assert.rejects(f.client.authenticate());
  assert.equal((await f.client.revoke()).handoffRequired, true); assert.equal(f.calls.length, 0);
});
test("administrator ID drift refuses deletion", async () => {
  const f = fixture(); await f.client.authenticate(); f.id = "00000000-0000-4000-8000-000000000002";
  assert.equal((await f.client.revoke()).adminRevoked, false); assert.equal(f.deleted, false);
});
test("lost delete response is not replayed or reported as success", async () => {
  const f = fixture(); await f.client.authenticate(); f.lostDelete = true;
  assert.equal((await f.client.revoke()).handoffRequired, true);
  await f.client.revoke(); assert.equal(f.calls.filter(c => c.method === "DELETE").length, 1);
});
test("generic auth error and unverified database absence are not revocation evidence", async () => {
  for (const change of [f => { f.invalid = "invalid_request"; }, f => { f.absent = false; }]) {
    const f = fixture(); await f.client.authenticate(); change(f);
    assert.equal((await f.client.revoke()).adminRevoked, false);
  }
});
test("waits for old token expiry in bounded intervals", async () => {
  const f = fixture(); await f.client.authenticate(); f.old = "expiry";
  assert.equal((await f.client.revoke()).adminRevoked, true);
  assert.ok(f.waits.length > 1 && f.waits.every(ms => ms <= 30000));
});
test("old token still usable after expiry requires handoff", async () => {
  const f = fixture(); await f.client.authenticate(); f.old = 200;
  assert.equal((await f.client.revoke()).handoffRequired, true);
});
test("expired session cannot silently refresh or issue policy requests", async () => {
  const f = fixture(); await f.client.authenticate(); f.clock = 130000;
  const before = f.calls.length; await assert.rejects(f.client.request(`/admin/realms/${target}`));
  await assert.rejects(f.client.authenticate()); assert.equal(f.calls.length, before);
});
