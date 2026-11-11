import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { TARGET_DATABASE } from "./daily30.ts";
import { applyMigration0149, captureMigration0149Plan, isMigration0149Refusal, planMigration0149, type Migration0149Plan, type MigrationInstallation } from "./migration0149.ts";

interface CliDependencies {
  environment: NodeJS.ProcessEnv;
  createDatabase: typeof createPostgresDatabase;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}
const defaults: CliDependencies = { environment: process.env, createDatabase: createPostgresDatabase,
  stdout: text => { process.stdout.write(text); }, stderr: text => { process.stderr.write(text); } };
function safeCode(error: unknown): string {
  const e = error && typeof error === "object" ? error as { code?: unknown; message?: unknown } : null;
  const code = String(e?.code ?? e?.message ?? "");
  return /^[A-Z0-9_]{1,100}$/u.test(code) ? code : "MIGRATION0149_OPERATION_FAILED";
}
/** Dependencies permit fault injection in isolated tests; the executable always uses the real defaults. */
export async function runMigration0149Cli(args: readonly string[], dependencies: CliDependencies = defaults): Promise<number> {
  let db: ReturnType<typeof createPostgresDatabase> | undefined, plan: Migration0149Plan | undefined;
  let applyStarted = false, failed = false, exitCode = 0;
  let output: Record<string, unknown>;
  try {
    const [mode, ...raw] = args, options = new Map<string, string>();
    if (mode !== "plan" && mode !== "apply") throw Error("MIGRATION0149_USAGE");
    for (let n = 0; n < raw.length; n += 2) {
      const key = raw[n], value = raw[n + 1];
      if (!key || !value || options.has(key)) throw Error("MIGRATION0149_ARGUMENT_INVALID");
      options.set(key, value);
    }
    const wanted = mode === "plan" ? ["--operation", "--installation", "--out"] : ["--plan"];
    if (wanted.length !== options.size || wanted.some(k => !options.has(k))) throw Error("MIGRATION0149_ARGUMENT_INVALID");
    if (mode === "plan" && !["require-installed", "install-missing"].includes(options.get("--installation")!)) throw Error("MIGRATION0149_ARGUMENT_INVALID");
    const connection = dependencies.environment.DATABASE_URL;
    if (!connection) throw Error("MIGRATION0149_DATABASE_ENV_REQUIRED");
    const url = new URL(connection);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || decodeURIComponent(url.pathname) !== `/${TARGET_DATABASE}`) throw Error("MIGRATION0149_DATABASE_MISMATCH");
    if (mode === "apply") {
      const bytes = readFileSync(options.get("--plan")!);
      if (bytes.length > 16384) throw Error("MIGRATION0149_PLAN_TOO_LARGE");
      const source = bytes.toString("utf8").replaceAll("\r\n", "\n"), input: unknown = JSON.parse(source);
      if (source !== JSON.stringify(input, null, 2) + "\n") throw Error("MIGRATION0149_PLAN_FILE_CHANGED");
      plan = captureMigration0149Plan(input);
    }
    db = dependencies.createDatabase({ connectionString: connection, applicationName: "ido-migration0149-operator-v1", maxConnections: 1 });
    if (mode === "plan") {
      plan = await planMigration0149(db, options.get("--operation")!, options.get("--installation")! as MigrationInstallation);
      writeFileSync(options.get("--out")!, JSON.stringify(plan, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      output = { status: "migration0149-plan-created-not-applied", plan };
    } else {
      applyStarted = true;
      output = { ...await applyMigration0149(db, plan) };
    }
  } catch (error) {
    failed = true; exitCode = 1;
    // Only our explicit validation refusal proves no COMMIT was attempted. A connection/commit/release error can lose its acknowledgement.
    output = { status: applyStarted && !isMigration0149Refusal(error) ? "migration0149-outcome-unknown" : "migration0149-refused", code: safeCode(error),
      ...(plan ? { operationId: plan.operationId, planSha256: plan.planSha256 } : {}) };
  }
  if (db) {
    try { await db.close(); }
    catch (error) {
      // run() already resolved a confirmed COMMIT (or reconciliation). Pool cleanup cannot turn that into a refused migration.
      output = { ...output, cleanup: { status: "migration0149-cleanup-failed", code: safeCode(error) } };
      exitCode = 2;
    }
  }
  (failed ? dependencies.stderr : dependencies.stdout)(JSON.stringify(output, null, 2) + "\n");
  return exitCode;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  void runMigration0149Cli(process.argv.slice(2)).then(code => { process.exitCode = code; }, () => {
    process.stderr.write(JSON.stringify({ status: "migration0149-outcome-unknown", code: "MIGRATION0149_OUTPUT_FAILED" }) + "\n"); process.exitCode = 2;
  });
}
