import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_CONTRACT_VERSION } from "../server/api/contracts.ts";
import type { QueryExecutor } from "../server/core/database.ts";
import type { PostgresMigration } from "../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../server/storage/postgres/schema-migrations.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PLAN_PATH = "config/mobile-integration-rehearsal-plan.json";
const SCENARIOS = ["baseline-ledger-and-backup", "fresh-schema", "legacy-data-upgrade", "negative-atomicity",
  "replay-and-concurrency", "backup-restore", "cross-version-contracts", "all-postgres-suites-isolated"] as const;
const CONSTRAINTS = ["databaseExecutionAllowed", "remoteAccessAllowed", "deploymentAllowed", "nativeChangesAllowed",
  "easAllowed", "realAiTrafficAllowed", "paymentRefundActivationAllowed"] as const;
const RECORD = /^\d{4}_[a-z0-9_]+$/u;
const SHA256 = /^[a-f0-9]{64}$/u;

type Group = { readonly id: string; readonly from: number; readonly through: number; readonly review: string };
type MigrationInventory = { readonly id: string; readonly checksum: string; readonly group: string;
  readonly signals: readonly string[]; readonly failureCodes: readonly string[] };
type SourceInputs = { readonly baselineEvidence: string; readonly mobileRuntime: string; readonly releaseVerifier: string;
  readonly postgresRunner: string; readonly postgresPolicy: string; readonly postgresSuites: readonly string[] };

