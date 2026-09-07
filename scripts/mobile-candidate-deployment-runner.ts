import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createDeploymentRuntime, deploymentMust as must, sha256, waitFor } from "./mobile-candidate-deployment-runtime.ts";
import { deploymentChecks } from "./mobile-candidate-deployment-checks.ts";
import { deploymentName, deploymentExitAccepted, DEPLOYMENT_IMAGE, DEPLOYMENT_ROLE } from "./mobile-candidate-deployment-policy.ts";
import { verifyCandidateTlsBoundary } from "./mobile-candidate-tls-checks.ts";
import { createCandidateHandoff } from "./mobile-candidate-handoff.ts";
import { createCandidateRecoveryStore } from "./mobile-candidate-recovery-store.ts";

/** Disposable local recovery rehearsal, never an upgrade/rollback of an existing environment. */
export async function verifyMobileCandidateDeployment(root: string, python: string, signal: AbortSignal, progress: (phase: string) => void, durable = false) {
  const id = randomBytes(16).toString("hex"), kit = durable ? await createCandidateHandoff(root, id) : undefined;
  const runtime = await createDeploymentRuntime(root, id, signal, kit);
  const checks: string[] = [], errors: string[] = [];
  const completed = (name: string) => { checks.push(name); progress(name); };
  const secrets: NodeJS.ProcessEnv = Object.fromEntries(["CANDIDATE_APP_DB_PASSWORD", "CANDIDATE_IDENTITY_DB_PASSWORD", "CANDIDATE_A_PASSWORD", "CANDIDATE_B_PASSWORD"]
    .map(name => [name, randomBytes(32).toString("hex")]));
  const backups: { role: "app-db" | "identity-db"; bytes: Buffer }[] = [];
  let cleanupVerified = false, evidence: Record<string, unknown> = {};
  let recovery: Awaited<ReturnType<typeof createCandidateRecoveryStore>> | undefined;
  let durableBackupVerified = false;
  try {
    if (kit) {
      recovery = await createCandidateRecoveryStore(root, id, kit, secrets, python);
      Object.assign(secrets, await recovery.environment());
      evidence.handoff = kit; completed("hashed-public-handoff-and-protected-secret-reload");
    }
    await runtime.initialize(); progress("starting-container-https-edge");
    const edge = await runtime.startEdge(python);
    evidence = { ...evidence, origin: edge.origin, tls: edge.evidence };
    await verifyCandidateTlsBoundary(edge, completed);
    const proxy = await runtime.one("edge");
    secrets.CANDIDATE_PROXY_ADDRESS = proxy.NetworkSettings.Networks[deploymentName(id, "backend")].IPAddress;
    must(/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(secrets.CANDIDATE_PROXY_ADDRESS!), "CANDIDATE_DEPLOYMENT_PROXY_ADDRESS_INVALID");
    await runtime.writePackage(edge.origin, "original");
    await runtime.up(["app-db", "identity-db", "identity", "api"], secrets);
    const verify = deploymentChecks(runtime, edge, id, secrets, signal);
    await verify.ready(); completed("private-current-api-93-migrations-and-closed-capabilities");
    const probe = JSON.parse(await runtime.docker(["container", "exec", (await runtime.one("api")).Id, "node", "verify-image.mjs"])) as { sourceFilesVerified: number; lockedDependenciesVerified: number };
    must(probe.sourceFilesVerified === 244 && probe.lockedDependenciesVerified === 40, "CANDIDATE_DEPLOYMENT_IMAGE_PROBE_FAILED");
    evidence.imageProbe = probe; completed("immutable-api-image-244-files-and-40-dependencies");
    await runtime.verifyResources("original");
    evidence.network = await verify.network(); completed("outside-backends-denied-and-edge-databases-denied");
    const identity = await runtime.one("identity");
    must((kit ? identity.Config.Cmd[0] === "identity" && identity.Config.Entrypoint?.join() === "/bin/bash,/candidate-start.sh" : identity.Config.Cmd[0] === "start") && identity.Config.Env.includes("KC_HOSTNAME_STRICT=true")
      && identity.Config.Env.includes(`KC_PROXY_TRUSTED_ADDRESSES=${secrets.CANDIDATE_PROXY_ADDRESS}`)
      && (await runtime.sql("identity-db", `select ssl_required from realm where name='ido-candidate-${id}';`)).toLowerCase() === "all",
    "CANDIDATE_DEPLOYMENT_IDENTITY_CONFIG_INVALID"); completed("production-keycloak-trusts-exact-proxy-address");
    if (kit) {
      const serialized = JSON.stringify((await runtime.inspect()).map(item => ({ environment: item.Config.Env, command: item.Config.Cmd })));
      must(Object.entries(secrets).filter(([name]) => name !== "CANDIDATE_PROXY_ADDRESS").every(([, value]) => value && !serialized.includes(value)), "CANDIDATE_SECRET_EXPOSED_IN_CONTAINER_CONFIG");
      completed("stdin-secrets-absent-from-docker-config");
    }
    await verify.publicBoundary(); completed("private-routes-host-forwarded-cookies-and-password-grant-boundary");
    const baseline = await verify.state(), address = await verify.createAddress(baseline.a.access_token, "快照前的合成地址");
    await verify.denied(baseline.b.access_token, address.id); completed("private-code-pkce-and-cross-account-isolation");
    const fingerprints = (value: Awaited<ReturnType<typeof verify.state>>) => ({ identity: value.identitySha256, jwks: value.jwksSha256, profiles: value.profilesSha256 });
    const before = (await runtime.inspect()).filter(item => item.Config.Labels[DEPLOYMENT_ROLE] !== "edge").map(item => item.Id);
    await runtime.stopServices(["api", "identity", "app-db", "identity-db"], true);
    progress("recreating-four-backends-with-original-volumes");
    await runtime.up(["app-db", "identity-db", "identity", "api"], secrets);
    await verify.ready(); await runtime.verifyResources("original");
    const after = await verify.state();
    must((await runtime.inspect()).filter(item => item.Config.Labels[DEPLOYMENT_ROLE] !== "edge").every(item => !before.includes(item.Id)), "CANDIDATE_DEPLOYMENT_RECREATION_NOT_PROVEN");
    must(JSON.stringify(fingerprints(after)) === JSON.stringify(fingerprints(baseline)), "CANDIDATE_DEPLOYMENT_IDENTITY_NOT_PERSISTED");
    await verify.client(after.a.access_token).request(`/api/addresses/${address.id}`); await verify.denied(after.b.access_token, address.id);
    completed("four-container-recreation-preserves-identity-jwks-and-business-state");
    // Stop both writers before the two independent database snapshots to obtain a consistent local cut.
    await runtime.stopServices(["api", "identity"], false);
    const snapshotAt = new Date().toISOString();
    for (const role of ["app-db", "identity-db"] as const) {
      const item = await runtime.one(role), user = role === "app-db" ? "postgres" : "keycloak";
      const bytes = await runtime.binary(["container", "exec", item.Id, "pg_dump", "-U", user, "-d", role === "app-db" ? `ido_mobile_candidate_${id}` : "keycloak", "--format=custom", "--no-owner", "--no-acl"]);
      must(bytes.length > 100 && bytes.subarray(0, 5).toString() === "PGDMP", "CANDIDATE_DEPLOYMENT_BACKUP_INVALID"); backups.push({ role, bytes });
    }
    evidence.backup = { snapshotAt, writersStopped: true, storage: "bounded-process-memory", durableBackupVerified: false,
      databases: backups.map(({ role, bytes }) => ({ role, bytes: bytes.length, sha256: sha256(bytes) })) };
    completed("quiesced-two-database-custom-format-backup");
    if (recovery) { evidence.persistedBackup = await recovery.persist(backups, snapshotAt); completed("encrypted-backup-files-synced-and-plaintext-buffers-cleared"); }
    await runtime.up(["identity", "api"], secrets); await verify.ready();
    const newer = await verify.createAddress((await verify.login("a")).access_token, "快照后的新增地址");
    must(newer.id !== address.id && (await runtime.sql("app-db", "select count(*) from addresses;")).trim() === "2",
      "CANDIDATE_DEPLOYMENT_POST_SNAPSHOT_WRITE_NOT_PROVEN");
    await runtime.stopServices(["api", "identity", "app-db", "identity-db"], true);
    await runtime.writePackage(edge.origin, "restored");
    const restoreStarted = Date.now(); progress("restoring-two-databases-into-fresh-owned-volumes");
    await runtime.up(["app-db", "identity-db"], secrets);
    for (const { role, bytes } of backups) {
      await waitFor(async () => (await runtime.one(role)).State.Health?.Status === "healthy", signal, "CANDIDATE_DEPLOYMENT_DATABASE_START_TIMEOUT", 60000);
      const item = await runtime.one(role), user = role === "app-db" ? "postgres" : "keycloak";
      const payload = recovery ? await recovery.reopen(role) : bytes;
      try { await runtime.binary(["container", "exec", "--interactive", item.Id, "pg_restore", "-U", user, "-d", role === "app-db" ? `ido_mobile_candidate_${id}` : "keycloak",
        "--exit-on-error", "--no-owner", "--no-acl"], payload); } finally { if (recovery) payload.fill(0); }
    }
    await runtime.up(["identity", "api"], secrets); await verify.ready(); await runtime.verifyResources("restored");
    const restored = await verify.state();
    must(JSON.stringify(fingerprints(restored)) === JSON.stringify(fingerprints(baseline)), "CANDIDATE_DEPLOYMENT_RESTORED_IDENTITY_MISMATCH");
    await verify.client(restored.a.access_token).request(`/api/addresses/${address.id}`); await verify.denied(restored.b.access_token, address.id);
    await verify.denied(restored.a.access_token, newer.id);
    must((await runtime.sql("app-db", "select count(*) from addresses;")).trim() === "1", "CANDIDATE_DEPLOYMENT_RESTORED_ADDRESS_COUNT_INVALID");
    evidence.restore = { elapsedMs: Date.now() - restoreStarted, originalVolumesPreserved: true, freshVolumes: true,
      ...fingerprints(restored), baselineAddressRecovered: true, postSnapshotAddressAbsent: true,
      recoveryGateAccepted: false, scope: "same-image-local-synthetic-snapshot" };
    completed("fresh-volumes-restore-identical-identities-and-snapshot-business-state");
    if (recovery) {
      must(recovery.readerPids.length === 2 && new Set(recovery.readerPids).size === 2 && recovery.readerPids.every(pid => pid !== process.pid), "CANDIDATE_BACKUP_NEW_PROCESS_NOT_PROVEN");
      evidence.backupReaders = { pids: recovery.readerPids, parentPid: process.pid, exitedBeforeRestore: true };
      durableBackupVerified = true; completed("fresh-reader-processes-restore-encrypted-disk-backups");
    }
    const renewed = await verify.oidc.refresh(restored.a.refresh_token);
    must(renewed.status === 200 && (await verify.oidc.refresh(restored.a.refresh_token)).status === 400, "CANDIDATE_DEPLOYMENT_RESTORED_REFRESH_FAILED");
    const session = await verify.login("b");
    must((await verify.oidc.revoke(session.refresh_token)).status === 200 && (await verify.oidc.refresh(session.refresh_token)).status === 400,
      "CANDIDATE_DEPLOYMENT_RESTORED_REVOCATION_FAILED"); completed("restored-identity-refresh-rotation-and-revocation");
    evidence.restoredNetwork = await verify.network(); completed("restored-stack-retains-network-isolation");
    evidence.preflight = await verify.preflight(); completed("restored-current-api-and-oidc-five-probe-preflight");
    must(runtime.exits.every(deploymentExitAccepted), "CANDIDATE_DEPLOYMENT_UNEXPECTED_SERVICE_EXIT");
    signal.throwIfAborted();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    errors.push(/^CANDIDATE_[A-Z0-9_]{1,100}$/u.test(message) ? message : "CANDIDATE_DEPLOYMENT_EXECUTION_FAILED");
  } finally {
    for (const backup of backups) backup.bytes.fill(0);
    try { await runtime.cleanup(); cleanupVerified = true; } catch { errors.push("CANDIDATE_DEPLOYMENT_CLEANUP_UNCONFIRMED"); }
    if (cleanupVerified && !runtime.exits.every(deploymentExitAccepted)) errors.push("CANDIDATE_DEPLOYMENT_UNEXPECTED_SERVICE_EXIT");
    for (const key of Object.keys(secrets)) delete secrets[key];
  }
  const report = { status: errors.length === 0 && cleanupVerified ? "passed" : "blocked", executionId: id, scope: "owned-local-private-deployment-rehearsal",
    image: DEPLOYMENT_IMAGE, checks, errors, evidence, resources: runtime.resources, exits: runtime.exits, cleanupVerified,
    durableBackupVerified: durableBackupVerified && errors.length === 0 && cleanupVerified, durableBackupScope: durable ? "same-windows-user-local-files" : null,
    remoteDeploymentReady: false, cb03RecoveryGateAccepted: false, mainAppDeviceVerified: false,
    reportPath: join(runtime.directory, "report.json") };
  if (kit && evidence.backup) evidence.backup = { ...evidence.backup as Record<string, unknown>,
    storage: evidence.persistedBackup ? "encrypted-local-files" : "bounded-process-memory", durableBackupVerified: report.durableBackupVerified };
  await writeFile(report.reportPath, JSON.stringify(report, null, 2), { flag: "wx" }); return report;
}
