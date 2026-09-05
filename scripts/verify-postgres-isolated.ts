import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_CONTRACT_VERSION } from "../server/api/contracts.ts";
import { postgresSchemaMigrations } from "../server/storage/postgres/schema-migrations.ts";
import { POSTGRES_VERIFICATION_POLICY as POLICY, isolatedProcessEnvironment, validatePostgresInventory } from "./postgres-verification-policy.ts";
import { runPostgresVerification } from "./postgres-verification-runner.ts";
import type { Command, CommandResult, PostgresRunReport, Provenance } from "./postgres-verification-runner.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function executeVerificationCommand(command: Command): Promise<CommandResult> {
  return new Promise(resolveResult => {
    execFile(command.executable, [...command.args], { cwd: ROOT, env: command.env, timeout: command.timeoutMs,
      maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: "utf8" }, (error, stdout) => {
      // stderr/error may contain connection strings. Retain only exit outcome and in-memory reporter data.
      resolveResult({ code: error ? typeof error.code === "number" ? error.code : 1 : 0, stdout });
    });
  });
}

export async function provenance(): Promise<Provenance> {
  const git = async (args: readonly string[]) => {
    const result = await executeVerificationCommand({ executable: "git", args, env: isolatedProcessEnvironment(process.env), timeoutMs: 30_000 });
    if (result.code !== 0) throw new Error("SOURCE_PROVENANCE_UNAVAILABLE");
    return result.stdout;
  };
  const sourceCheckpoint = (await git(["rev-parse", "HEAD"])).trim();
  const workingTreeDirty = (await git(["status", "--porcelain"])).trim().length !== 0;
  const files = (await git(["ls-files", "--cached", "--others", "--exclude-standard", "-z"]))
    .split("\0").filter(file => /\.(?:ts|tsx|mjs|cjs|js|json|yaml|yml|ps1)$/u.test(file)).sort();
  const digest = createHash("sha256");
  for (const file of [...new Set(files)]) {
    digest.update(file).update("\0").update(createHash("sha256").update(await readFile(resolve(ROOT, file))).digest("hex")).update("\n");
  }
  return { sourceCheckpoint, workingTreeDirty, sourceSha256: digest.digest("hex"), apiContractVersion: API_CONTRACT_VERSION,
    databaseSchemaVersion: postgresSchemaMigrations.at(-1)!.id,
    migrationManifestSha256: createHash("sha256").update(postgresSchemaMigrations.map(item => `${item.id}:${item.checksum}`).join("\n")).digest("hex") };
}

export function parsePostgresArguments(args: readonly string[]): "list" | "run" {
  if (args.length !== 1 || !["--list", "--run"].includes(args[0] ?? "")) throw new Error("POSTGRES_ARGUMENTS_INVALID");
  return args[0] === "--list" ? "list" : "run";
}

async function main() {
  const mode = parsePostgresArguments(process.argv.slice(2));
  const discoveredSuites = (await readdir(resolve(ROOT, "tests/integration")))
    .filter(file => file.endsWith("-postgres.test.ts") || file === "postgres-runtime.test.ts").map(file => `tests/integration/${file}`).sort();
  if (!validatePostgresInventory(discoveredSuites)) throw new Error("SUITE_INVENTORY_MISMATCH");
  if (mode === "list") {
    process.stdout.write(`${JSON.stringify({ ...POLICY, discoveredSuites, sqlExecuted: false, deploymentReady: false }, null, 2)}\n`);
    return;
  }
  const vitestCli = resolve(ROOT, "node_modules/vitest/vitest.mjs");
  await access(vitestCli); // Existing runtime only. No pnpm shim, dependency install or image pull.
  const source = await provenance(), executionId = randomUUID();
  const directory = resolve(ROOT, ".tmp/postgres-verification", executionId);
  await mkdir(directory, { recursive: true });
  const reportPath = resolve(directory, "report.json");
  let cancelled = false;
  const cancel = () => { cancelled = true; };
  process.on("SIGINT", cancel); process.on("SIGTERM", cancel);
  const persist = async (report: PostgresRunReport) => {
    const temporary = resolve(directory, "report.pending.json");
    await writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, reportPath);
  };
  try {
    const report = await runPostgresVerification({ root: ROOT, nodeExecutable: process.execPath, vitestCli, executionId,
      password: randomBytes(32).toString("hex"), discoveredSuites, provenance: source, environment: process.env }, {
      command: executeVerificationCommand, persist, cancelled: () => cancelled,
      verifySource: async () => {
        const current = await provenance();
        return current.sourceCheckpoint === source.sourceCheckpoint && current.sourceSha256 === source.sourceSha256;
      },
      progress: message => { process.stdout.write(`${message}\n`); },
    });
    process.stdout.write(`${JSON.stringify({ status: report.status, suites: report.suites.length,
      testsPassed: report.suites.reduce((sum, suite) => sum + suite.testsPassed, 0),
      testsSkipped: report.suites.reduce((sum, suite) => sum + suite.testsSkipped, 0),
      errors: report.errors, cleanup: report.cleanup, reportPath, deploymentReady: false }, null, 2)}\n`);
    if (report.status !== "passed") process.exitCode = 1;
  } finally { process.off("SIGINT", cancel); process.off("SIGTERM", cancel); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(cause => {
    const safe = new Set(["POSTGRES_ARGUMENTS_INVALID", "SUITE_INVENTORY_MISMATCH", "SOURCE_PROVENANCE_UNAVAILABLE"]);
    console.error(cause instanceof Error && safe.has(cause.message) ? cause.message : "POSTGRES_VERIFICATION_PREFLIGHT_FAILED");
    process.exitCode = 1;
  });
}