function record(value: unknown): Readonly<Record<string, unknown>> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : {};
}
function nonempty(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
function numberOf(id: string): number { return Number(id.slice(0, 4)); }

export function migrationManifestDigest(migrations: readonly Pick<PostgresMigration, "id" | "checksum">[]): string {
  return createHash("sha256").update(migrations.map(item => `${item.id}:${item.checksum}`).join("\n")).digest("hex");
}

export function validateIntegrationPlan(value: unknown, migrations: readonly PostgresMigration[], apiVersion: string) {
  const plan = record(value), baseline = record(plan.recordedBaseline), target = record(plan.target), constraints = record(plan.constraints);
  const errors: string[] = [];
  if (plan.schemaVersion !== 1 || plan.status !== "preparation_only") errors.push("PLAN_NOT_PREPARATION_ONLY");
  if (typeof plan.sourceCheckpoint !== "string" || !/^[a-f0-9]{40}$/u.test(plan.sourceCheckpoint)) errors.push("SOURCE_CHECKPOINT_INVALID");
  if (typeof baseline.releaseSha !== "string" || !/^[a-f0-9]{40}$/u.test(baseline.releaseSha)
    || baseline.evidencePath !== "docs/design/IDO消费者移动端-staging业务验收记录-2026-08-27.md") errors.push("RECORDED_BASELINE_INVALID");
  for (const key of CONSTRAINTS) if (constraints[key] !== false) errors.push(`AUTHORITY_NOT_CLOSED:${key}`);
  if (!migrations.length || migrations.some((item, index) => !RECORD.test(item.id) || !SHA256.test(item.checksum) || numberOf(item.id) !== index + 1)) {
    errors.push("MIGRATION_SEQUENCE_INVALID");
  }
  if (target.migrationCount !== migrations.length || target.schemaId !== migrations.at(-1)?.id
    || target.apiContractVersion !== apiVersion || target.manifestSha256 !== migrationManifestDigest(migrations)) errors.push("TARGET_SOURCE_DRIFT");
  const baselineIndex = migrations.findIndex(item => item.id === baseline.schemaId);
  if (baselineIndex < 0 || baselineIndex === migrations.length - 1) errors.push("BASELINE_SCHEMA_INVALID");
  const groups: Group[] = [];
  if (!Array.isArray(plan.migrationGroups) || plan.migrationGroups.length === 0) errors.push("MIGRATION_GROUPS_MISSING");
  else for (const entry of plan.migrationGroups) {
    const group = record(entry);
    if (!nonempty(group.id) || !nonempty(group.review) || typeof group.from !== "number" || !Number.isInteger(group.from)
      || typeof group.through !== "number" || !Number.isInteger(group.through) || group.from > group.through) errors.push("MIGRATION_GROUP_INVALID");
    else groups.push({ id: group.id, from: group.from, through: group.through, review: group.review });
  }
  let next = baselineIndex + 2;
  const groupIds = new Set<string>();
  for (const group of groups) {
    if (group.from !== next || group.through > migrations.length || groupIds.has(group.id)) errors.push("MIGRATION_GROUP_COVERAGE_INVALID");
    groupIds.add(group.id); next = group.through + 1;
  }
  if (next !== migrations.length + 1) errors.push("MIGRATION_GROUP_COVERAGE_INVALID");
  const scenarios = Array.isArray(plan.requiredRehearsals) ? plan.requiredRehearsals.map(record) : [];
  if (scenarios.length !== SCENARIOS.length || new Set(scenarios.map(item => item.id)).size !== SCENARIOS.length
    || SCENARIOS.some(id => !scenarios.some(item => item.id === id && item.status === "pending" && nonempty(item.requirement)))) {
    errors.push("REHEARSAL_EVIDENCE_NOT_PENDING_OR_INCOMPLETE");
  }
  return { planValid: errors.length === 0, errors: [...new Set(errors)], baselineIndex, groups };
}

export function inspectCompatibility(sources: SourceInputs, targetSchema: string, apiVersion: string) {
  const mobileApiVersion = /apiContractVersion\s*:\s*["']([^"']+)["']/u.exec(sources.mobileRuntime)?.[1] ?? null;
  const mobileSchemaVersion = /databaseSchemaVersion\s*:\s*["']([^"']+)["']/u.exec(sources.mobileRuntime)?.[1] ?? null;
  const releaseVerifierSchema = /databaseSchemaVersion\s*===\s*["']([^"']+)["']/u.exec(sources.releaseVerifier)?.[1] ?? null;
  // These are static implementation markers, not a substitute for verifier/runner behavioral tests.
  const releaseVerifierMode = /export const RELEASE_EVIDENCE_SCHEMA_VERSION = 2;/u.test(sources.releaseVerifier)
    && /export function validateReleaseEvidence\(value, expectedCandidate\)/u.test(sources.releaseVerifier)
    ? "independent-candidate-v2" : null;
  const isolatedRunner = sources.postgresPolicy.includes('protocol: "owned-local-container-per-suite-database-v1"')
    && sources.postgresRunner.includes('"verify-postgres-isolated.ts"')
    && sources.postgresRunner.includes("runPostgresVerification(")
    && sources.postgresRunner.includes("assertOwnedContainer(await inspect(owned.id), owned)")
    && sources.postgresRunner.includes("validatePostgresInventory(input.discoveredSuites)");
  // Only the isolated runner's own suites count as runner coverage; standaloneSuites are reviewed but run elsewhere.
  const runnerList = /\n  suites: \[([^\]]*)\]/u.exec(sources.postgresPolicy.replaceAll("\r\n", "\n"))?.[1] ?? "";
  const listed = new Set([...runnerList.matchAll(/tests\/integration\/([a-z0-9-]+\.test\.ts)/gu)].map(match => match[1]));
  const omittedSuites = sources.postgresSuites.filter(path => !listed.has(path)).sort();
  const blockers = [];
  if (mobileApiVersion !== apiVersion) blockers.push("MOBILE_SERVER_API_CONTRACT_MISMATCH");
  if (mobileSchemaVersion !== targetSchema) blockers.push("MOBILE_SERVER_SCHEMA_CONTRACT_MISMATCH");
  if (!releaseVerifierMode || releaseVerifierSchema !== null) blockers.push("RELEASE_VERIFIER_CANDIDATE_BINDING_MISSING");
  if (omittedSuites.length > 0) blockers.push("POSTGRES_RUNNER_SUITE_COVERAGE_INCOMPLETE");
  if (!isolatedRunner) blockers.push("POSTGRES_RUNNER_ISOLATION_PROTOCOL_MISSING");
  if (/docker\s+compose[^\r\n]*down/iu.test(sources.postgresRunner)) blockers.push("POSTGRES_RUNNER_SHARED_COMPOSE_LIFECYCLE");
  return { mobileApiVersion, mobileSchemaVersion, serverApiVersion: apiVersion, releaseVerifierSchema, releaseVerifierMode,
    runnerIsolationMarkersPresent: isolatedRunner, staticMarkersOnly: true, targetSchema,
    discoveredPostgresSuites: sources.postgresSuites.length, listedPostgresSuites: sources.postgresSuites.filter(path => listed.has(path)).length,
    omittedSuites, blockers };
}

