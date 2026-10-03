import { execFile } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import type { Database } from "../../server/core/database.ts";
import { outputReviewChecksum } from "../../server/storage/postgres/agent-output-review-schema.ts";

export async function runOutputReviewOperator(database: Database, databaseName: string,
  overrides: Record<string, string | boolean> = {}, evidence?: unknown) {
  const identity = (await database.query<{ system: string; oid: string }>(
    "select system_identifier::text system,(select oid::text from pg_database where datname=current_database()) oid from pg_control_system()"
  )).rows[0]!;
  const values: Record<string, string | boolean> = { operation: "check", "database-name": databaseName,
    "system-identifier": identity.system, "database-oid": identity.oid, "expected-checksum": outputReviewChecksum, ...overrides };
  let directory: string | undefined, path: string | undefined;
  let result: { code: number; stdout: string; stderr: string } | undefined, failure: unknown;
  async function cleanup() {
    if (!directory) return;
    const target = resolve(directory);
    if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith("ido-synthetic-review-")) throw Error("SYNTHETIC_CLEANUP_TARGET_INVALID");
    if (path) await chmod(path, 0o600);
    await rm(target, { recursive: true, force: true });
  }
  try {
    if (evidence !== undefined) {
      directory = await mkdtemp(join(tmpdir(), "ido-synthetic-review-")); path = join(directory, "evidence.json");
      const data = JSON.stringify(evidence); await writeFile(path, data, { mode: 0o400 }); await chmod(path, 0o400);
      values["evidence-file"] = path; values["evidence-sha256"] = createHash("sha256").update(data).digest("hex");
    }
    const args = Object.entries(values).flatMap(([key, value]) => value === true ? ["--" + key] : ["--" + key, String(value)]);
    const connection = new URL(process.env.AGENT_APP_TEST_DATABASE_URL!); connection.pathname = "/" + databaseName;
    result = await new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
      execFile(process.execPath, [fileURLToPath(new URL("../../ops/designer-workspace/output-review-operation.mjs", import.meta.url)), ...args],
        { env: { ...process.env, DATABASE_URL: connection.toString() }, timeout: 15000 },
        (error, stdout, stderr) => resolve({ code: error ? Number(error.code) || 1 : 0, stdout, stderr }));
    });
  } catch (error) { failure = error; }
  try { await cleanup(); } catch (error) {
    if (failure !== undefined) throw new AggregateError([failure, error], "Synthetic operator and cleanup failed", { cause: error });
    throw error;
  }
  if (failure !== undefined) throw failure;
  if (!result) throw Error("SYNTHETIC_OPERATOR_RESULT_REQUIRED");
  return result;
}
