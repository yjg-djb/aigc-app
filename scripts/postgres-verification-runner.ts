import { resolve } from "node:path";
import { POSTGRES_VERIFICATION_POLICY as POLICY, assertOwnedContainer, isolatedProcessEnvironment, localDockerEndpoint,
  postgresSuiteDatabase, summarizePostgresSuite, validatePostgresInventory, verifiedLoopbackPort } from "./postgres-verification-policy.ts";
import type { OwnedContainer } from "./postgres-verification-policy.ts";
import { createRehearsalAccess } from "./postgres-rehearsal-access.ts";
import type { RehearsalAccess } from "./postgres-rehearsal-access.ts";

export type Command = { executable: string; args: readonly string[]; env: NodeJS.ProcessEnv; timeoutMs: number };
export type CommandResult = { code: number; stdout: string };
export type RunnerIO = { command(command: Command): Promise<CommandResult>; persist(report: PostgresRunReport): Promise<void>;
  verifySource(): Promise<boolean>; cancelled(): boolean; progress(message: string): void;
  runRehearsal?(access: RehearsalAccess): Promise<void> };
export type Provenance = { sourceCheckpoint: string; workingTreeDirty: boolean; sourceSha256: string;
  apiContractVersion: string; databaseSchemaVersion: string; migrationManifestSha256: string };
type SuiteResult = { file: string; databaseName: string; passed: boolean; testsPassed: number; testsFailed: number;
  testsSkipped: number; failedAssertionPositions: number[]; errorCode: string | null };
export type PostgresRunReport = Provenance & { schemaVersion: 1; scope: "local-postgres-contracts"; executionId: string;
  status: "running" | "passed" | "failed"; startedAt: string; completedAt: string | null; deploymentReady: false;
  protocol: string; postgresqlVersion: string | null; imageId: string | null; containerName: string;
  suites: SuiteResult[]; errors: string[]; rehearsal: "not-requested" | "pending" | "passed" | "failed";
  cleanup: { status: "not-created" | "pending" | "removed" | "retained";
    containerId: string | null; verifiedAbsent: boolean; errorCode: string | null } };
export type RunnerInput = { root: string; nodeExecutable: string; vitestCli: string; executionId: string; password: string;
  discoveredSuites: readonly string[]; provenance: Provenance; environment: NodeJS.ProcessEnv };

// Docker inspect never requests Config.Env: ephemeral credentials are not report material.
const INSPECT = '{"Id":{{json .Id}},"Name":{{json .Name}},"Image":{{json .Image}},"Config":{"Labels":{{json .Config.Labels}}},"HostConfig":{{json .HostConfig}},"Mounts":{{json .Mounts}}}';
const CODES = new Set(["DOCKER_ENDPOINT_NOT_LOCAL", "CONTAINER_OWNERSHIP_UNVERIFIED", "POSTGRES_PORT_NOT_LOOPBACK",
  "SUITE_INVENTORY_MISMATCH", "RUN_INPUT_INVALID", "RUN_CANCELLED", "DOCKER_CONTEXT_FAILED", "DOCKER_CONTEXT_INVALID",
  "DOCKER_IMAGE_UNAVAILABLE", "DOCKER_IMAGE_INVALID", "DOCKER_CREATE_FAILED", "DOCKER_CREATE_ID_INVALID",
  "DOCKER_INSPECT_FAILED", "DOCKER_START_FAILED", "POSTGRES_NOT_READY", "POSTGRES_VERSION_MISMATCH", "POSTGRES_DATABASE_CREATE_FAILED",
  "SUITE_EXECUTION_FAILED", "SUITE_REPORT_NOT_ALL_PASSED", "SUITE_REPORT_INVALID", "DOCKER_REMOVE_FAILED", "DOCKER_ABSENCE_UNVERIFIED",
  "EVIDENCE_WRITE_FAILED", "SOURCE_CHANGED_DURING_RUN", "SOURCE_VERIFICATION_FAILED", "RUNNER_UNEXPECTED_FAILURE", "REHEARSAL_FAILED"]);
function errorCode(cause: unknown): string {
  return cause instanceof Error && CODES.has(cause.message) ? cause.message : "RUNNER_UNEXPECTED_FAILURE";
}

