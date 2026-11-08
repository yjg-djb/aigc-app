import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  POSTGRES_VERIFICATION_POLICY as POLICY, assertOwnedContainer, isolatedProcessEnvironment,
  localDockerEndpoint, postgresSuiteDatabase, summarizePostgresSuite, validatePostgresInventory, verifiedLoopbackPort,
} from "../../scripts/postgres-verification-policy.ts";
import { runPostgresVerification } from "../../scripts/postgres-verification-runner.ts";
import type { Command, CommandResult, PostgresRunReport, RunnerInput, RunnerIO } from "../../scripts/postgres-verification-runner.ts";
import { parsePostgresArguments } from "../../scripts/verify-postgres-isolated.ts";

// This is a command/state-machine unit fixture. It never invokes Docker, PostgreSQL, or a child process.
const executionId = "12345678-1234-4234-8234-123456789abc";
const containerId = "d".repeat(64), imageId = `sha256:${"c".repeat(64)}`;
const endpoint = "npipe:////./pipe/dockerDesktopLinuxEngine";
const suiteCounts = [16, 13, 53, 9, 20, 227, 15, 13, 24, 6, 18, 4, 246, 11, 7, 8, 2, 1, 36, 3, 30, 11];
const owned = { id: containerId, imageId, executionId, name: `ido-pg-${executionId}` };
const input: RunnerInput = {
  root: resolve("."), nodeExecutable: process.execPath, vitestCli: resolve("node_modules/vitest/vitest.mjs"),
  executionId, password: "b".repeat(64), discoveredSuites: [...POLICY.suites, ...POLICY.standaloneSuites],
  provenance: { sourceCheckpoint: "a".repeat(40), workingTreeDirty: true, sourceSha256: "e".repeat(64),
    apiContractVersion: "b80", databaseSchemaVersion: "0093", migrationManifestSha256: "f".repeat(64) },
  environment: { PATH: "tool-path", SystemRoot: "C:\\Windows", TEMP: "local-temp", HOME: "local-home",
    TEST_DATABASE_URL: "postgresql://private-inherited-db", DATABASE_URL: "postgresql://private-production-db",
    PGHOST: "remote-private-db", PGPASSWORD: "private-db-secret", PGOPTIONS: "private-pg-options",
    DOCKER_HOST: "ssh://remote-docker", DOCKER_CONTEXT: "production", NODE_OPTIONS: "--require private-hook",
    OPENAI_API_KEY: "private-openai-key", DOUBAO_API_KEY: "private-doubao-key", PAYMENT_PRIVATE_KEY: "private-payment-key",
    AI_ENGINE_URL: "https://private-provider", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "true", SKIP_LOCAL_ENV_FILE: "false" },
};