/** Static source signals include function bodies; they are not a PostgreSQL execution plan. */
export function migrationSqlSignals(sql: string) {
  const patterns: readonly [string, RegExp][] = [
    ["historical-data-rejection", /raise\s+exception/iu],
    ["existing-data-write", /\b(?:update\s+[a-z_]|delete\s+from|insert\s+into)/iu],
    ["drop-or-rename", /\b(?:drop\s+(?:column|table|constraint|trigger|function)|rename\s+(?:column|to))/iu],
    ["constraint-or-trigger", /\b(?:add\s+constraint|create\s+(?:constraint\s+)?trigger)/iu],
    ["index-build", /\bcreate\s+(?:unique\s+)?index/iu],
  ];
  return { signals: patterns.filter(([, pattern]) => pattern.test(sql)).map(([name]) => name),
    failureCodes: [...new Set([...sql.matchAll(/raise\s+exception\s+'([A-Z][A-Z0-9_]{3,100})'/gu)].map(match => match[1]))].sort() };
}

export async function buildIntegrationInventory(value: unknown, sources: SourceInputs,
  migrations: readonly PostgresMigration[] = postgresSchemaMigrations, apiVersion = API_CONTRACT_VERSION) {
  const validation = validateIntegrationPlan(value, migrations, apiVersion);
  if (!validation.planValid) throw new Error(`INTEGRATION_PLAN_INVALID: ${validation.errors.join(", ")}`);
  const baseline = record(record(value).recordedBaseline);
  if (!sources.baselineEvidence.includes(`\`${String(baseline.releaseSha)}\``)
    || !sources.baselineEvidence.includes(`\`${String(baseline.schemaId)}\``)) throw new Error("RECORDED_BASELINE_EVIDENCE_MISMATCH");
  const inventory: MigrationInventory[] = [];
  for (const migration of migrations.slice(validation.baselineIndex + 1)) {
    const statements: string[] = [];
    // This recorder has no Database/pg connection. It collects SQL text; it does not execute it.
    const recorder: QueryExecutor = { async query(statement) {
      if (statements.length >= 20 || !nonempty(statement)) throw new Error(`MIGRATION_CAPTURE_INVALID:${migration.id}`);
      statements.push(statement); return { rows: [], rowCount: 0 };
    } };
    await migration.up(recorder);
    if (statements.length === 0) throw new Error(`MIGRATION_CAPTURE_EMPTY:${migration.id}`);
    if (createHash("sha256").update(statements.join("\n")).digest("hex") !== migration.checksum) throw new Error(`MIGRATION_CAPTURE_CHECKSUM_MISMATCH:${migration.id}`);
    const group = validation.groups.find(item => numberOf(migration.id) >= item.from && numberOf(migration.id) <= item.through)!;
    inventory.push({ id: migration.id, checksum: migration.checksum, group: group.id, ...migrationSqlSignals(statements.join("\n")) });
  }
  const targetSchema = migrations.at(-1)!.id;
  const compatibility = inspectCompatibility(sources, targetSchema, apiVersion);
  return { reportKind: "static-preparation-inventory" as const, planValid: true,
    sqlExecuted: false, liveChecksPerformed: false, deploymentReady: false,
    disclaimer: "静态SQL采集/规划覆盖检查，不是数据库预演、远端状态或发布批准。信号可来自函数体，不证明其执行时机。",
    recordedBaselineSchema: migrations[validation.baselineIndex]!.id, targetSchema,
    manifestSha256: migrationManifestDigest(migrations), pendingMigrationCount: inventory.length,
    groups: validation.groups, compatibility, pendingRehearsals: [...SCENARIOS],
    blockers: [...compatibility.blockers, "DATABASE_REHEARSALS_NOT_EXECUTED", "MAIN_APP_BINARY_AND_DEVICE_ACCEPTANCE_PENDING"], inventory };
}

