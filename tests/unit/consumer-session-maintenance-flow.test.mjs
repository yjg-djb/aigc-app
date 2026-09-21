import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { sealAndVerifySessionBaseline } from "../../ops/mobile-candidate/consumer-session-baseline.mjs";
import { executeConsumerSessionMaintenance, ConsumerSessionMaintenanceFailed } from "../../ops/mobile-candidate/consumer-session-maintenance-flow.mjs";

const binding = { runtimeSha256: "a".repeat(64), manifestSha256: "b".repeat(64), identityVolume: "synthetic-current-identity" };
function fixture({ opened = true, fault = "", uncertainApplied = false, lostLease = false } = {}) {
  const events = [], mutations = [];
  let failed = false, open = opened;
  const snapshots = ["ido-candidate-34bcd68236c945dcaa6c181b1d505867", "master", "ido-store", "ido-platform"].map((realm, i) => ({
    realm: { id: `realm-${i}`, realm, enabled: true, ssoSessionIdleTimeout: 300, ssoSessionMaxLifespan: 600, accessTokenLifespan: 60, revokeRefreshToken: true, refreshTokenMaxReuse: 0 },
    clients: [{ id: `client-${i}`, clientId: i ? `${realm}-client` : "ido-mobile", enabled: true }],
  }));
  const event = name => { events.push(name); if (name === fault && !failed) { failed = true; throw Error("synthetic-secret-must-not-escape"); } return true; };
  const mutate = name => { mutations.push(name); return event(name); };
  const ops = {
    assertMaintenanceAuthorization: () => event("authorization"),
    verifyRestartPrerequisites: actual => { assert.deepEqual(actual, binding); return event("restart-prerequisites"); },
    assertLeaseAndBinding: actual => { assert.deepEqual(actual, binding); if (failed && lostLease) throw Error("lease lost"); return event("lease"); },
    inspectEntry: () => ({ admissionOpen: open }), verifyReady: expected => { assert.equal(open, expected); return event(`ready-${expected}`); }, verifyIdle: () => event("idle"),
    journalIntent: stage => event(`journal-${stage}`),
    closeAdmission: () => { mutate("close"); open = false; }, openAdmission: () => { mutate("open"); open = true; },
    stopCurrentRuntime: () => mutate("stop"), verifyAllStopped: () => event("stopped"), startIdentityDatabase: () => mutate("database"),
    backupAndVerifyRestore: () => event("backup"), startTemporaryAdmin: () => mutate("admin"),
    readPolicySnapshot: () => { event("read"); return structuredClone(snapshots); },
    sealBaseline: () => mutate("seal"), applyPolicy: request => {
      if (uncertainApplied) Object.assign(snapshots[0].realm, request.body);
      mutate("apply"); Object.assign(snapshots[0].realm, request.body);
    },
    verifyOriginalIdentityPreserved: () => event("preserved"), revokeTemporaryAdmin: () => mutate("revoke"), verifyTemporaryAdminRevoked: () => event("revoked"),
    stopOfflineResources: () => mutate("cleanup"), verifyNoOfflineWriters: () => event("no-writers"),
    restoreCurrentRuntimeClosed: actual => { assert.deepEqual(actual, binding); mutate("restore"); open = false; },
    closeOwnedAdmissionOnFailure: () => { mutate("fail-closed"); if (mutations.includes("close")) open = false; },
  };
  return { ops, events, mutations, snapshots, open: () => open };
}
async function failure(f) {
  try { await executeConsumerSessionMaintenance(f.ops, binding); assert.fail("failure expected"); }
  catch (error) { assert.ok(error instanceof ConsumerSessionMaintenanceFailed); assert.equal(String(error).includes("synthetic-secret"), false); return error.report; }
}
test("backs up before modifying, journals before writes, revokes before same-runtime recovery", async () => {
  const f = fixture(), report = await executeConsumerSessionMaintenance(f.ops, binding);
  assert.equal(report.status, "policy-applied-runtime-restored"); assert.equal(report.policyState, "applied");
  for (const [a, b] of [["stop", "backup"], ["backup", "admin"], ["seal", "apply"], ["apply", "revoke"], ["revoked", "cleanup"], ["no-writers", "restore"], ["restore", "open"], ["journal-apply-policy", "apply"]]) assert.ok(f.events.indexOf(a) < f.events.indexOf(b));
  assert.ok(report.adminRevoked && report.runtimeRestored && report.admissionRestored);
});
for (const fault of ["authorization", "lease", "idle", "ready-true", "restart-prerequisites"]) test(`no mutations if entry ${fault} fails`, async () => {
  const f = fixture({ fault }); await failure(f); assert.deepEqual(f.mutations, []);
});
test("expired or unavailable startup evidence never closes admission", async () => {
  for (const value of [false, undefined]) {
    const f = fixture(); f.ops.verifyRestartPrerequisites = () => value;
    const report = await failure(f);
    assert.equal(report.stage, "restart-preflight"); assert.deepEqual(f.mutations, []);
    assert.equal(f.open(), true); assert.equal(report.policyState, "not_attempted");
  }
});
test("startup evidence lost while draining is rechecked before stopping", async () => {
  const f = fixture(); let calls = 0;
  f.ops.verifyRestartPrerequisites = () => ++calls === 1;
  const report = await failure(f);
  assert.equal(calls, 2); assert.deepEqual(f.mutations, ["close", "open"]);
  assert.equal(report.policyState, "not_attempted"); assert.equal(report.admissionRestored, true);
  assert.equal(report.handoffRequired, false);
});
for (const fault of ["stop", "database", "backup", "admin", "seal"]) test(`recovers the same runtime after ${fault} failure without applying policy`, async () => {
  const f = fixture({ fault }), report = await failure(f);
  assert.ok(report.runtimeRestored && report.admissionRestored); assert.equal(report.handoffRequired, false); assert.ok(!f.mutations.includes("apply"));
});
for (const applied of [false, true]) test(`uncertain PUT outcome applied=${applied} is read back and never replayed`, async () => {
  const f = fixture({ fault: "apply", uncertainApplied: applied }), report = await failure(f);
  assert.equal(report.policyState, applied ? "applied" : "unchanged"); assert.equal(f.mutations.filter(v => v === "apply").length, 1);
  assert.ok(report.adminRevoked && report.runtimeRestored); assert.equal(report.handoffRequired, false);
});
test("an originally closed service remains closed on success and backup failure", async () => {
  for (const fault of ["", "backup"]) { const f = fixture({ opened: false, fault }); const report = fault ? await failure(f) : await executeConsumerSessionMaintenance(f.ops, binding); assert.equal(f.open(), false); assert.ok(!f.mutations.includes("open")); assert.equal(report.admissionRestored, true); }
});
test("an unknown close result requires handoff without stopping or opening service", async () => {
  const f = fixture({ fault: "close" }), report = await failure(f); assert.equal(report.handoffRequired, true); assert.ok(!f.mutations.includes("stop") && !f.mutations.includes("open"));
});
test("lost lease blocks cleanup, restart and gate writes", async () => {
  const f = fixture({ fault: "backup", lostLease: true }), report = await failure(f);
  assert.equal(report.handoffRequired, true); assert.deepEqual(f.mutations, ["close", "stop", "database"]);
});
for (const check of ["verifyTemporaryAdminRevoked", "verifyNoOfflineWriters", "verifyOriginalIdentityPreserved"]) test(`${check} failure blocks restart`, async () => {
  const f = fixture(); f.ops[check] = () => false; const report = await failure(f);
  assert.equal(report.handoffRequired, true); assert.ok(!f.mutations.includes("restore") && !f.mutations.includes("open")); assert.equal(f.open(), false);
});
test("unexpected configuration changes are never overwritten by rollback or retry", async () => {
  const f = fixture(), apply = f.ops.applyPolicy;
  f.ops.applyPolicy = request => { apply(request); f.snapshots[1].realm.enabled = false; };
  const report = await failure(f); assert.equal(report.policyState, "unknown"); assert.equal(report.handoffRequired, true);
  assert.ok(!f.mutations.includes("restore")); assert.equal(f.mutations.filter(v => v === "apply").length, 1);
});
test("failed restart can recover after administrator and offline writer cleanup were verified", async () => {
  const f = fixture({ fault: "restore" }), report = await failure(f);
  assert.equal(report.policyState, "applied"); assert.ok(report.runtimeRestored && report.admissionRestored); assert.equal(report.handoffRequired, false);
});
test("failed journal intent prevents its mutation", async () => {
  const f = fixture({ fault: "journal-apply-policy" }); await failure(f); assert.ok(!f.mutations.includes("apply"));
});
test("persistent recovery failure never leaves public admission open or claims restoration", async () => {
  const f = fixture(); f.ops.restoreCurrentRuntimeClosed = () => { throw Error("still down"); };
  const report = await failure(f); assert.equal(report.handoffRequired, true); assert.equal(report.runtimeRestored, false); assert.equal(report.admissionRestored, false); assert.equal(f.open(), false);
});
test("failed health check after reopening closes admission before attempting recovery", async () => {
  const f = fixture(), verify = f.ops.verifyReady; let opens = 0;
  f.ops.verifyReady = expected => { if (expected && ++opens === 2) throw Error("post-open unhealthy"); return verify(expected); };
  const report = await failure(f), firstOpen = f.events.indexOf("open");
  assert.ok(f.events.indexOf("fail-closed", firstOpen) < f.events.lastIndexOf("restore"));
  assert.ok(report.runtimeRestored && report.admissionRestored); assert.equal(report.handoffRequired, false);
});
test("invalid runtime binding is rejected before any adapter operation", async () => {
  const f = fixture(); await assert.rejects(executeConsumerSessionMaintenance(f.ops, { ...binding, runtimeSha256: "old-version" })); assert.deepEqual(f.events, []);
});
test("a false backup verification result is a failure and cannot start an administrator", async () => {
  const f = fixture(); f.ops.backupAndVerifyRestore = () => false; const report = await failure(f);
  assert.ok(!f.mutations.includes("admin")); assert.equal(report.policyState, "not_attempted"); assert.equal(report.runtimeRestored, true);
});
test("the original baseline stays isolated from mutable adapter caches and sealing", async () => {
  const f = fixture(); f.ops.readPolicySnapshot = () => f.snapshots;
  f.ops.sealBaseline = value => { value[0].realm.ssoSessionIdleTimeout = 999; return true; };
  const report = await executeConsumerSessionMaintenance(f.ops, binding); assert.equal(report.policyState, "applied"); assert.equal(report.status, "policy-applied-runtime-restored");
});