/** No arbitrary Docker target, command, URL, SQL, or subset of suites is accepted. */
export async function runPostgresVerification(input: RunnerInput, io: RunnerIO): Promise<PostgresRunReport> {
  const report: PostgresRunReport = { ...input.provenance, schemaVersion: 1, scope: "local-postgres-contracts",
    executionId: input.executionId, status: "running", startedAt: new Date().toISOString(), completedAt: null, deploymentReady: false,
    protocol: POLICY.protocol, postgresqlVersion: null, imageId: null, containerName: `ido-pg-${input.executionId}`, suites: [], errors: [],
    rehearsal: io.runRehearsal ? "pending" : "not-requested",
    cleanup: { status: "not-created", containerId: null, verifiedAbsent: false, errorCode: null } };
  const env = isolatedProcessEnvironment(input.environment);
  let endpoint: string | null = null, owned: OwnedContainer | null = null, createAttempted = false;
  const save = async () => { try { await io.persist(report); } catch { throw new Error("EVIDENCE_WRITE_FAILED"); } };
  const checkCancelled = () => { if (io.cancelled()) throw new Error("RUN_CANCELLED"); };
  const docker = (args: readonly string[], extraEnv: NodeJS.ProcessEnv = {}, timeoutMs = 30_000) => io.command({
    executable: "docker", args: endpoint ? ["--host", endpoint, ...args] : args, env: { ...env, ...extraEnv }, timeoutMs });
  const requireDocker = async (args: readonly string[], code: string, extraEnv: NodeJS.ProcessEnv = {}, timeoutMs = 30_000) => {
    const result = await docker(args, extraEnv, timeoutMs);
    if (result.code !== 0) throw new Error(code);
    return result.stdout.trim();
  };
  const inspect = async (target: string) => {
    const output = await requireDocker(["inspect", "--type", "container", "--format", INSPECT, target], "DOCKER_INSPECT_FAILED");
    try { return JSON.parse(output) as unknown; } catch { throw new Error("CONTAINER_OWNERSHIP_UNVERIFIED"); }
  };
  const removeOwnedContainer = async () => {
    // Recover an uncertain create response by exact random name plus label/image/mount checks, never name alone.
    if (!owned) {
      const item = await inspect(report.containerName) as { Id?: unknown };
      if (typeof item?.Id !== "string" || !report.imageId) throw new Error("CONTAINER_OWNERSHIP_UNVERIFIED");
      owned = { id: item.Id, name: report.containerName, executionId: input.executionId, imageId: report.imageId };
    }
    assertOwnedContainer(await inspect(owned.id), owned);
    report.cleanup.containerId = owned.id;
    await requireDocker(["rm", "--force", owned.id], "DOCKER_REMOVE_FAILED");
    const ids = await requireDocker(["container", "ls", "--all", "--no-trunc", "--format", "{{.ID}}", "--filter", `id=${owned.id}`], "DOCKER_ABSENCE_UNVERIFIED");
    if (ids !== "") throw new Error("DOCKER_ABSENCE_UNVERIFIED");
    report.cleanup = { status: "removed", containerId: owned.id, verifiedAbsent: true, errorCode: null };
  };
  try {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(input.executionId)
      || !/^[a-f0-9]{64}$/u.test(input.password) || !/^[a-f0-9]{40}$/u.test(input.provenance.sourceCheckpoint)
      || !/^[a-f0-9]{64}$/u.test(input.provenance.sourceSha256)) throw new Error("RUN_INPUT_INVALID");
    if (!validatePostgresInventory(input.discoveredSuites)) throw new Error("SUITE_INVENTORY_MISMATCH");
    await save(); checkCancelled();
    const context = await requireDocker(["context", "show"], "DOCKER_CONTEXT_FAILED");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/u.test(context)) throw new Error("DOCKER_CONTEXT_INVALID");
    const contextEndpoint = await requireDocker(["context", "inspect", context, "--format", "{{.Endpoints.docker.Host}}"], "DOCKER_CONTEXT_FAILED");
    endpoint = localDockerEndpoint(contextEndpoint);
    const imageId = await requireDocker(["image", "inspect", POLICY.image, "--format", "{{.Id}}"], "DOCKER_IMAGE_UNAVAILABLE");
    if (!/^sha256:[a-f0-9]{64}$/u.test(imageId)) throw new Error("DOCKER_IMAGE_INVALID");
    report.imageId = imageId;
    await save(); checkCancelled();
    createAttempted = true; report.cleanup.status = "pending";
    // Existing image ID, no pull, host bind or volume. DB files live only in this container's tmpfs.
    const id = await requireDocker(["create", "--pull", "never", "--name", report.containerName,
      "--label", `${POLICY.ownerLabel}=${input.executionId}`, "--env", "POSTGRES_PASSWORD", "--env", "POSTGRES_USER=postgres",
      "--env", "POSTGRES_DB=postgres", "--publish", "127.0.0.1::5432", "--tmpfs", "/var/lib/postgresql/data:rw,noexec,nosuid,size=1073741824",
      imageId], "DOCKER_CREATE_FAILED", { POSTGRES_PASSWORD: input.password });
    if (!/^[a-f0-9]{64}$/u.test(id)) throw new Error("DOCKER_CREATE_ID_INVALID");
    owned = { id, name: report.containerName, executionId: input.executionId, imageId };
    report.cleanup.containerId = id;
    await save();
    assertOwnedContainer(await inspect(id), owned); checkCancelled();
    await requireDocker(["start", id], "DOCKER_START_FAILED");
    await requireDocker(["exec", id, "sh", "-c", "for i in $(seq 1 40); do pg_isready -U postgres -d postgres >/dev/null && exit 0; sleep 1; done; exit 1"],
      "POSTGRES_NOT_READY", {}, 50_000);
    const version = await requireDocker(["exec", id, "psql", "-U", "postgres", "-d", "postgres", "-Atqc", "show server_version_num"], "POSTGRES_NOT_READY");
    if (!/^16[0-9]{4}$/u.test(version)) throw new Error("POSTGRES_VERSION_MISMATCH");
    report.postgresqlVersion = version;
    const ports = await requireDocker(["inspect", "--type", "container", "--format", '{{json (index .NetworkSettings.Ports "5432/tcp")}}', id], "DOCKER_INSPECT_FAILED");
    let portValue: unknown;
    try { portValue = JSON.parse(ports); } catch { throw new Error("POSTGRES_PORT_NOT_LOOPBACK"); }
    const port = verifiedLoopbackPort(portValue);
    for (const [index, file] of POLICY.suites.entries()) {
      checkCancelled(); assertOwnedContainer(await inspect(id), owned);
      const databaseName = postgresSuiteDatabase(index);
      const suite: SuiteResult = { file, databaseName, passed: false, testsPassed: 0, testsFailed: 0, testsSkipped: 0,
        failedAssertionPositions: [], errorCode: null };
      report.suites.push(suite); await save();
      await requireDocker(["exec", id, "createdb", "-U", "postgres", "--template", "template0", databaseName], "POSTGRES_DATABASE_CREATE_FAILED");
      io.progress(`PostgreSQL ${index + 1}/${POLICY.suites.length}: ${file}`);
      const result = await io.command({ executable: input.nodeExecutable, args: [input.vitestCli, "run", file,
        ...(file === "tests/integration/account-postgres.test.ts" ? ["--config", resolve(input.root,"tests/fixtures/account-postgres.config.ts")] : []),
        "--pool=threads", "--maxWorkers=1", "--no-file-parallelism", "--reporter=json", "--silent"],
      env: { ...env, NODE_ENV: "test", SKIP_LOCAL_ENV_FILE: "true", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false",
        TEST_DATABASE_URL: `postgresql://postgres:${input.password}@127.0.0.1:${port}/${databaseName}` }, timeoutMs: 300_000 });
      try { Object.assign(suite, summarizePostgresSuite(JSON.parse(result.stdout) as unknown, resolve(input.root, file), POLICY.expectedTests[index]!)); }
      catch { suite.errorCode = "SUITE_REPORT_INVALID"; }
      if (result.code !== 0) { suite.passed = false; suite.errorCode = "SUITE_EXECUTION_FAILED"; }
      await save(); checkCancelled();
      if (!suite.passed) report.errors.push(suite.errorCode ?? "SUITE_REPORT_NOT_ALL_PASSED");
      // Failure in one suite does not contaminate another suite's empty database.
    }
    if (io.runRehearsal && report.suites.every(suite => suite.passed)) {
      const capability = createRehearsalAccess({ verify: async () => {
        checkCancelled(); assertOwnedContainer(await inspect(id), owned!);
      }, exec: (args, code) => requireDocker(["exec", id, ...args], code, {}, 60_000) }, { password: input.password, port });
      try { await io.runRehearsal(capability.access); report.rehearsal = "passed"; }
      catch { report.rehearsal = "failed"; throw new Error("REHEARSAL_FAILED"); }
      finally { capability.close(); }
      await save();
    }
  } catch (cause) { report.errors.push(errorCode(cause)); }
  finally {
    if (createAttempted) {
      report.cleanup.status = "retained";
      try { await removeOwnedContainer(); }
      catch (cause) { report.cleanup.errorCode = errorCode(cause); report.errors.push(report.cleanup.errorCode); }
    }
    try { if (!await io.verifySource()) report.errors.push("SOURCE_CHANGED_DURING_RUN"); }
    catch { report.errors.push("SOURCE_VERIFICATION_FAILED"); }
    if (io.cancelled()) report.errors.push("RUN_CANCELLED");
    report.errors = [...new Set(report.errors)];
    report.status = report.errors.length === 0 && report.suites.length === POLICY.suites.length
      && report.suites.every(suite => suite.passed) && ["not-requested", "passed"].includes(report.rehearsal)
      && report.cleanup.verifiedAbsent ? "passed" : "failed";
    report.completedAt = new Date().toISOString();
    try { await save(); } catch { report.status = "failed"; report.errors.push("EVIDENCE_WRITE_FAILED"); }
    // Cancellation can arrive while the asynchronous final evidence write is in flight.
    if (io.cancelled() && !report.errors.includes("RUN_CANCELLED")) {
      report.status = "failed"; report.errors.push("RUN_CANCELLED");
      try { await save(); } catch { report.errors.push("EVIDENCE_WRITE_FAILED"); }
    }
  }
  return report;
}
