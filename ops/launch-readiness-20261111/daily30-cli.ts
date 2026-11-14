import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyDaily30, captureDaily30Plan, isDaily30Refusal, planDaily30, verifyDaily30, TARGET_DATABASE, type Daily30Plan } from "./daily30.ts";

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
  return /^[A-Z0-9_]{1,100}$/u.test(code) ? code : "DAILY30_OPERATION_FAILED";
}
/** DATABASE_URL stays in the protected environment. Tests inject only an isolated database and output sinks. */
export async function runDaily30Cli(args: readonly string[], dependencies: CliDependencies = defaults): Promise<number> {
  let db: ReturnType<typeof createPostgresDatabase> | undefined, plan: Daily30Plan | undefined;
  let applyStarted = false, failed = false, exitCode = 0;
  const verifyMode = args[0] === "verify";
  let output: Record<string, unknown>;
  try {
    const [mode, ...raw] = args, options = new Map<string, string>();
    if (mode !== "plan" && mode !== "apply" && mode !== "verify") throw Error("DAILY30_USAGE");
    for (let n = 0; n < raw.length; n += 2) {
      const key = raw[n], value = raw[n + 1];
      if (!key || !value || options.has(key)) throw Error("DAILY30_ARGUMENT_INVALID");
      options.set(key, value);
    }
    const wanted = mode === "plan" ? ["--actor", "--operation", "--reason", "--out"] : ["--plan"];
    if (options.size !== wanted.length || wanted.some(key => !options.has(key))) throw Error("DAILY30_ARGUMENT_INVALID");
    const connection = dependencies.environment.DATABASE_URL;
    if (!connection) throw Error("DAILY30_DATABASE_ENV_REQUIRED");
    const url = new URL(connection);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || decodeURIComponent(url.pathname) !== `/${TARGET_DATABASE}`) throw Error("DAILY30_DATABASE_MISMATCH");
    if (mode === "apply" || mode === "verify") {
      const bytes = readFileSync(options.get("--plan")!);
      if (bytes.length > 32768) throw Error("DAILY30_PLAN_TOO_LARGE");
      const content = bytes.toString("utf8").replaceAll("\r\n", "\n"), input: unknown = JSON.parse(content);
      if (content !== JSON.stringify(input, null, 2) + "\n") throw Error("DAILY30_PLAN_FILE_CHANGED");
      plan = captureDaily30Plan(input);
    }
    db = dependencies.createDatabase({ connectionString: connection, applicationName: "ido-daily30-launch-plan-v1", maxConnections: 1 });
    if (mode === "plan") {
      plan = await planDaily30(db, options.get("--actor")!, options.get("--operation")!, options.get("--reason")!);
      writeFileSync(options.get("--out")!, JSON.stringify(plan, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      output = { status: "daily30-plan-created-not-applied", planSha256: plan.planSha256, plan };
    } else if (mode === "verify") {
      output = { ...await verifyDaily30(db, plan) };
    } else {
      applyStarted = true;
      const result = await applyDaily30(db, plan);
      // The receipt is historical authority for this operation, not proof that this policy remains current.
      output = { status: result.replayed ? "daily30-historical-receipt-replayed" : "daily30-policy-published", ...result, currentPolicyVerified: false };
    }
  } catch (error) {
    failed = true; exitCode = 1;
    // Only the tool's actual validation type proves refusal. Never infer transaction outcome from an error string/code.
    output = { status: applyStarted && !isDaily30Refusal(error) ? "daily30-outcome-unknown" : "daily30-refused", code: safeCode(error),
      ...(verifyMode ? { currentPolicyVerified: false, databaseWrites: 0 } : {}),
      ...(plan ? { operationId: plan.operationId, actorId: plan.actor.id, planSha256: plan.planSha256 } : {}) };
  }
  if (db) {
    try { await db.close(); }
    catch (error) {
      // An acknowledged commit/replay cannot be reversed by a later pool-cleanup error.
      output = { ...output, cleanup: { status: "daily30-cleanup-failed", code: safeCode(error) } };
      exitCode = 2;
    }
  }
  (failed ? dependencies.stderr : dependencies.stdout)(JSON.stringify(output, null, 2) + "\n");
  return exitCode;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  void runDaily30Cli(process.argv.slice(2)).then(code => { process.exitCode = code; }, () => {
    process.stderr.write(JSON.stringify({ status: "daily30-outcome-unknown", code: "DAILY30_OUTPUT_FAILED" }) + "\n"); process.exitCode = 2;
  });
}
