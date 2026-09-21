import assert from "node:assert/strict";
import test from "node:test";
import { prepareConsumerSessionPolicy, verifyConsumerSessionPolicyChange } from "../../ops/mobile-candidate/consumer-session-policy-guard.mjs";

const name = "ido-candidate-34bcd68236c945dcaa6c181b1d505867";
function snapshot() {
  return [name, "master", "ido-store", "ido-platform"].map((realm, index) => ({
    realm: { id: `realm-${index}`, realm, enabled: true, ssoSessionIdleTimeout: 300, ssoSessionMaxLifespan: 600, accessTokenLifespan: 60, revokeRefreshToken: true, refreshTokenMaxReuse: 0, attributes: {}, loginTheme: "original" },
    clients: [{ id: `client-${index}`, clientId: index === 0 ? "ido-mobile" : `${realm}-client`, enabled: true, attributes: {}, redirectUris: ["synthetic://callback"], secret: "synthetic-never-printed" }],
  }));
}
function changed(before) { const result = structuredClone(before); Object.assign(result[0].realm, { ssoSessionIdleTimeout: 2592000, ssoSessionMaxLifespan: 7776000 }); return result; }
test("prepares only the approved two fields without modifying input or returning secrets", () => {
  const before = snapshot(), original = structuredClone(before), result = prepareConsumerSessionPolicy(before);
  assert.deepEqual(before, original); assert.deepEqual(result.request, { method: "PUT", path: `/admin/realms/${name}`, body: { ssoSessionIdleTimeout: 2592000, ssoSessionMaxLifespan: 7776000 } });
  assert.equal(result.maintenanceAuthorized, false); assert.equal(result.onlineApplied, false);
  assert.equal(JSON.stringify(result).includes("synthetic-never-printed"), false); assert.ok(Object.isFrozen(result.request.body));
});
test("verifies exact readback and generates a two-field rollback only", () => {
  const before = snapshot(), after = changed(before), result = verifyConsumerSessionPolicyChange(before, after);
  assert.deepEqual(result.rollback.body, { ssoSessionIdleTimeout: 300, ssoSessionMaxLifespan: 600 });
  assert.notEqual(result.beforeSha256, result.afterSha256); assert.equal(result.onlineApplied, false);
  assert.equal(JSON.stringify(result).includes("synthetic-never-printed"), false);
});
for (const key of ["ssoSessionIdleTimeout", "ssoSessionMaxLifespan", "accessTokenLifespan", "revokeRefreshToken", "refreshTokenMaxReuse"]) {
  test(`rejects drift in baseline ${key}`, () => { const before = snapshot(); before[0].realm[key] = "changed"; assert.throws(() => prepareConsumerSessionPolicy(before), { code: "SESSION_POLICY_BASELINE_CHANGED" }); });
}
for (const key of ["client.session.idle.timeout", "client.session.max.lifespan", "access.token.lifespan"]) {
  test(`rejects client override ${key}, even zero`, () => { const before = snapshot(); before[0].clients[0].attributes[key] = "0"; assert.throws(() => prepareConsumerSessionPolicy(before), { code: "SESSION_POLICY_OVERRIDE_REQUIRES_REVIEW" }); });
}
test("rejects realm-level client session override", () => {
  for (const key of ["clientSessionIdleTimeout", "clientSessionMaxLifespan"]) for (const value of [1, -1, "0", null, false]) {
    const before = snapshot(); before[0].realm[key] = value;
    assert.throws(() => prepareConsumerSessionPolicy(before), { code: "SESSION_POLICY_OVERRIDE_REQUIRES_REVIEW" });
  }
  for (const key of ["clientSessionIdleTimeout", "clientSessionMaxLifespan"]) {
    const before = snapshot(); before[0].realm.attributes[key] = 0;
    assert.throws(() => prepareConsumerSessionPolicy(before), { code: "SESSION_POLICY_OVERRIDE_REQUIRES_REVIEW" });
  }
});
test("preserves real Keycloak numeric-zero inherited realm defaults", () => {
  const before = snapshot();
  Object.assign(before[0].realm, { clientSessionIdleTimeout: 0, clientSessionMaxLifespan: 0 });
  assert.equal(prepareConsumerSessionPolicy(before).status, "offline_review_ready");
  const after = changed(before);
  assert.equal(verifyConsumerSessionPolicyChange(before, after).status, "supplied_readback_matches");
  delete after[0].realm.clientSessionIdleTimeout;
  assert.throws(() => verifyConsumerSessionPolicyChange(before, after));
});
test("requires all protected realms, unique client IDs and an enabled mobile client", () => {
  const bad = [snapshot().slice(0, 3), [snapshot()[0], snapshot()[0], ...snapshot().slice(2)]];
  for (const input of bad) assert.throws(() => prepareConsumerSessionPolicy(input));
  const duplicate = snapshot(); duplicate[0].clients.push(structuredClone(duplicate[0].clients[0])); assert.throws(() => prepareConsumerSessionPolicy(duplicate));
  const missing = snapshot(); missing[0].clients = []; assert.throws(() => prepareConsumerSessionPolicy(missing));
  const disabled = snapshot(); disabled[0].clients[0].enabled = false; assert.throws(() => prepareConsumerSessionPolicy(disabled));
});
for (const realmIndex of [0, 1, 2, 3]) test(`rejects unrelated realm or client changes in realm ${realmIndex}`, () => {
  const before = snapshot();
  for (const mutate of [entry => { entry.realm.loginTheme = "changed"; }, entry => { entry.clients[0].redirectUris.push("https://foreign.invalid"); }, entry => { entry.clients[0].secret = "rotated"; }, entry => { entry.clients = []; }]) {
    const after = changed(before); mutate(after[realmIndex]); assert.throws(() => verifyConsumerSessionPolicyChange(before, after), { code: "SESSION_POLICY_UNEXPECTED_CHANGE" });
  }
});
test("rejects incomplete update and produces no rollback on drift", () => {
  const before = snapshot(), after = changed(before); after[0].realm.ssoSessionMaxLifespan = 600;
  assert.throws(() => verifyConsumerSessionPolicyChange(before, after), { code: "SESSION_POLICY_UNEXPECTED_CHANGE" });
});
test("normalizes only realm/client ordering while detecting all other changes", () => {
  const before = snapshot(), after = changed(before).reverse();
  assert.equal(verifyConsumerSessionPolicyChange(before, after).status, "supplied_readback_matches");
  assert.equal(prepareConsumerSessionPolicy(before).snapshotSha256, prepareConsumerSessionPolicy([...before].reverse()).snapshotSha256);
});
test("rejects malformed attributes instead of interpreting them as no overrides", () => {
  for (const value of [null, "", [], 0]) {
    const realm = snapshot(); realm[0].realm.attributes = value; assert.throws(() => prepareConsumerSessionPolicy(realm));
    const client = snapshot(); client[0].clients[0].attributes = value; assert.throws(() => prepareConsumerSessionPolicy(client));
  }
});
