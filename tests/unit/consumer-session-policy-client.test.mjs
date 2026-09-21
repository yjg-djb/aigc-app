import assert from "node:assert/strict";
import test from "node:test";
import { createConsumerSessionPolicyClient } from "../../ops/mobile-candidate/consumer-session-policy-client.mjs";
import { prepareConsumerSessionPolicy, verifyConsumerSessionPolicyChange } from "../../ops/mobile-candidate/consumer-session-policy-guard.mjs";

const realm = "ido-candidate-34bcd68236c945dcaa6c181b1d505867";
function fixture() {
  const rows = [realm, "master", "ido-store", "ido-platform"].map((name, index) => ({
    realm: { realm: name, id: `realm-${index}`, enabled: true, ssoSessionIdleTimeout: 300,
      ssoSessionMaxLifespan: 600, accessTokenLifespan: 60, revokeRefreshToken: true, refreshTokenMaxReuse: 0 },
    clients: Array.from({ length: index === 0 ? 103 : 1 }, (_, number) => ({ id: `client-${index}-${number}`,
      clientId: number === 0 && index === 0 ? "ido-mobile" : `name-${index}-${number}`, enabled: true,
      attributes: {}, secret: "synthetic-private-value", redirectUris: ["synthetic://return"] })),
  }));
  const f = { rows, calls: [], cap: 100, allowed: true, afterPut: () => {}, transform: value => value };
  f.request = async (path, method, body) => {
    f.calls.push({ path, method, body });
    const url = new URL(path, "http://fixture.invalid"), parts = url.pathname.split("/");
    const entry = rows.find(item => item.realm.realm === parts[3]);
    assert.ok(entry);
    let response;
    if (method === "PUT") {
      assert.equal(parts.length, 4); Object.assign(entry.realm, body);
      await f.afterPut(); return { status: 204 };
    }
    assert.equal(method, "GET");
    if (parts.length === 4) response = entry.realm;
    else if (parts.length === 6) response = entry.clients.find(c => c.id === parts[5]);
    else {
      const first = Number(url.searchParams.get("first"));
      assert.equal(url.searchParams.get("max"), "100");
      response = entry.clients.slice(first, first + f.cap).map(({ id, clientId }) => ({ id, clientId }));
    }
    return f.transform({ status: 200, value: structuredClone(response) }, path);
  };
  f.client = createConsumerSessionPolicyClient({ request: f.request, assertMaintenance: async () => f.allowed });
  return f;
}

test("reads every client page and full representation twice", async () => {
  const f = fixture(), snapshot = await f.client.readPolicySnapshot();
  assert.equal(snapshot[0].clients.length, 103);
  assert.equal(snapshot[0].clients[0].secret, "synthetic-private-value");
  assert.equal(f.calls.filter(c => c.path.endsWith("clients?first=103&max=100")).length, 2);
  assert.ok(f.calls.every(c => c.method === "GET"));
});
test("continues after short server-capped pages", async () => {
  const f = fixture(); f.cap = 7;
  assert.equal((await f.client.readPolicySnapshot())[0].clients.length, 103);
});
test("rejects repeated pages instead of hanging or silently dropping duplicates", async () => {
  const f = fixture();
  f.transform = (r, p) => p.includes("first=100") ? { status: 200, value: [{ id: "client-0-0", clientId: "ido-mobile" }] } : r;
  await assert.rejects(f.client.readPolicySnapshot(), /SESSION_POLICY_PRIVATE_API_REFUSED/u);
});
test("rejects a full representation belonging to another client", async () => {
  const f = fixture();
  f.transform = (r, p) => p.endsWith("clients/client-0-0") ? { status: 200, value: { ...r.value, id: "wrong" } } : r;
  await assert.rejects(f.client.readPolicySnapshot());
});
test("detects changes between the two complete reads", async () => {
  const f = fixture(); let reads = 0;
  f.transform = (r, p) => {
    if (p === `/admin/realms/${realm}` && ++reads === 2) r.value.accessTokenLifespan = 100;
    return r;
  };
  await assert.rejects(f.client.readPolicySnapshot());
});
test("denied maintenance performs no HTTP operation", async () => {
  const f = fixture(); f.allowed = false;
  await assert.rejects(f.client.readPolicySnapshot()); assert.equal(f.calls.length, 0);
});
test("writes only the two approved fields and verifies through the existing guard", async () => {
  const f = fixture(), before = await f.client.readPolicySnapshot();
  const plan = prepareConsumerSessionPolicy(before);
  await f.client.applyPolicy(plan.request);
  const after = await f.client.readPolicySnapshot();
  assert.equal(verifyConsumerSessionPolicyChange(before, after).status, "supplied_readback_matches");
  assert.equal(f.calls.filter(c => c.method === "PUT").length, 1);
  await assert.rejects(f.client.applyPolicy(plan.request));
});
test("lost PUT acknowledgement is never retried and can be resolved by readback", async () => {
  const f = fixture(), before = await f.client.readPolicySnapshot(), plan = prepareConsumerSessionPolicy(before);
  f.afterPut = () => { throw Error("synthetic-private-value"); };
  await assert.rejects(f.client.applyPolicy(plan.request), error => !error.message.includes("synthetic-private-value"));
  await assert.rejects(f.client.applyPolicy(plan.request));
  assert.equal(f.calls.filter(c => c.method === "PUT").length, 1);
  assert.equal(verifyConsumerSessionPolicyChange(before, await f.client.readPolicySnapshot()).status, "supplied_readback_matches");
});
test("rejects extra fields and another realm without a write", async () => {
  for (const mutate of [p => { p.body.accessTokenLifespan = 999; }, p => { p.path = "/admin/realms/master"; }]) {
    const f = fixture(), plan = structuredClone(prepareConsumerSessionPolicy(await f.client.readPolicySnapshot()).request);
    mutate(plan); await assert.rejects(f.client.applyPolicy(plan));
    assert.equal(f.calls.filter(c => c.method === "PUT").length, 0);
  }
});
test("upstream errors and overlarge data expose only a fixed error", async () => {
  for (const transform of [() => { throw Error("synthetic-private-value"); },
    r => ({ ...r, value: { ...r.value, secret: "x".repeat(9 * 1024 * 1024) } })]) {
    const f = fixture(); f.transform = transform;
    await assert.rejects(f.client.readPolicySnapshot(), { message: "SESSION_POLICY_PRIVATE_API_REFUSED" });
  }
});
