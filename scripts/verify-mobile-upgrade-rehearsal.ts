import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_CONTRACT_VERSION } from "../server/api/contracts.ts";
import type { Database } from "../server/core/database.ts";
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { postgresSchemaMigrations } from "../server/storage/postgres/schema-migrations.ts";
import { assertLegacyInvariantsEqual, readLegacyInvariants, readMigrationLedger } from "../tests/fixtures/mobile-legacy-rehearsal.ts";
import { LEGACY_REHEARSAL_ERROR_CODES, runLegacyUpgradeScenarios } from "../tests/fixtures/mobile-upgrade-scenarios.ts";
import { validateIntegrationPlan } from "./inspect-mobile-integration-plan.ts";
import { REHEARSAL_DATABASES } from "./postgres-rehearsal-access.ts";
import type { RehearsalBackup } from "./postgres-rehearsal-access.ts";
import { readDatabaseSnapshot } from "./rehearsal/database-snapshot.ts";
import { runPostgresVerification } from "./postgres-verification-runner.ts";
import { executeVerificationCommand, provenance } from "./verify-postgres-isolated.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export function parseUpgradeArguments(args: readonly string[]): "plan" | "run" {
  if (args.length !== 1 || !["--plan", "--run"].includes(args[0] ?? "")) throw new Error("REHEARSAL_ARGUMENTS_INVALID");
  return args[0] === "--plan" ? "plan" : "run";
}
export function requireFrozenUpgradePlan(value: unknown) {
  const result = validateIntegrationPlan(value, postgresSchemaMigrations, API_CONTRACT_VERSION);
  if (!result.planValid || result.baselineIndex !== 10 || postgresSchemaMigrations.length !== 93) throw new Error("REHEARSAL_PLAN_DRIFT");
}
export function rehearsalFailure(cause: unknown) {
  const error = cause as { message?: unknown; code?: unknown } | null;
  const safeCodes: readonly string[] = [...LEGACY_REHEARSAL_ERROR_CODES, "REHEARSAL_DATABASE_CLOSE_FAILED"];
  return { code: typeof error?.message === "string" && safeCodes.includes(error.message) ? error.message : "REHEARSAL_SCENARIO_FAILED",
    sqlState: typeof error?.code === "string" && /^[0-9A-Z]{5}$/u.test(error.code) ? error.code : null };
}
export async function closeRehearsalDatabases(databases: readonly Pick<Database, "close">[]): Promise<void> {
  const closed = await Promise.allSettled(databases.map(database => database.close()));
  if (closed.some(result => result.status === "rejected")) throw new Error("REHEARSAL_DATABASE_CLOSE_FAILED");
}

