import { prepareConsumerSessionPolicy, verifyConsumerSessionPolicyChange } from "./consumer-session-policy-guard.mjs";

export class ConsumerSessionMaintenanceFailed extends Error {
  constructor(report) { super("CONSUMER_SESSION_MAINTENANCE_FAILED"); this.report = Object.freeze({ ...report }); }
}
const requireTrue = value => { if (value !== true) throw Error("MAINTENANCE_EVIDENCE_REQUIRED"); };
function binding(value) {
  if (!value || !/^[a-f0-9]{64}$/u.test(value.runtimeSha256) || !/^[a-f0-9]{64}$/u.test(value.manifestSha256)
    || typeof value.identityVolume !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(value.identityVolume)) throw Error("MAINTENANCE_BINDING_REQUIRED");
  return Object.freeze({ runtimeSha256: value.runtimeSha256, manifestSha256: value.manifestSha256, identityVolume: value.identityVolume });
}

/** Sequencing engine only: no CLI, credentials, network or host implementation.
 * The trusted adapter must own the existing exclusive deployment lease, durable
 * journal and encrypted baseline, and prove maintenance-window authorization.
 * Throws on failure; a verified applied policy is reported rather than retried.
 */
export async function executeConsumerSessionMaintenance(ops, expectedBinding) {
  const expected = binding(expectedBinding);
  const report = { status: "preparing", stage: "entry", policyState: "not_attempted", adminRevoked: false,
    runtimeRestored: false, admissionRestored: false, handoffRequired: false };
  let entry, closeAttempted = false, closed = false, stopped = false, offline = false, admin = false, preserved = false, before;
  const check = async () => { requireTrue(await ops.assertLeaseAndBinding(expected)); };
  const mutate = async (stage, action) => {
    report.stage = stage; await check(); await ops.journalIntent(stage, expected); await check(); return action();
  };
  const revoke = async () => {
    await mutate("revoke-admin", () => ops.revokeTemporaryAdmin());
    requireTrue(await ops.verifyTemporaryAdminRevoked()); report.adminRevoked = true;
  };
  const removeOffline = async () => {
    await mutate("remove-offline", () => ops.stopOfflineResources());
    requireTrue(await ops.verifyNoOfflineWriters()); offline = false;
  };
  const restore = async recovery => {
    if (recovery) await mutate("close-before-recovery", () => ops.closeOwnedAdmissionOnFailure());
    await mutate(recovery ? "recover-current-runtime" : "restore-current-runtime", () => ops.restoreCurrentRuntimeClosed(expected));
    requireTrue(await ops.verifyReady(false)); report.runtimeRestored = true;
    if (entry.admissionOpen) {
      if (!closed) throw Error("ADMISSION_OWNERSHIP_UNKNOWN");
      await mutate("open-admission", () => ops.openAdmission());
    }
    requireTrue(await ops.verifyReady(entry.admissionOpen)); report.admissionRestored = true;
  };
  try {
    // Failure here must not call any mutating adapter method.
    requireTrue(await ops.assertMaintenanceAuthorization(expected)); await check();
    entry = await ops.inspectEntry(expected);
    if (typeof entry?.admissionOpen !== "boolean") throw Error("ADMISSION_UNKNOWN");
    requireTrue(await ops.verifyReady(entry.admissionOpen)); requireTrue(await ops.verifyIdle());
    // Healthy running processes do not prove that their startup dependencies are
    // still valid. The adapter must check the same bound runtime and cover the
    // authorized maintenance/recovery window, without renewing evidence here.
    report.stage = "restart-preflight";
    requireTrue(await ops.verifyRestartPrerequisites(expected));
    if (entry.admissionOpen) {
      await mutate("close-admission", async () => { closeAttempted = true; await ops.closeAdmission(); });
      closed = true;
    }
    requireTrue(await ops.verifyReady(false)); requireTrue(await ops.verifyIdle());
    await mutate("stop-runtime", async () => {
      requireTrue(await ops.verifyRestartPrerequisites(expected));
      stopped = true; await ops.stopCurrentRuntime(expected);
    });
    requireTrue(await ops.verifyAllStopped());
    await mutate("start-offline", async () => { offline = true; await ops.startIdentityDatabase(); });
    requireTrue(await mutate("backup-and-restore-rehearsal", () => ops.backupAndVerifyRestore(expected)));
    await mutate("start-admin", async () => { admin = true; await ops.startTemporaryAdmin(); });
    before = structuredClone(await ops.readPolicySnapshot());
    const plan = prepareConsumerSessionPolicy(before);
    // The baseline may contain client secrets; only the adapter's encrypted store may persist it.
    requireTrue(await mutate("seal-baseline", () => ops.sealBaseline(structuredClone(before), plan.snapshotSha256)));
    await mutate("apply-policy", async () => { report.policyState = "unknown"; await ops.applyPolicy(plan.request); });
    verifyConsumerSessionPolicyChange(before, await ops.readPolicySnapshot()); report.policyState = "applied";
    requireTrue(await ops.verifyOriginalIdentityPreserved()); preserved = true;
    await revoke(); await removeOffline(); await restore(false);
    report.status = "policy-applied-runtime-restored"; report.stage = "complete";
    return Object.freeze({ ...report });
  } catch {
    const failedStage = report.stage;
    report.status = "failed"; report.admissionRestored = false; report.runtimeRestored = false;
    let safe = !closeAttempted || closed;
    if (admin && (!report.adminRevoked || !preserved)) {
      // Unknown PUT outcome is read back, never replayed or blindly rolled back.
      try {
        await check();
        if (report.policyState === "not_attempted") {
          requireTrue(await ops.verifyOriginalIdentityPreserved()); preserved = true;
        } else if (!before) safe = false;
        else {
          const current = await ops.readPolicySnapshot();
          try { verifyConsumerSessionPolicyChange(before, current); report.policyState = "applied"; }
          catch {
            const original = prepareConsumerSessionPolicy(before), now = prepareConsumerSessionPolicy(current);
            if (original.snapshotSha256 !== now.snapshotSha256) throw Error("POLICY_DRIFT");
            report.policyState = "unchanged";
          }
          requireTrue(await ops.verifyOriginalIdentityPreserved()); preserved = true;
        }
      } catch { safe = false; report.policyState = "unknown"; }
      try { await revoke(); } catch { safe = false; report.adminRevoked = false; }
    }
    if (offline) { try { await removeOffline(); } catch { safe = false; } }
    if (stopped && safe) {
      try { await restore(true); } catch { safe = false; report.runtimeRestored = false; report.admissionRestored = false; }
    } else if (closed && safe) {
      try { requireTrue(await ops.verifyReady(false)); await mutate("reopen-before-stop", () => ops.openAdmission()); requireTrue(await ops.verifyReady(true)); report.admissionRestored = true; }
      catch { safe = false; }
    }
    if (!safe) {
      // Adapter must only close a gate owned by this run. A lost lease forbids even cleanup mutations.
      try { await mutate("close-on-failure", () => ops.closeOwnedAdmissionOnFailure()); } catch { /* Remains a mandatory handoff, not success. */ }
      report.handoffRequired = true;
    }
    report.stage = failedStage;
    throw new ConsumerSessionMaintenanceFailed(report);
  }
}