test("unverified encrypted baseline prevents every policy write", async () => {
  for (const result of [false, undefined]) {
    const f = fixture(); f.ops.sealBaseline = () => result;
    const report = await failure(f);
    assert.equal(report.policyState, "not_attempted"); assert.ok(!f.mutations.includes("apply"));
    assert.equal(report.adminRevoked, true); assert.equal(report.runtimeRestored, true);
  }
});

for (const corrupt of [false, true]) test(`maintenance consumes verified encrypted readback corrupt=${corrupt}`, async () => {
  const f = fixture(), key = randomBytes(32); let encrypted;
  f.ops.sealBaseline = (snapshot, expectedSha256) => sealAndVerifySessionBaseline({
    snapshot, expectedSha256, key, context: { ...binding, runId: "c".repeat(24) },
    store: { assertLease: async () => f.ops.assertLeaseAndBinding(binding),
      writeNew: async bytes => { assert.equal(encrypted, undefined); encrypted = Buffer.from(bytes); },
      read: async () => { const result = Buffer.from(encrypted); if (corrupt) result[result.length - 1] ^= 1; return result; } },
  });
  const report = corrupt ? await failure(f) : await executeConsumerSessionMaintenance(f.ops, binding);
  assert.equal(report.policyState, corrupt ? "not_attempted" : "applied");
  assert.equal(f.mutations.includes("apply"), !corrupt);
  assert.equal(report.adminRevoked, true); assert.equal(report.runtimeRestored, true);
});