function inspection() {
  return { Id: containerId, Name: `/${owned.name}`, Image: imageId, Config: { Labels: { [POLICY.ownerLabel]: executionId } },
    HostConfig: { Binds: null, Tmpfs: { "/var/lib/postgresql/data": "rw,noexec,nosuid,size=1073741824" } },
    Mounts: [{ Type: "tmpfs", Destination: "/var/lib/postgresql/data" }] };
}
function suiteReport(file: string = POLICY.suites[0], count = suiteCounts[POLICY.suites.indexOf(file as typeof POLICY.suites[number])] ?? 4) {
  return { success: true, numTotalTests: count, numPassedTests: count, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0,
    testResults: [{ name: resolve(input.root, file), status: "passed", assertionResults: Array.from({ length: count }, () => ({ status: "passed" })) }] };
}
function dockerArgs(command: Command): readonly string[] {
  return command.args[0] === "--host" ? command.args.slice(2) : command.args;
}
type Override = (command: Command, state: { suiteCalls: number; createSeen: boolean }) => CommandResult | undefined;
function fixture(options: { override?: Override; cancelled?: () => boolean; persistFailureAt?: number } = {}) {
  const commands: Command[] = [], snapshots: PostgresRunReport[] = [], progress: string[] = [];
  const state = { suiteCalls: 0, createSeen: false };
  let saves = 0;
  const io: RunnerIO = {
    cancelled: options.cancelled ?? (() => false), progress: message => { progress.push(message); },
    verifySource: async () => true,
    async persist(report) {
      saves += 1;
      if (saves === options.persistFailureAt) throw new Error("private-evidence-write-failure");
      snapshots.push(JSON.parse(JSON.stringify(report)) as PostgresRunReport);
    },
    async command(command) {
      commands.push(command);
      const args = dockerArgs(command);
      if (command.executable === input.nodeExecutable) state.suiteCalls += 1;
      if (command.executable === "docker" && args[0] === "create") state.createSeen = true;
      const overridden = options.override?.(command, state);
      if (overridden) return overridden;
      if (command.executable === input.nodeExecutable) {
        const file = command.args[2];
        if (!file || !POLICY.suites.includes(file as typeof POLICY.suites[number])) throw new Error("UNEXPECTED_TEST_TARGET");
        return { code: 0, stdout: JSON.stringify(suiteReport(file)) };
      }
      if (command.executable !== "docker") throw new Error("UNEXPECTED_EXECUTABLE");
      if (args[0] === "context" && args[1] === "show") return { code: 0, stdout: "desktop-linux\n" };
      if (args[0] === "context" && args[1] === "inspect") return { code: 0, stdout: endpoint };
      if (args[0] === "image" && args[1] === "inspect") return { code: 0, stdout: imageId };
      if (args[0] === "create") return { code: 0, stdout: containerId };
      if (args[0] === "inspect") return { code: 0, stdout: JSON.stringify(args.some(arg => arg.includes("NetworkSettings.Ports"))
        ? [{ HostIp: "127.0.0.1", HostPort: "55499" }] : inspection()) };
      if (args[0] === "start") return { code: 0, stdout: containerId };
      if (args[0] === "exec" && args[2] === "sh") return { code: 0, stdout: "" };
      if (args[0] === "exec" && args[2] === "psql") return { code: 0, stdout: "160010" };
      if (args[0] === "exec" && args[2] === "createdb") return { code: 0, stdout: "" };
      if (args[0] === "rm") return { code: 0, stdout: containerId };
      if (args[0] === "container" && args[1] === "ls") return { code: 0, stdout: "" };
      throw new Error("UNEXPECTED_DOCKER_COMMAND");
    },
  };
  return { io, commands, snapshots, progress, state };
}
const removalCommands = (commands: readonly Command[]) => commands.filter(command => dockerArgs(command)[0] === "rm");

