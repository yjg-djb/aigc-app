import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../core/database.ts";
import { initializePostgresSchemaGate, readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
import { AGENT_APP_SCHEMA, DESIGNER_APP_SCHEMA, agentAppRuntimeMigrations, designerAppRuntimeMigrations } from "./agent-app-migrations.ts";

const baseline = agentAppRuntimeMigrations, target = designerAppRuntimeMigrations;
const tables = Object.freeze(["ai_designer_generations", "ai_designer_turns", "ai_designer_sessions", "ai_designer_allowances"] as const);
const invalid = (suffix: string) => Object.assign(new Error(`DESIGNER_UPGRADE_${suffix}`), { code: `DESIGNER_UPGRADE_${suffix}`, statusCode: 409 });
const metadata = (rows: typeof target) => rows.map(({ id, checksum }) => ({ id, checksum }));

/** A separate 0116 → 0117 plan. The reviewed 0102 operator and default HTTP schema are unchanged. */
export function designerAppUpgradePlan() {
  if (baseline.length !== 116 || baseline.at(-1)?.id !== "0116_oss_private_storage_candidate"
    || target.length !== 117 || target.at(-1)?.id !== "0117_designer_session_candidate"
    || baseline.some((row, index) => row.id !== target[index]?.id || row.checksum !== target[index]?.checksum)) {
    throw invalid("SOURCE_CHANGED");
  }
  const plan = { format: "ido-designer-app-upgrade-v1", sourceSchema: AGENT_APP_SCHEMA, targetSchema: DESIGNER_APP_SCHEMA,
    source: metadata(baseline), target: metadata(target), additions: metadata(target.slice(baseline.length)),
    rollback: { policy: "empty-designer-tables-only-v1", tables, preservesExistingData: true } };
  return Object.freeze({ ...plan, planSha256: createHash("sha256").update(JSON.stringify(plan)).digest("hex") });
}

async function designerTablesAbsent(database: QueryExecutor): Promise<boolean> {
  const result = await database.query<{ present: boolean }>(
    "select exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1::text[])) as present", [tables]);
  return result.rows.length === 1 && result.rows[0]?.present === false;
}

export async function inspectDesignerAppUpgrade(database: QueryExecutor) {
  const plan = designerAppUpgradePlan();
  const complete = await readPostgresSchemaGate(database, target, plan.targetSchema);
  if (complete.compatible) return { state: "current" as const, planSha256: plan.planSha256, additions: [] as readonly string[] };
  const source = await readPostgresSchemaGate(database, baseline, plan.sourceSchema);
  if (!source.compatible || !await designerTablesAbsent(database)) throw invalid("BASELINE_MISMATCH");
  return { state: "pending" as const, planSha256: plan.planSha256, additions: plan.additions.map(row => row.id) };
}

type PlanOptions = { readonly expectedPlanSha256: string };
type UpgradeOptions = PlanOptions & { readonly mode: "rehearse" | "apply" };
function checked(options: PlanOptions) {
  const plan = designerAppUpgradePlan();
  if (options.expectedPlanSha256 !== plan.planSha256) throw invalid("PLAN_MISMATCH");
  return plan;
}
async function lock(transaction: QueryExecutor) {
  await transaction.query("set local lock_timeout='5s'; set local statement_timeout='60s'; set local search_path=public,pg_catalog");
  await transaction.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
  await transaction.query("lock table public.app_schema_migrations in access exclusive mode");
}
function bound(database: Database, transaction: QueryExecutor): Database {
  return { query: (sql, parameters) => transaction.query(sql, parameters), run: operation => operation(transaction),
    health: () => database.health(), close: async () => { throw invalid("POOL_OWNERSHIP"); } };
}

/** Caller owns a verified backup, closed admission and stopped writers. No credentials or cloud calls here. */
export async function runDesignerAppUpgrade(database: Database, options: UpgradeOptions) {
  const plan = checked(options);
  if (!["rehearse", "apply"].includes(options.mode)) throw invalid("MODE_INVALID");
  const rehearsalRollback = new Error("DESIGNER_UPGRADE_REHEARSAL");
  let applied: readonly string[] = [];
  try {
    return await database.run(async transaction => {
      await lock(transaction);
      const state = await inspectDesignerAppUpgrade(transaction);
      if (state.state === "current") return { mode: options.mode, state: "already_current" as const, applied, planSha256: plan.planSha256 };
      const result = await initializePostgresSchemaGate(bound(database, transaction), target, DESIGNER_APP_SCHEMA);
      applied = result.applied;
      if (JSON.stringify(applied) !== JSON.stringify(plan.additions.map(row => row.id))) throw invalid("APPLIED_SET_INVALID");
      if (options.mode === "rehearse") throw rehearsalRollback;
      return { mode: options.mode, state: "applied" as const, applied, planSha256: plan.planSha256 };
    });
  } catch (error) {
    if (error !== rehearsalRollback) throw invalid("TRANSACTION_FAILED");
    if ((await inspectDesignerAppUpgrade(database)).state !== "pending") throw invalid("ROLLBACK_UNVERIFIED");
    return { mode: options.mode, state: "rehearsed_and_rolled_back" as const, applied, planSha256: plan.planSha256 };
  }
}

/**
 * Only a pre-admission rollback is permitted. Once any conversation, allowance or
 * generation evidence exists, downgrade is refused, including zero-use allowance
 * rows. Never restore an older whole database or erase billable-call evidence.
 */
export async function rollbackDesignerAppUpgrade(database: Database, options: PlanOptions) {
  const plan = checked(options);
  try {
    return await database.run(async transaction => {
      await lock(transaction);
      const state = await inspectDesignerAppUpgrade(transaction);
      if (state.state === "pending") return { state: "already_baseline" as const, planSha256: plan.planSha256, existingDataChanged: false };
      // Locks block concurrent inserts until the transaction either removes the
      // empty tables or refuses rollback. No CASCADE can remove unrelated objects.
      await transaction.query(`lock table ${tables.map(name => `public.${name}`).join(",")} in access exclusive mode`);
      for (const name of tables) {
        const result = await transaction.query<{ present: boolean }>(`select exists(select 1 from public.${name}) as present`);
        if (result.rows.length !== 1 || result.rows[0]?.present !== false) throw invalid("AUDIT_PRESENT");
      }
      await transaction.query(`drop table ${tables.map(name => `public.${name}`).join(",")}`);
      const removed = await transaction.query<{ id: string }>("delete from public.app_schema_migrations where id=$1 and checksum=$2 returning id", [plan.targetSchema, plan.additions[0]!.checksum]);
      if (removed.rows.length !== 1 || removed.rows[0]?.id !== plan.targetSchema
        || (await inspectDesignerAppUpgrade(transaction)).state !== "pending") throw invalid("ROLLBACK_UNVERIFIED");
      return { state: "rolled_back" as const, planSha256: plan.planSha256, existingDataChanged: false };
    });
  } catch (error) {
    if (error instanceof Error && error.message === "DESIGNER_UPGRADE_AUDIT_PRESENT") throw invalid("AUDIT_PRESENT");
    throw invalid("ROLLBACK_TRANSACTION_FAILED");
  }
}