export async function readIntegrationSources(root = REPO_ROOT): Promise<SourceInputs> {
  const [baselineEvidence, mobileRuntime, releaseVerifier, runnerEntry, runnerCli, runnerCore, postgresPolicy, files] = await Promise.all([
    readFile(resolve(root, "docs/design/IDO消费者移动端-staging业务验收记录-2026-08-27.md"), "utf8"),
    readFile(resolve(root, "apps/mobile/src/shared/api/runtimeCompatibility.ts"), "utf8"),
    readFile(resolve(root, "scripts/verify-release-evidence.mjs"), "utf8"),
    readFile(resolve(root, "scripts/verify-postgres.ps1"), "utf8"),
    readFile(resolve(root, "scripts/verify-postgres-isolated.ts"), "utf8"),
    readFile(resolve(root, "scripts/postgres-verification-runner.ts"), "utf8"),
    readFile(resolve(root, "scripts/postgres-verification-policy.ts"), "utf8"), readdir(resolve(root, "tests/integration")),
  ]);
  return { baselineEvidence, mobileRuntime, releaseVerifier, postgresPolicy, postgresRunner: [runnerEntry, runnerCli, runnerCore].join("\n"),
    postgresSuites: files.filter(file => file.endsWith("-postgres.test.ts") || file === "postgres-runtime.test.ts").sort() };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--json")) throw new Error("仅支持 node scripts/inspect-mobile-integration-plan.ts [--json]；不接受数据库地址、apply 或部署参数。");
  const [value, sources] = await Promise.all([readFile(resolve(REPO_ROOT, PLAN_PATH), "utf8").then((text): unknown => JSON.parse(text)), readIntegrationSources()]);
  const report = await buildIntegrationInventory(value, sources);
  if (args[0] === "--json") process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else process.stdout.write([
    "静态计划检查通过；未执行 SQL、未连接远端、不可部署。",
    `${report.recordedBaselineSchema} -> ${report.targetSchema}: ${report.pendingMigrationCount} 项待演练，${report.groups.length} 个审查分组。`,
    `Mobile API: ${report.compatibility.mobileApiVersion}; Server API: ${report.compatibility.serverApiVersion}`,
    `Mobile schema: ${report.compatibility.mobileSchemaVersion}; Target schema: ${report.targetSchema}`,
    `发布证据工具模式: ${report.compatibility.releaseVerifierMode}; 只检查源码标记，不签署候选证据。`,
    `PG清单覆盖: ${report.compatibility.listedPostgresSuites}/${report.compatibility.discoveredPostgresSuites}; 遗漏: ${report.compatibility.omittedSuites.join(", ")}`,
    `未关闭阻断: ${report.blockers.join(", ")}`, "退出码0仅表示清单结构/源码指纹一致，不表示演练或发布通过。", "",
  ].join("\n"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(cause => { console.error(cause instanceof Error ? cause.message : "集成准备清单读取失败"); process.exitCode = 1; });
}