describe("PostgreSQL verification policy", () => {
  it("retains only failing assertion ordinals, never names, messages, stacks or query values", () => {
    const report = suiteReport();
    report.success = false; report.numFailedTests = 1; report.numPassedTests = 3;
    report.testResults[0]!.assertionResults[1] = { status: "failed" };
    const unsafe = { ...report, testResults: report.testResults.map(file => ({ ...file, message: "private-parent-error",
      assertionResults: file.assertionResults.map(item => ({ ...item, fullName: "private-test-name", failureMessages: ["postgresql://private-value"], stack: "private-stack" })) })) };
    const result = summarizePostgresSuite(unsafe, resolve(input.root, POLICY.suites[0]), 4);
    expect(result.failedAssertionPositions).toEqual([2]);
    expect(result.passed).toBe(false); expect(JSON.stringify(result)).not.toMatch(/private|postgresql|failureMessages|stack/u);
  });
  it("only permits list or run and never accepts caller-selected URLs, Docker hosts, suites or cleanup targets", () => {
    expect(parsePostgresArguments(["--list"])).toBe("list"); expect(parsePostgresArguments(["--run"])).toBe("run");
    for (const args of [[], ["--database-url", "postgresql://production"], ["--run", "--host", "ssh://server"],
      ["--run", "--suite", POLICY.suites[0]], ["--run", "--cleanup", "foreign-container"], ["--list", "--run"]]) {
      expect(() => parsePostgresArguments(args)).toThrow("POSTGRES_ARGUMENTS_INVALID");
    }
  });
  it("requires the exact reviewed 22-file inventory without duplicate, missing or additional entries", () => {
    expect(POLICY.suites).toHaveLength(22); expect(POLICY.expectedTests).toEqual(suiteCounts);
    expect(suiteCounts.reduce((sum, count) => sum + count, 0)).toBe(773);
    // Discovery must equal the runner suites plus the reviewed standalone-lane suites, exactly once each.
    const all = [...POLICY.suites, ...POLICY.standaloneSuites];
    expect(POLICY.standaloneSuites.some(file => (POLICY.suites as readonly string[]).includes(file))).toBe(false);
    expect(validatePostgresInventory([...all].reverse())).toBe(true);
    expect(validatePostgresInventory(all.slice(1))).toBe(false);
    expect(validatePostgresInventory(POLICY.suites)).toBe(false);
    expect(validatePostgresInventory([...all, "tests/integration/unreviewed-postgres.test.ts"])).toBe(false);
    expect(validatePostgresInventory([...all.slice(1), all[1]!])).toBe(false);
  });
  it("isolates environment variables without changing the caller environment", () => {
    const original = { ...input.environment }, child = isolatedProcessEnvironment(input.environment);
    expect(child).toEqual({ PATH: "tool-path", SystemRoot: "C:\\Windows", TEMP: "local-temp", HOME: "local-home" });
    expect(input.environment).toEqual(original);
    expect(isolatedProcessEnvironment({ Path: "lookup", undefined: undefined, node_options: "injected" })).toEqual({ Path: "lookup" });
  });
  it.each(["ssh://server", "tcp://127.0.0.1:2375", "https://server", "unix:///tmp/unreviewed.sock", "", null])(
    "rejects unreviewed Docker endpoint %s", value => { expect(() => localDockerEndpoint(value)).toThrow("DOCKER_ENDPOINT_NOT_LOCAL"); },
  );
  it("gives runtime its required name and every suite a distinct bounded database identifier", () => {
    const names = POLICY.suites.map((_, index) => postgresSuiteDatabase(index));
    expect(names[0]).toBe("aigc_app_test"); expect(new Set(names).size).toBe(22);
    expect(names.every(name => /^[a-z0-9_]+$/u.test(name))).toBe(true);
    for (const index of [-1, 22, 0.5, Number.NaN]) expect(() => postgresSuiteDatabase(index)).toThrow("SUITE_INDEX_INVALID");
  });
  it("verifies the complete container ownership and refuses persistent or foreign mounts", () => {
    expect(() => assertOwnedContainer(inspection(), owned)).not.toThrow();
    const invalid = [
      { ...inspection(), Id: "e".repeat(64) }, { ...inspection(), Name: "/other-container" },
      { ...inspection(), Image: `sha256:${"e".repeat(64)}` }, { ...inspection(), Config: { Labels: {} } },
      { ...inspection(), HostConfig: { Binds: ["/host:/data"], Tmpfs: inspection().HostConfig.Tmpfs } },
      { ...inspection(), HostConfig: { Binds: null, Tmpfs: {} } },
      { ...inspection(), Mounts: [{ Type: "volume", Destination: "/var/lib/postgresql/data" }] },
      { ...inspection(), Mounts: [{ Type: "bind", Destination: "/private" }] },
    ];
    for (const value of invalid) expect(() => assertOwnedContainer(value, owned)).toThrow("CONTAINER_OWNERSHIP_UNVERIFIED");
  });
  it("only accepts a single exact loopback port binding", () => {
    expect(verifiedLoopbackPort([{ HostIp: "127.0.0.1", HostPort: "55499" }])).toBe(55499);
    for (const value of [[], null, [{ HostIp: "0.0.0.0", HostPort: "55499" }],
      [{ HostIp: "127.0.0.1", HostPort: "65536" }], [{ HostIp: "127.0.0.1", HostPort: "0" }],
      [{ HostIp: "127.0.0.1", HostPort: "5432" }, { HostIp: "::", HostPort: "5432" }]]) {
      expect(() => verifiedLoopbackPort(value)).toThrow("POSTGRES_PORT_NOT_LOOPBACK");
    }
  });
  it("accepts only an exact-file, nonempty, all-passed report with consistent totals", () => {
    const absolute = resolve(input.root, POLICY.suites[0]);
    expect(summarizePostgresSuite(suiteReport(), absolute, suiteCounts[0]!)).toMatchObject({ passed: true, testsPassed: suiteCounts[0], errorCode: null });
    for (const report of [null, {}, suiteReport(POLICY.suites[0], 0), suiteReport(POLICY.suites[0], 1), { ...suiteReport(), success: false },
      { ...suiteReport(), numTotalTests: 5 }, { ...suiteReport(), numPendingTests: 1 }, { ...suiteReport(), numTodoTests: 1 },
      { ...suiteReport(), testResults: [] }, { ...suiteReport(), testResults: [suiteReport().testResults[0], suiteReport().testResults[0]] },
      { ...suiteReport(), testResults: [{ ...suiteReport().testResults[0], name: resolve(input.root, "unrelated.test.ts") }] }]) {
      expect(summarizePostgresSuite(report, absolute, suiteCounts[0]!).passed).toBe(false);
    }
  });
});

