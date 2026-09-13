import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../core/database.ts";
import { initializePostgresSchemaGate, readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
import { DESIGNER_APP_SCHEMA, TRY_ON_APP_SCHEMA, designerAppRuntimeMigrations, tryOnAppRuntimeMigrations } from "./agent-app-migrations.ts";
import { tryOnUpgradeDdl as ddl } from "./try-on-app-upgrade-ddl.ts";

const baseline = designerAppRuntimeMigrations, target = tryOnAppRuntimeMigrations;
const tables = Object.freeze(["ai_try_on_source_grants", "ai_try_on_items", "ai_personal_try_on_media_grants", "ai_personal_try_on_media"]);
const changedTables = ["ai_agent_safety_reviews", "ai_display_agent_submissions", "ai_agent_app_tasks"];
const functions = ["try_on_slot_for", "try_on_item_authorized", "guard_try_on_item", "check_try_on_admission", "guard_try_on_submission",
  "try_on_source_grant_authorized", "guard_try_on_source_grant", "guard_personal_try_on_media", "guard_personal_try_on_media_grant"];
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const invalid = (suffix: string) => Object.assign(new Error(`TRY_ON_UPGRADE_${suffix}`), { code: `TRY_ON_UPGRADE_${suffix}`, statusCode: 409 });
const metadata = (rows: typeof target) => rows.map(({ id, checksum }) => ({ id, checksum }));
const priorExpression = "s.intent_json::jsonb->'selection'->'outputs'";
const currentExpression = `(case when s.intent_json::jsonb->>'mode'='try_on' then '["model_display"]'::jsonb else ${priorExpression} end)`;

export function tryOnAppUpgradePlan() {
  if (baseline.length !== 117 || baseline.at(-1)?.id !== "0117_designer_session_candidate"
    || target.length !== 119 || target.at(-1)?.id !== "0119_display_try_on_candidate"
    || baseline.some((row, i) => row.id !== target[i]?.id || row.checksum !== target[i]?.checksum)) throw invalid("SOURCE_CHANGED");
  const plan = { format: "ido-try-on-app-upgrade-v1", sourceSchema: DESIGNER_APP_SCHEMA, targetSchema: TRY_ON_APP_SCHEMA,
    source: metadata(baseline), target: metadata(target), additions: metadata(target.slice(baseline.length)), ddlAuthority: ddl,
    rollback: { policy: "empty-try-on-data-and-audit-only-v1", tables, preservesExistingData: true,
      rejectsPersonalPhotoReviews: true, rejectsTryOnJobsRoutesAndSubmissions: true, restoresExistingDdlExactly: true } };
  return Object.freeze({ ...plan, planSha256: hash(JSON.stringify(plan)) });
}

/** Guard the old objects that migrations change, not only the migration ledger. */
export async function tryOnUpgradeDdlFingerprint(database: QueryExecutor) {
  const version = (await database.query<{ version: string }>("select current_setting('server_version_num') as version")).rows[0];
  if (version?.version !== ddl.postgresVersion) throw invalid("POSTGRES_VERSION_REQUIRED");
  const constraints = (await database.query(`select c.relname,k.conname,pg_get_constraintdef(k.oid) as definition from pg_constraint k
    join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any($1::text[]) order by c.relname,k.conname`, [changedTables])).rows;
  const columns = (await database.query(`select c.relname,a.attname,a.attnotnull from pg_attribute a join pg_class c on c.oid=a.attrelid
    join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1::text[])
    and a.attnum>0 and not a.attisdropped order by c.relname,a.attnum`, [changedTables])).rows;
  const triggers = (await database.query(`select c.relname,t.tgname,pg_get_triggerdef(t.oid) as definition from pg_trigger t
    join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any($1::text[]) and not t.tgisinternal order by c.relname,t.tgname`, [changedTables])).rows;
  const definitions = (await database.query<{ proname: string; definition: string }>(`select p.proname,pg_get_functiondef(p.oid) as definition
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in('guard_display_publication','guard_display_agent_submission') order by p.proname`)).rows;
  return hash(JSON.stringify({ constraints, columns, triggers, functions: definitions.map(row => ({ ...row, definition: hash(row.definition) })) }));
}

async function newObjectsAbsent(database: QueryExecutor) {
  const result = (await database.query<{ present: boolean }>(`select exists(
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1::text[])
    union all select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any($2::text[])) as present`, [tables, functions])).rows[0];
  return result?.present === false;
}
async function newObjectsPresent(database: QueryExecutor) {
  const result = (await database.query<{ tables: number; functions: number }>(`select
    (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind='r' and c.relname=any($1::text[])) as tables,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname=any($2::text[])) as functions`, [tables, functions])).rows[0];
  return result?.tables === tables.length && result.functions === functions.length;
}
export async function inspectTryOnAppUpgrade(database: QueryExecutor) {
  const plan = tryOnAppUpgradePlan();
  if ((await readPostgresSchemaGate(database, target, plan.targetSchema)).compatible) {
    if (!await newObjectsPresent(database) || await tryOnUpgradeDdlFingerprint(database) !== ddl.targetSha256) throw invalid("TARGET_DDL_MISMATCH");
    return { state: "current" as const, planSha256: plan.planSha256, additions: [] as readonly string[] };
  }
  if (!(await readPostgresSchemaGate(database, baseline, plan.sourceSchema)).compatible || !await newObjectsAbsent(database)
    || await tryOnUpgradeDdlFingerprint(database) !== ddl.baselineSha256) throw invalid("BASELINE_MISMATCH");
  return { state: "pending" as const, planSha256: plan.planSha256, additions: plan.additions.map(row => row.id) };
}
type PlanOptions = { readonly expectedPlanSha256: string };
function checked(options: PlanOptions) {
  const plan = tryOnAppUpgradePlan();
  if (options.expectedPlanSha256 !== plan.planSha256) throw invalid("PLAN_MISMATCH");
  return plan;
}
async function lock(tx: QueryExecutor) {
  await tx.query("set local lock_timeout='5s'; set local statement_timeout='60s'; set local search_path=public,pg_catalog");
  await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
  await tx.query(`lock table public.app_schema_migrations,public.ai_generation_jobs,${changedTables.map(name => `public.${name}`).join(",")} in access exclusive mode`);
}
function bound(database: Database, tx: QueryExecutor): Database {
  return { query: (sql, parameters) => tx.query(sql, parameters), run: operation => operation(tx),
    health: () => database.health(), close: async () => { throw invalid("POOL_OWNERSHIP"); } };
}
function sanitized(error: unknown, fallback: string): never {
  if (error instanceof Error && /^TRY_ON_UPGRADE_[A-Z_]{1,80}$/u.test(error.message)) throw error;
  throw invalid(fallback);
}
/** Caller supplies verified backup, closed admission and stopped writers; no cloud operations. */
export async function runTryOnAppUpgrade(database: Database, options: PlanOptions & { readonly mode: "rehearse" | "apply" }) {
  const plan = checked(options);
  if (!["rehearse", "apply"].includes(options.mode)) throw invalid("MODE_INVALID");
  const rehearsal = new Error("TRY_ON_UPGRADE_REHEARSAL"); let applied: readonly string[] = [];
  try {
    return await database.run(async tx => {
      await lock(tx);
      if ((await inspectTryOnAppUpgrade(tx)).state === "current") return { mode: options.mode, state: "already_current" as const, applied, planSha256: plan.planSha256 };
      applied = (await initializePostgresSchemaGate(bound(database, tx), target, TRY_ON_APP_SCHEMA)).applied;
      if (JSON.stringify(applied) !== JSON.stringify(plan.additions.map(row => row.id)) || (await inspectTryOnAppUpgrade(tx)).state !== "current") throw invalid("APPLIED_SET_INVALID");
      if (options.mode === "rehearse") throw rehearsal;
      return { mode: options.mode, state: "applied" as const, applied, planSha256: plan.planSha256 };
    });
  } catch (error) {
    if (error !== rehearsal) sanitized(error, "TRANSACTION_FAILED");
    if ((await inspectTryOnAppUpgrade(database)).state !== "pending") throw invalid("ROLLBACK_UNVERIFIED");
    return { mode: options.mode, state: "rehearsed_and_rolled_back" as const, applied, planSha256: plan.planSha256 };
  }
}

async function requireEmptyAudit(tx: QueryExecutor) {
  await tx.query(`lock table ${tables.map(name => `public.${name}`).join(",")} in access exclusive mode`);
  const result = (await tx.query<{ present: boolean }>(`select exists(
    ${tables.map(name => `select 1 from public.${name}`).join(" union all ")}
    union all select 1 from public.ai_agent_safety_reviews where purpose='personal_photo'
    union all select 1 from public.ai_generation_jobs where input->'display_agent'->>'mode'='try_on'
    union all select 1 from public.ai_display_agent_submissions where confirmation_id is null or intent_json::jsonb->>'mode'='try_on'
    union all select 1 from public.ai_agent_app_tasks a join public.ai_generation_jobs j on j.id=a.generation_id where j.input->'display_agent'->>'mode'='try_on'
    ) as present`)).rows[0];
  if (result?.present !== false) throw invalid("AUDIT_PRESENT");
}
async function restoreDdl(tx: QueryExecutor) {
  const value = (await tx.query<{ definition: string }>("select pg_get_functiondef('public.guard_display_publication()'::regprocedure) as definition")).rows[0]?.definition;
  if (!value || hash(value) !== ddl.targetPublicationSha256 || value.split(currentExpression).length !== 2) throw invalid("PUBLICATION_DDL_MISMATCH");
  const restored = value.replace(currentExpression, priorExpression);
  if (hash(restored) !== ddl.baselinePublicationSha256) throw invalid("PUBLICATION_DDL_MISMATCH");
  await tx.query(restored);
  await tx.query(`drop trigger try_on_admission_complete on public.ai_agent_app_tasks;
    drop trigger display_agent_submission_try_on_guard on public.ai_display_agent_submissions;
    drop trigger display_agent_submission_legacy_guard on public.ai_display_agent_submissions;
    drop trigger display_agent_submission_delete_guard on public.ai_display_agent_submissions;
    create trigger display_agent_submission_guard before insert or update or delete on public.ai_display_agent_submissions
      for each row execute function public.guard_display_agent_submission();
    alter table public.ai_display_agent_submissions drop constraint display_source_kind_binding;
    alter table public.ai_display_agent_submissions add constraint ${ddl.submissionConstraintName} ${ddl.submissionConstraint};
    alter table public.ai_display_agent_submissions alter column confirmation_id set not null;
    alter table public.ai_agent_safety_reviews drop constraint ai_agent_safety_reviews_purpose_check;
    alter table public.ai_agent_safety_reviews add constraint ai_agent_safety_reviews_purpose_check ${ddl.purposeConstraint};
    drop trigger try_on_source_grant_guard on public.ai_try_on_source_grants;
    drop trigger try_on_item_guard on public.ai_try_on_items;
    drop function public.guard_try_on_source_grant(),public.try_on_source_grant_authorized(public.ai_try_on_source_grants);
    drop function public.guard_try_on_submission(),public.check_try_on_admission(),public.guard_try_on_item(),public.try_on_item_authorized(public.ai_try_on_items);
    drop table public.ai_try_on_source_grants,public.ai_try_on_items,public.ai_personal_try_on_media_grants,public.ai_personal_try_on_media;
    drop function public.guard_personal_try_on_media_grant(),public.guard_personal_try_on_media(),public.try_on_slot_for(text,text[]);`);
}
/** Only empty pre-admission state can be downgraded. Any new audit/data demands forward repair. */
export async function rollbackTryOnAppUpgrade(database: Database, options: PlanOptions) {
  const plan = checked(options);
  try {
    return await database.run(async tx => {
      await lock(tx);
      if ((await inspectTryOnAppUpgrade(tx)).state === "pending") return { state: "already_baseline" as const, planSha256: plan.planSha256, existingDataChanged: false };
      await requireEmptyAudit(tx); await restoreDdl(tx);
      for (const migration of [...plan.additions].reverse()) {
        const removed = await tx.query<{ id: string }>("delete from public.app_schema_migrations where id=$1 and checksum=$2 returning id", [migration.id, migration.checksum]);
        if (removed.rows.length !== 1 || removed.rows[0]?.id !== migration.id) throw invalid("ROLLBACK_UNVERIFIED");
      }
      if ((await inspectTryOnAppUpgrade(tx)).state !== "pending") throw invalid("ROLLBACK_UNVERIFIED");
      return { state: "rolled_back" as const, planSha256: plan.planSha256, existingDataChanged: false };
    });
  } catch (error) { sanitized(error, "ROLLBACK_TRANSACTION_FAILED"); }
}