async function main() {
  const mode = parseUpgradeArguments(process.argv.slice(2));
  requireFrozenUpgradePlan(JSON.parse(await readFile(resolve(ROOT, "config/mobile-integration-rehearsal-plan.json"), "utf8")) as unknown);
  if (mode === "plan") {
    process.stdout.write(`${JSON.stringify({ scope: "local-synthetic-legacy-upgrade", databases: REHEARSAL_DATABASES,
      baselineMigrations: 11, targetMigrations: 93, migrationsToApply: 82, fullPostgresSuites: 16,
      sqlExecuted: false, backupStorage: "owned-container-tmpfs-only", deploymentReady: false }, null, 2)}\n`);
    return;
  }
  const source = await provenance(), executionId = randomUUID();
  const directory = resolve(ROOT, ".tmp/mobile-upgrade-rehearsal", executionId);
  const vitestCli = resolve(ROOT, "node_modules/vitest/vitest.mjs");
  await access(vitestCli); await mkdir(directory, { recursive: true });
  const persist = async (name: "report" | "postgres", value: unknown) => {
    const temporary = resolve(directory, `${name}.pending.json`);
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, resolve(directory, `${name}.json`));
  };
  const report = { schemaVersion: 1, scope: "local-synthetic-legacy-upgrade", executionId, ...source,
    status: "running" as "running" | "passed" | "failed", startedAt: new Date().toISOString(), completedAt: null as string | null,
    deploymentReady: false, realUserDataUsed: false, backupStorage: "owned-container-tmpfs-only",
    backupReusableAfterCleanup: false, baseline: null as Awaited<ReturnType<typeof readDatabaseSnapshot>> | null,
    backup: null as RehearsalBackup | null, scenarios: null as Awaited<ReturnType<typeof runLegacyUpgradeScenarios>> | null,
    restore: null as { databaseName: string; snapshotEqual: true; ledgerEqual: true; invariantsEqual: true;
      schemaId: string; durationMs: number } | null,
    stage: "postgres-contracts", failure: null as ReturnType<typeof rehearsalFailure> | null,
    errors: [] as string[], limitations: ["SYNTHETIC_DATA_ONLY", "NEGATIVE_0089_SIDE_BACK_ONLY", "NO_OLD_BINARY_OR_READINESS_MATRIX",
      "NO_OWNER_ACL_OR_NON_SUPERUSER_RESTORE_PROOF", "NO_PITR_OR_ACCEPTED_RPO_RTO", "NO_PROCESS_KILL_OR_NETWORK_FAILURE_INJECTION",
      "NO_STAGING_OR_DEVICE_ACCEPTANCE"] };
  await persist("report", report);
  let cancelled = false;
  const cancel = () => { cancelled = true; };
  process.on("SIGINT", cancel); process.on("SIGTERM", cancel);
  try {
    const discoveredSuites = (await readdir(resolve(ROOT, "tests/integration")))
      .filter(file => file.endsWith("-postgres.test.ts") || file === "postgres-runtime.test.ts").map(file => `tests/integration/${file}`);
    const postgres = await runPostgresVerification({ root: ROOT, nodeExecutable: process.execPath, vitestCli, executionId,
      password: randomBytes(32).toString("hex"), discoveredSuites, provenance: source, environment: process.env }, {
      command: executeVerificationCommand, cancelled: () => cancelled, persist: value => persist("postgres", value),
      progress: message => { process.stdout.write(`${message}\n`); },
      verifySource: async () => { const current = await provenance();
        return current.sourceCheckpoint === source.sourceCheckpoint && current.sourceSha256 === source.sourceSha256; },
      async runRehearsal(owned) {
        const databases: Database[] = [];
        let failed = false;
        try {
          for (const name of REHEARSAL_DATABASES) {
            const url = new URL(await owned.createDatabase(name));
            url.searchParams.set("options", "-c statement_timeout=60000 -c lock_timeout=15000 -c idle_in_transaction_session_timeout=60000");
            databases.push(createPostgresDatabase({ connectionString: url.toString(), applicationName: "ido-local-upgrade-rehearsal", maxConnections: 4 }));
          }
          const [positive, negativeSide, negativeBack, concurrent, fresh, restored] = databases;
          assert(positive && negativeSide && negativeBack && concurrent && fresh && restored);
          let baselineLedger: Awaited<ReturnType<typeof readMigrationLedger>> | null = null;
          let baselineInvariants: Awaited<ReturnType<typeof readLegacyInvariants>> | null = null;
          process.stdout.write("Legacy rehearsal: baseline, upgrade, negative atomicity, replay/concurrency, fresh schema\n");
          report.scenarios = await runLegacyUpgradeScenarios({ positive, negativeSide, negativeBack, concurrent, fresh,
            readSnapshot: readDatabaseSnapshot,
            progress: stage => { report.stage = stage; process.stdout.write(`Legacy rehearsal: ${stage}\n`); },
            async beforePositiveUpgrade(database) {
              report.baseline = await readDatabaseSnapshot(database);
              baselineLedger = await readMigrationLedger(database); baselineInvariants = await readLegacyInvariants(database);
              report.backup = await owned.backupDatabase("ido_rehearsal_positive");
              await persist("report", report);
            } });
          await persist("report", report);
          assert(report.backup && report.baseline && baselineLedger && baselineInvariants);
          process.stdout.write("Legacy rehearsal: custom backup restore to separate empty database\n");
          report.stage = "backup-restore";
          const started = performance.now();
          await owned.restoreBackup(report.backup, "ido_rehearsal_restore");
          assert.deepEqual(await readDatabaseSnapshot(restored), report.baseline);
          assert.deepEqual(await readMigrationLedger(restored), baselineLedger);
          assertLegacyInvariantsEqual(baselineInvariants, await readLegacyInvariants(restored));
          report.restore = { databaseName: "ido_rehearsal_restore", snapshotEqual: true, ledgerEqual: true, invariantsEqual: true,
            schemaId: postgresSchemaMigrations[10]!.id, durationMs: Math.round(performance.now() - started) };
          report.stage = "complete";
        } catch (cause) { report.failure = rehearsalFailure(cause); failed = true; }
        // Drain pools after both success and failure, preserving the original diagnosis.
        try { await closeRehearsalDatabases(databases); }
        catch (cause) {
          report.stage = "database-close";
          report.failure ??= rehearsalFailure(cause); failed = true;
        }
        if (failed) throw new Error(report.failure?.code ?? "REHEARSAL_SCENARIO_FAILED");
      },
    });
    report.errors = postgres.errors;
    report.status = postgres.status === "passed" && postgres.rehearsal === "passed" && report.restore && report.scenarios ? "passed" : "failed";
    report.completedAt = new Date().toISOString();
    await persist("report", { ...report, postgres: { status: postgres.status, suites: postgres.suites.length,
      testsPassed: postgres.suites.reduce((sum, suite) => sum + suite.testsPassed, 0), version: postgres.postgresqlVersion,
      imageId: postgres.imageId, cleanup: postgres.cleanup } });
    process.stdout.write(`${JSON.stringify({ status: report.status, executionId, errors: report.errors,
      cleanup: postgres.cleanup, reportPath: resolve(directory, "report.json"), deploymentReady: false }, null, 2)}\n`);
    if (report.status !== "passed") process.exitCode = 1;
  } finally { process.off("SIGINT", cancel); process.off("SIGTERM", cancel); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(cause => {
    console.error(cause instanceof Error && ["REHEARSAL_ARGUMENTS_INVALID", "REHEARSAL_PLAN_DRIFT"].includes(cause.message)
      ? cause.message : "REHEARSAL_PREFLIGHT_OR_EVIDENCE_FAILED");
    process.exitCode = 1;
  });
}