describe("owned PostgreSQL verification runner (injected I/O only)", () => {
  it.each(["rehearsal", "source-verification", "final-persist"])("rejects cancellation during final %s work after all suites pass", async phase => {
    let cancelled = false;
    const test = fixture({ cancelled: () => cancelled });
    if (phase === "rehearsal") test.io.runRehearsal = async () => { cancelled = true; };
    if (phase === "source-verification") test.io.verifySource = async () => { cancelled = true; return true; };
    const persist = test.io.persist;
    test.io.persist = async report => {
      if (phase === "final-persist" && report.status === "passed") cancelled = true;
      await persist(report);
    };
    const report = await runPostgresVerification(input, test.io);
    expect(report).toMatchObject({ status: "failed", errors: ["RUN_CANCELLED"], cleanup: { verifiedAbsent: true } });
    expect(test.snapshots.at(-1)?.status).toBe("failed");
  });
  it("runs an internal rehearsal only after all suites, closes access and includes its outcome in cleanup evidence", async () => {
    const test = fixture();
    let savedAccess: Parameters<NonNullable<RunnerIO["runRehearsal"]>>[0] | undefined;
    test.io.runRehearsal = async access => {
      expect(test.state.suiteCalls).toBe(22); savedAccess = access;
      expect(await access.createDatabase("ido_rehearsal_positive")).toMatch(/127\.0\.0\.1:55499\/ido_rehearsal_positive$/u);
    };
    const report = await runPostgresVerification(input, test.io);
    expect(report).toMatchObject({ status: "passed", rehearsal: "passed", cleanup: { verifiedAbsent: true } });
    await expect(savedAccess!.createDatabase("ido_rehearsal_fresh")).rejects.toThrow("REHEARSAL_ACCESS_CLOSED");
  });
  it("fails and cleans up when a rehearsal rejects, retaining no raw SQL/credential error", async () => {
    const test = fixture(); test.io.runRehearsal = async () => { throw new Error("private-query-or-credentials"); };
    const report = await runPostgresVerification(input, test.io);
    expect(report).toMatchObject({ status: "failed", rehearsal: "failed", errors: ["REHEARSAL_FAILED"], cleanup: { verifiedAbsent: true } });
    expect(JSON.stringify(report)).not.toContain("private-query");
  });
  it("does not start a rehearsal when any required PostgreSQL suite fails", async () => {
    const test = fixture({ override: command => command.executable === input.nodeExecutable ? { code: 1, stdout: "" } : undefined });
    let invoked = false; test.io.runRehearsal = async () => { invoked = true; };
    const report = await runPostgresVerification(input, test.io);
    expect(invoked).toBe(false); expect(report.status).toBe("failed"); expect(report.rehearsal).toBe("pending");
    expect(report.cleanup.verifiedAbsent).toBe(true);
  });
  it("runs all 22 suites in empty distinct databases and records verified cleanup without enabling release", async () => {
    const test = fixture(), report = await runPostgresVerification(input, test.io);
    expect(report).toMatchObject({ status: "passed", deploymentReady: false, postgresqlVersion: "160010", errors: [],
      cleanup: { status: "removed", containerId, verifiedAbsent: true, errorCode: null } });
    expect(report.suites.map(suite => suite.file)).toEqual(POLICY.suites);
    expect(report.suites.reduce((sum, suite) => sum + suite.testsPassed, 0)).toBe(773);
    expect(report.suites.every(suite => suite.testsFailed === 0 && suite.testsSkipped === 0)).toBe(true);
    const tests = test.commands.filter(command => command.executable === input.nodeExecutable);
    const accountCommand = tests.find(command => command.args[2] === "tests/integration/account-postgres.test.ts")!;
    expect(accountCommand.args).toContain("--config");
    expect(accountCommand.args).toContain(resolve(input.root,"tests/fixtures/account-postgres.config.ts"));
    const createdDatabases = test.commands.filter(command => dockerArgs(command)[2] === "createdb").map(command => dockerArgs(command).at(-1));
    expect(createdDatabases).toEqual(report.suites.map(suite => suite.databaseName)); expect(new Set(createdDatabases).size).toBe(22);
    tests.forEach((command, index) => {
      expect(command.args).toContain("--maxWorkers=1"); expect(command.args).toContain("--no-file-parallelism");
      expect(command.env).toEqual({ ...isolatedProcessEnvironment(input.environment), NODE_ENV: "test", SKIP_LOCAL_ENV_FILE: "true",
        AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", TEST_DATABASE_URL: `postgresql://postgres:${input.password}@127.0.0.1:55499/${postgresSuiteDatabase(index)}` });
    });
    const create = test.commands.find(command => dockerArgs(command)[0] === "create")!;
    expect(dockerArgs(create)).toContain("never"); expect(dockerArgs(create)).toContain("127.0.0.1::5432");
    expect(dockerArgs(create).at(-1)).toBe(imageId); expect(create.env.POSTGRES_PASSWORD).toBe(input.password);
    expect(dockerArgs(create)).not.toContain(input.password);
    const targeted = test.commands.filter(command => command.executable === "docker" && dockerArgs(command)[0] !== "context");
    expect(targeted.every(command => command.args[0] === "--host" && command.args[1] === endpoint)).toBe(true);
    expect(test.commands.some(command => command.args.some(arg => /compose|prune|worker:once|server\/index|--volumes/u.test(arg)))).toBe(false);
    expect(removalCommands(test.commands).map(command => dockerArgs(command))).toEqual([["rm", "--force", containerId]]);
    expect(test.progress).toHaveLength(22); expect(test.snapshots.at(-1)).toEqual(report);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(input.password);
    // Reviewed suite paths can contain "ai-private-"; reject the actual inherited values.
    for (const value of Object.values(input.environment)) if (value?.includes("private-")) expect(serialized).not.toContain(value);
  });
  it.each(["missing", "additional", "duplicate"])("rejects %s inventory before any Docker command", async mode => {
    const discoveredSuites = mode === "missing" ? POLICY.suites.slice(1) : mode === "additional"
      ? [...POLICY.suites, "tests/integration/new-postgres.test.ts"] : [...POLICY.suites.slice(1), POLICY.suites[1]];
    const test = fixture(), report = await runPostgresVerification({ ...input, discoveredSuites }, test.io);
    expect(report.errors).toContain("SUITE_INVENTORY_MISMATCH"); expect(test.commands).toEqual([]);
    expect(report.cleanup.status).toBe("not-created"); expect(report.status).toBe("failed");
  });
  it("rejects unsafe run identifiers before invoking tools", async () => {
    const test = fixture(), report = await runPostgresVerification({ ...input, executionId: "../../foreign-resource" }, test.io);
    expect(report.errors).toContain("RUN_INPUT_INVALID"); expect(test.commands).toEqual([]);
  });
  it("refuses a remote active context before inspecting images or creating resources", async () => {
    const test = fixture({ override: command => dockerArgs(command)[0] === "context" && dockerArgs(command)[1] === "inspect"
      ? { code: 0, stdout: "ssh://remote-engine" } : undefined });
    const report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("DOCKER_ENDPOINT_NOT_LOCAL"); expect(test.commands).toHaveLength(2);
    expect(report.cleanup.status).toBe("not-created");
  });
  it("fails closed when the local PG16 image is absent, without pulling or creating", async () => {
    const test = fixture({ override: command => dockerArgs(command)[0] === "image" ? { code: 1, stdout: "" } : undefined });
    const report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("DOCKER_IMAGE_UNAVAILABLE"); expect(test.state.createSeen).toBe(false);
    expect(test.commands.some(command => dockerArgs(command)[0] === "pull")).toBe(false);
  });
  it.each(["empty", "skipped", "failed", "malformed", "wrong-file"])("never accepts a %s suite report despite exit zero", async kind => {
    const test = fixture({ override: (command, state) => {
      if (command.executable !== input.nodeExecutable || state.suiteCalls !== 1) return undefined;
      const report = suiteReport();
      if (kind === "malformed") return { code: 0, stdout: "not JSON private-provider-output" };
      if (kind === "empty") return { code: 0, stdout: JSON.stringify(suiteReport(POLICY.suites[0], 0)) };
      if (kind === "skipped") { report.numPassedTests = 3; report.numPendingTests = 1; report.testResults[0].assertionResults[0].status = "pending"; }
      if (kind === "failed") { report.numPassedTests = 3; report.numFailedTests = 1; report.testResults[0].assertionResults[0].status = "failed"; }
      if (kind === "wrong-file") report.testResults[0].name = resolve(input.root, "unrelated.test.ts");
      return { code: 0, stdout: JSON.stringify(report) };
    } });
    const report = await runPostgresVerification(input, test.io);
    expect(report.status).toBe("failed"); expect(report.suites).toHaveLength(22);
    expect(report.suites[0].passed).toBe(false); expect(report.suites.slice(1).every(suite => suite.passed)).toBe(true);
    expect(report.cleanup.status).toBe("removed"); expect(JSON.stringify(report)).not.toContain("private-provider-output");
  });
  it("preserves a nonzero test exit as failure even with an all-passed JSON payload", async () => {
    const test = fixture({ override: (command, state) => command.executable === input.nodeExecutable && state.suiteCalls === 1
      ? { code: 1, stdout: JSON.stringify(suiteReport()) } : undefined });
    const report = await runPostgresVerification(input, test.io);
    expect(report.suites[0]).toMatchObject({ passed: false, errorCode: "SUITE_EXECUTION_FAILED" });
    expect(report.status).toBe("failed"); expect(report.suites).toHaveLength(22); expect(report.cleanup.verifiedAbsent).toBe(true);
  });
  it("does not delete anything when an uncertain create cannot be resolved to an owned container", async () => {
    const test = fixture({ override: command => {
      const args = dockerArgs(command);
      if (args[0] === "create") return { code: 1, stdout: "" };
      if (args[0] === "inspect") return { code: 1, stdout: "" };
      return undefined;
    } });
    const report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("DOCKER_CREATE_FAILED"); expect(report.cleanup.status).toBe("retained");
    expect(report.cleanup.verifiedAbsent).toBe(false); expect(removalCommands(test.commands)).toEqual([]);
  });
  it("cleans an uncertain create only after verifying its random name, ID, label, image and mounts", async () => {
    const test = fixture({ override: command => dockerArgs(command)[0] === "create" ? { code: 0, stdout: "truncated-id" } : undefined });
    const report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("DOCKER_CREATE_ID_INVALID"); expect(report.status).toBe("failed");
    expect(report.cleanup).toMatchObject({ status: "removed", containerId, verifiedAbsent: true });
    expect(test.commands.some(command => dockerArgs(command)[0] === "inspect" && dockerArgs(command).at(-1) === owned.name)).toBe(true);
    expect(removalCommands(test.commands)).toHaveLength(1);
  });
  it("never starts or removes a container with a wrong ownership label, including uncertain creates", async () => {
    for (const uncertain of [false, true]) {
      const test = fixture({ override: command => {
        const args = dockerArgs(command);
        if (uncertain && args[0] === "create") return { code: 1, stdout: "" };
        if (args[0] === "inspect") return { code: 0, stdout: JSON.stringify({ ...inspection(), Config: { Labels: { [POLICY.ownerLabel]: "other-run" } } }) };
        return undefined;
      } });
      const report = await runPostgresVerification(input, test.io);
      expect(report.errors).toContain("CONTAINER_OWNERSHIP_UNVERIFIED"); expect(report.cleanup.status).toBe("retained");
      expect(test.commands.some(command => dockerArgs(command)[0] === "start")).toBe(false);
      expect(removalCommands(test.commands)).toEqual([]);
    }
  });
  it("rechecks ownership immediately before cleanup and retains a container whose name no longer matches", async () => {
    const test = fixture({ override: (command, state) => {
      const args = dockerArgs(command);
      if (state.suiteCalls === 22 && args[0] === "inspect") return { code: 0, stdout: JSON.stringify({ ...inspection(), Name: "/changed-owner" }) };
      return undefined;
    } });
    const report = await runPostgresVerification(input, test.io);
    expect(report.suites.every(suite => suite.passed)).toBe(true); expect(report.status).toBe("failed");
    expect(report.cleanup).toMatchObject({ status: "retained", verifiedAbsent: false, errorCode: "CONTAINER_OWNERSHIP_UNVERIFIED" });
    expect(removalCommands(test.commands)).toEqual([]);
  });
  it("never runs a suite if Docker reports a non-loopback port", async () => {
    const test = fixture({ override: command => command.args.some(arg => arg.includes("NetworkSettings.Ports"))
      ? { code: 0, stdout: JSON.stringify([{ HostIp: "0.0.0.0", HostPort: "55499" }]) } : undefined });
    const report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("POSTGRES_PORT_NOT_LOOPBACK"); expect(test.state.suiteCalls).toBe(0);
    expect(report.cleanup.verifiedAbsent).toBe(true);
  });
  it.each(["start", "ready", "version", "createdb"])("cleans its owned container after %s failure", async failure => {
    const test = fixture({ override: command => {
      const args = dockerArgs(command);
      if (failure === "start" && args[0] === "start") return { code: 1, stdout: "" };
      if (failure === "ready" && args[0] === "exec" && args[2] === "sh") return { code: 1, stdout: "" };
      if (failure === "version" && args[0] === "exec" && args[2] === "psql") return { code: 0, stdout: "170001" };
      if (failure === "createdb" && args[0] === "exec" && args[2] === "createdb") return { code: 1, stdout: "" };
      return undefined;
    } });
    const report = await runPostgresVerification(input, test.io);
    expect(report.status).toBe("failed"); expect(report.cleanup.status).toBe("removed"); expect(removalCommands(test.commands)).toHaveLength(1);
    expect(test.state.suiteCalls).toBe(0);
  });
  it.each(["remove", "still-present", "disconnected"])("does not claim cleanup success when %s", async failure => {
    const test = fixture({ override: command => {
      const args = dockerArgs(command);
      if (failure === "remove" && args[0] === "rm") return { code: 1, stdout: "" };
      if (args[0] === "container" && args[1] === "ls") return failure === "still-present"
        ? { code: 0, stdout: containerId } : failure === "disconnected" ? { code: 1, stdout: "" } : undefined;
      return undefined;
    } });
    const report = await runPostgresVerification(input, test.io);
    expect(report.status).toBe("failed"); expect(report.cleanup.status).toBe("retained"); expect(report.cleanup.verifiedAbsent).toBe(false);
    expect(report.suites.every(suite => suite.passed)).toBe(true);
  });
  it("handles cancellation before create without touching Docker", async () => {
    const test = fixture({ cancelled: () => true }), report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("RUN_CANCELLED"); expect(test.commands).toEqual([]); expect(report.cleanup.status).toBe("not-created");
  });
  it("stops scheduling after cancellation but still verifies and removes its owned container", async () => {
    let cancelled = false;
    const test = fixture({ cancelled: () => cancelled, override: command => {
      if (command.executable === input.nodeExecutable) cancelled = true;
      return undefined;
    } });
    const report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("RUN_CANCELLED"); expect(report.suites).toHaveLength(1);
    expect(report.cleanup.verifiedAbsent).toBe(true); expect(removalCommands(test.commands)).toHaveLength(1);
  });
  it("contains unexpected execution failures and never persists raw exceptions or secrets", async () => {
    const test = fixture({ override: command => {
      if (command.executable === input.nodeExecutable) throw new Error(`private-provider-failure:${input.password}`);
      return undefined;
    } });
    const report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("RUNNER_UNEXPECTED_FAILURE"); expect(report.cleanup.status).toBe("removed");
    expect(JSON.stringify(report)).not.toContain("private-provider-failure"); expect(JSON.stringify(report)).not.toContain(input.password);
  });
  it("refuses to proceed when initial evidence cannot be persisted", async () => {
    const test = fixture({ persistFailureAt: 1 }), report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("EVIDENCE_WRITE_FAILED"); expect(test.commands).toEqual([]); expect(report.status).toBe("failed");
  });
  it("still cleans a known container when persisting the create receipt fails", async () => {
    const test = fixture({ persistFailureAt: 3 }), report = await runPostgresVerification(input, test.io);
    expect(report.errors).toContain("EVIDENCE_WRITE_FAILED"); expect(report.cleanup.verifiedAbsent).toBe(true);
    expect(removalCommands(test.commands)).toHaveLength(1); expect(report.status).toBe("failed");
  });
  it("cannot report success when final evidence persistence fails after verified cleanup", async () => {
    const test = fixture(), initialPersist = test.io.persist;
    test.io.persist = async report => {
      if (report.status === "passed") throw new Error("final-evidence-write-failure");
      await initialPersist(report);
    };
    const report = await runPostgresVerification(input, test.io);
    expect(report.status).toBe("failed"); expect(report.errors).toContain("EVIDENCE_WRITE_FAILED");
    expect(report.cleanup.verifiedAbsent).toBe(true);
  });
  it("rejects otherwise successful results when the source fingerprint changes during execution", async () => {
    const test = fixture(); test.io.verifySource = async () => false;
    const report = await runPostgresVerification(input, test.io);
    expect(report.status).toBe("failed"); expect(report.errors).toContain("SOURCE_CHANGED_DURING_RUN");
    expect(report.suites.every(suite => suite.passed)).toBe(true); expect(report.cleanup.verifiedAbsent).toBe(true);
  });
  it("does not equate unavailable final source provenance with an unchanged source", async () => {
    const test = fixture(); test.io.verifySource = async () => { throw new Error("private-source-verification-failure"); };
    const report = await runPostgresVerification(input, test.io);
    expect(report.status).toBe("failed"); expect(report.errors).toContain("SOURCE_VERIFICATION_FAILED");
    expect(report.cleanup.verifiedAbsent).toBe(true); expect(JSON.stringify(report)).not.toContain("private-source-verification-failure");
  });
});
