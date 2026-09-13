import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../core/database.ts";
import { initializePostgresSchemaGate, readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
import { privateOperationsRuntimeMigrations } from "./private-operations-runtime.ts";
import { AGENT_APP_SCHEMA, agentAppRuntimeMigrations } from "./agent-app-migrations.ts";

const baseline = privateOperationsRuntimeMigrations;
const target = agentAppRuntimeMigrations;
const sourceSchema = "0102_ai_private_storage_identity_candidate";
const metadata = (rows: typeof target) => rows.map(({ id, checksum }) => ({ id, checksum }));
const invalid = (code: string) => Object.assign(new Error(code), { code, statusCode: 409 });

/** Exact reviewed source and target ledgers. No resource opens, data seeding or implicit migrations. */
export function agentAppUpgradePlan() {
  if (baseline.length !== 102 || baseline.at(-1)?.id !== sourceSchema || target.length !== 116
    || baseline.some((row, index) => row.id !== target[index]?.id || row.checksum !== target[index]?.checksum)) {
    throw invalid("AGENT_UPGRADE_SOURCE_CHANGED");
  }
  const plan = { format: "ido-agent-app-upgrade-v1", sourceSchema, targetSchema: AGENT_APP_SCHEMA,
    source: metadata(baseline), target: metadata(target), additions: metadata(target.slice(baseline.length)) };
  return Object.freeze({ ...plan, planSha256: createHash("sha256").update(JSON.stringify(plan)).digest("hex") });
}

export async function inspectAgentAppUpgrade(database: QueryExecutor) {
  const plan = agentAppUpgradePlan();
  const complete = await readPostgresSchemaGate(database, target, plan.targetSchema);
  if (complete.compatible) return { state: "current" as const, planSha256: plan.planSha256, additions: [] as readonly string[] };
  const source = await readPostgresSchemaGate(database, baseline, sourceSchema);
  if (!source.compatible) throw invalid("AGENT_UPGRADE_BASELINE_MISMATCH");
  return { state: "pending" as const, planSha256: plan.planSha256, additions: plan.additions.map(row => row.id) };
}

type UpgradeOptions = { readonly mode: "rehearse" | "apply"; readonly expectedPlanSha256: string };
/** Caller owns backup, maintenance window, credentials and pool. All DDL is one locked transaction. */
export async function runAgentAppUpgrade(database: Database, options: UpgradeOptions) {
  const plan = agentAppUpgradePlan();
  if (options.expectedPlanSha256 !== plan.planSha256 || !["rehearse", "apply"].includes(options.mode)) throw invalid("AGENT_UPGRADE_PLAN_MISMATCH");
  const rollback = new Error("AGENT_UPGRADE_REHEARSAL_ROLLBACK");
  let applied: readonly string[] = [];
  try {
    return await database.run(async tx => {
      await tx.query("set local lock_timeout = '5s'");
      await tx.query("set local statement_timeout = '60s'");
      await tx.query("set local search_path = public, pg_catalog");
      // Same lock as every repository migration entry, including the legacy candidate.
      await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
      const before = await inspectAgentAppUpgrade(tx);
      if (before.state === "current") return { mode: options.mode, state: "already_current" as const, applied, planSha256: plan.planSha256 };
      const bound: Database = { query: (sql, parameters) => tx.query(sql, parameters), run: operation => operation(tx),
        health: () => database.health(), close: async () => { throw invalid("AGENT_UPGRADE_POOL_OWNERSHIP"); } };
      const result = await initializePostgresSchemaGate(bound, target, AGENT_APP_SCHEMA);
      applied = result.applied;
      if (JSON.stringify(applied) !== JSON.stringify(plan.additions.map(row => row.id))) throw invalid("AGENT_UPGRADE_APPLIED_SET_INVALID");
      if (options.mode === "rehearse") throw rollback;
      return { mode: options.mode, state: "applied" as const, applied, planSha256: plan.planSha256 };
    });
  } catch (error) {
    if (error !== rollback) throw invalid("AGENT_UPGRADE_TRANSACTION_FAILED");
    // Do not report successful rollback just because a driver rejected a transaction callback.
    const restored = await readPostgresSchemaGate(database, baseline, sourceSchema);
    if (!restored.compatible) throw invalid("AGENT_UPGRADE_ROLLBACK_UNVERIFIED");
    return { mode: options.mode, state: "rehearsed_and_rolled_back" as const, applied, planSha256: plan.planSha256 };
  }
}
