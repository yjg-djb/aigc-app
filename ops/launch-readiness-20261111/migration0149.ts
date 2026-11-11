import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { displayAccountErasureMigrations } from "../../server/candidates/display-account-erasure-migrations.ts";
import { aiExperienceReleaseMigrations } from "../../server/candidates/ai-experience-release-migrations.ts";
import { aiExperienceAdmissionMigration, aiExperienceAdmissionFunctionSha256 } from "../../server/storage/postgres/ai-experience-admission-migration.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";
import { experiencePolicyChecksum, installExperiencePolicySchema, verifyExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { experienceRuntimeChecksum, experienceRuntimeInstalled, installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { verifyExperienceAdmission } from "../../server/storage/postgres/ai-experience-admission-schema.ts";
import { verifyOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { digest, TARGET_DATABASE } from "./daily30.ts";

const OLD_SCHEMA = "0148_display_payload_erasure_candidate", NEW_SCHEMA = "0149_ai_experience_admission";
const OLD_ADMISSION = "59ceed7c8a4db539b1ca0bc6196d6b6ea96df5070518384dd5028dd1ef19a7cb";
const ledgerDigest = (migrations: typeof displayAccountErasureMigrations) => digest(migrations.map(({ id, checksum }) => ({ id, checksum })));
const OLD_LEDGER = ledgerDigest(displayAccountErasureMigrations), NEW_LEDGER = ledgerDigest(aiExperienceReleaseMigrations);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const SHA = /^[a-f0-9]{64}$/u, UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u;
const runtimeFunctions = new Map([...readFileSync(new URL("../../server/storage/postgres/ai-experience-runtime.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n")
  .matchAll(/create function ai_experience_runtime\.(\w+)\([\s\S]*? as \$\$([\s\S]*?)\$\$;/gu)].map(m => [m[1]!, m[2]!]));
// PostgreSQL's non-pretty deparser is the normalization boundary. Do not strip whitespace from SQL literals.
const RUNTIME_TRIGGERS = [
  ["ai_credit_reservations", "experience_settlement", "settle", "status", "CREATE TRIGGER experience_settlement AFTER UPDATE OF status ON public.ai_credit_reservations FOR EACH ROW WHEN (((old.status = 'reserved'::text) AND (new.status = ANY (ARRAY['charged'::text, 'released'::text])))) EXECUTE FUNCTION ai_experience_runtime.settle()"],
  ["orders", "experience_purchase", "purchase_completed", "status", "CREATE TRIGGER experience_purchase AFTER UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION ai_experience_runtime.purchase_completed()"],
  ["profiles", "experience_account_erasure", "erase_account", "account_status", "CREATE TRIGGER experience_account_erasure AFTER UPDATE OF account_status ON public.profiles FOR EACH ROW WHEN (((new.account_status = 'deleted'::text) AND (old.account_status IS DISTINCT FROM new.account_status))) EXECUTE FUNCTION ai_experience_runtime.erase_account()"],
] as const;
const PATCHES = [
  ["settle_agent_app_termination", "available_credits=available_credits+NEW.credits", "available_credits=available_credits+case when ai_experience_runtime.sponsored(NEW.generation_id,1) then 0 else NEW.credits end"],
  ["settle_agent_app_failure", "available_credits=available_credits+NEW.credits", "available_credits=available_credits+case when ai_experience_runtime.sponsored(NEW.generation_id,1) then 0 else NEW.credits end"],
  ["guard_agent_app_failure", "NEW.undelivered_policy:=route.undelivered_policy;", "NEW.undelivered_policy:=case when exists(select 1 from ai_experience_runtime.reservations where generation_id=NEW.generation_id) then 'release_undelivered_v1' else route.undelivered_policy end;"],
] as const;
class Migration0149Refusal extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}
export const isMigration0149Refusal = (error: unknown): error is Migration0149Refusal => error instanceof Migration0149Refusal;
function fail(code: string): never { throw new Migration0149Refusal(code); }
export type MigrationInstallation = "require-installed" | "install-missing";
type Identity = { database: string; oid: number; systemIdentifier: string; role: string };
type Baseline = { policyInstalled: boolean; runtimeInstalled: boolean; policyStateSha256: string | null; functions: Record<string, string> };
export interface Migration0149Plan {
  format: "ido-migration0149-plan-v1"; operationId: string; checkedAt: string; installation: MigrationInstallation;
  identity: Identity; fromSchema: typeof OLD_SCHEMA; toSchema: typeof NEW_SCHEMA;
  fromLedgerSha256: string; toLedgerSha256: string; migrationChecksum: string;
  policyChecksum: string; runtimeChecksum: string; baseline: Baseline; planSha256: string;
}
export interface Migration0149Result {
  status: "migration0149-applied" | "migration0149-reconciled"; operationId: string; planSha256: string;
  operationOwnershipProven: false; identity: Identity; schema: typeof NEW_SCHEMA; ledgerSha256: string;
  admissionFunctionSha256: string; installed: { policy: boolean; runtime: boolean };
  policyChanged: false; creditBalancesRewritten: false; usageReset: false; migrationsApplied: readonly string[];
}
function bound(tx: QueryExecutor): Database {
  return { query: (sql, args) => tx.query(sql, args), run: action => action(tx),
    health: async () => fail("MIGRATION0149_NO_CONNECTION_OWNERSHIP"), close: async () => fail("MIGRATION0149_NO_CONNECTION_OWNERSHIP") };
}
async function identity(tx: QueryExecutor): Promise<Identity> {
  const r = (await tx.query<{ database: string; oid: number; system_identifier: string; role: string }>(`select current_database() database,
    (select oid::int from pg_database where datname=current_database()) oid,current_user role,
    (select system_identifier::text from pg_control_system()) system_identifier`)).rows[0];
  if (!r || r.database !== TARGET_DATABASE) fail("MIGRATION0149_DATABASE_MISMATCH");
  return { database: r.database, oid: r.oid, systemIdentifier: r.system_identifier, role: r.role };
}
async function admission(tx: QueryExecutor): Promise<string> {
  const row = (await tx.query<{ digest: string }>("select encode(sha256(convert_to(prosrc,'UTF8')),'hex') digest from pg_proc where oid=to_regprocedure('public.enforce_platform_ai_admission()')")).rows[0];
  if (!row || !SHA.test(row.digest)) fail("MIGRATION0149_ADMISSION_REQUIRED");
  // An installed body without its active trigger is not admission protection.
  if (!(await tx.query(`select exists(select 1 from pg_trigger where tgrelid='public.ai_generation_jobs'::regclass
    and tgname='platform_ai_admission_guard' and tgtype=23 and tgfoid='public.enforce_platform_ai_admission()'::regprocedure
    and tgenabled='O' and not tgisinternal and tgqual is null and tgattr::text=(select attnum::text from pg_attribute where attrelid='public.ai_generation_jobs'::regclass and attname='status')) valid`)).rows[0]?.valid)
    fail("MIGRATION0149_ADMISSION_TRIGGER_REQUIRED");
  return row.digest;
}
async function policyState(tx: QueryExecutor): Promise<string> {
  return String((await tx.query(`select encode(sha256(convert_to(jsonb_build_object(
    'state',(select jsonb_agg(to_jsonb(s) order by singleton) from ai_experience_policy.state s),
    'releases',(select coalesce(jsonb_agg(to_jsonb(r) order by version),'[]'::jsonb) from ai_experience_policy.releases r))::text,'UTF8')),'hex') digest`)).rows[0]?.digest);
}
async function inspect(tx: QueryExecutor): Promise<Baseline> {
  const policyInstalled = Boolean((await tx.query("select to_regnamespace('ai_experience_policy') is not null present")).rows[0]?.present);
  if (policyInstalled) {
    await verifyExperiencePolicySchema(tx);
    if (Number((await tx.query("select count(*)::int n from ai_experience_policy.state where singleton=true")).rows[0]?.n) !== 1)
      fail("MIGRATION0149_POLICY_STATE_INVALID");
    for (const table of ["releases", "requests"]) if (!(await tx.query("select to_regclass($1) is not null present", [`ai_experience_policy.${table}`])).rows[0]?.present)
      fail("MIGRATION0149_POLICY_STRUCTURE_INVALID");
  }
  const runtimeInstalled = await experienceRuntimeInstalled(tx);
  if (runtimeInstalled && !policyInstalled) fail("MIGRATION0149_RUNTIME_WITHOUT_POLICY");
  if (runtimeInstalled) {
    const bodies = (await tx.query<{ name: string; source: string; definer: boolean }>("select p.proname name,p.prosrc source,p.prosecdef definer from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='ai_experience_runtime'")).rows;
    if (runtimeFunctions.size !== 4 || bodies.length !== 4 || new Set(bodies.map(r => r.name)).size !== 4
      || bodies.some(r => runtimeFunctions.get(r.name) !== r.source || r.definer !== (r.name === "erase_account"))) fail("MIGRATION0149_RUNTIME_FUNCTION_CHANGED");
    for (const table of ["cycles", "grants", "reservations", "refusals"])
      if (!(await tx.query("select to_regclass($1) is not null present", [`ai_experience_runtime.${table}`])).rows[0]?.present) fail("MIGRATION0149_RUNTIME_STRUCTURE_INVALID");
    for (const [table, trigger, fn, column, definition] of RUNTIME_TRIGGERS)
      if (!(await tx.query(`select exists(select 1 from pg_trigger where tgrelid=to_regclass($1) and tgname=$2
        and tgfoid=to_regprocedure($3) and tgenabled='O' and not tgisinternal and tgtype=17
        and tgattr::text=(select attnum::text from pg_attribute where attrelid=to_regclass($1) and attname=$4)
        and pg_get_triggerdef(oid,false)=$5) valid`, [`public.${table}`, trigger, `ai_experience_runtime.${fn}()`, column, definition])).rows[0]?.valid) fail("MIGRATION0149_RUNTIME_TRIGGER_INVALID");
    if (!(await tx.query("select exists(select 1 from pg_attribute where attrelid='public.ai_generation_jobs'::regclass and attname='billing_failure_policy' and not attisdropped and attnotnull and atttypid='text'::regtype) valid")).rows[0]?.valid)
      fail("MIGRATION0149_RUNTIME_STRUCTURE_INVALID");
  }
  await verifyOutputReviewSchema(tx);
  const functions: Record<string, string> = {};
  for (const [name, before, after] of PATCHES) {
    const source = (await tx.query<{ source: string }>("select prosrc source from pg_proc where oid=to_regprocedure($1)", [`public.${name}()`])).rows[0]?.source;
    if (typeof source !== "string" || source.split(runtimeInstalled ? after : before).length !== 2
      || source.includes(runtimeInstalled ? before : after)) fail("MIGRATION0149_SETTLEMENT_BASELINE_CHANGED");
    // Canonicalize only the one reviewed runtime rewrite. No other body change is accepted on apply/reconcile.
    functions[name] = sha(runtimeInstalled ? source.replace(after, before) : source);
  }
  return { policyInstalled, runtimeInstalled, policyStateSha256: policyInstalled ? await policyState(tx) : null, functions };
}
async function exact(tx: QueryExecutor, next: boolean): Promise<void> {
  if (!(await readPostgresSchemaGate(tx, next ? aiExperienceReleaseMigrations : displayAccountErasureMigrations, next ? NEW_SCHEMA : OLD_SCHEMA)).compatible)
    fail(next ? "MIGRATION0149_FINAL_LEDGER_INVALID" : "MIGRATION0149_EXACT_0148_REQUIRED");
  if (await admission(tx) !== (next ? aiExperienceAdmissionFunctionSha256 : OLD_ADMISSION)) fail("MIGRATION0149_ADMISSION_CHANGED");
}
function keys(input: unknown, expected: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype
    || Object.keys(input).sort().join(",") !== [...expected].sort().join(",")) fail("MIGRATION0149_PLAN_INVALID");
  return input as Record<string, unknown>;
}
export function captureMigration0149Plan(input: unknown): Migration0149Plan {
  const p = keys(input, ["format", "operationId", "checkedAt", "installation", "identity", "fromSchema", "toSchema", "fromLedgerSha256", "toLedgerSha256", "migrationChecksum", "policyChecksum", "runtimeChecksum", "baseline", "planSha256"]);
  if (p.format !== "ido-migration0149-plan-v1" || typeof p.operationId !== "string" || !UUID.test(p.operationId)
    || typeof p.checkedAt !== "string" || !Number.isFinite(Date.parse(p.checkedAt)) || new Date(p.checkedAt).toISOString() !== p.checkedAt
    || !["require-installed", "install-missing"].includes(String(p.installation)) || p.fromSchema !== OLD_SCHEMA || p.toSchema !== NEW_SCHEMA
    || p.fromLedgerSha256 !== OLD_LEDGER || p.toLedgerSha256 !== NEW_LEDGER || p.migrationChecksum !== aiExperienceAdmissionMigration.checksum
    || p.policyChecksum !== experiencePolicyChecksum() || p.runtimeChecksum !== experienceRuntimeChecksum()) fail("MIGRATION0149_PLAN_INVALID");
  const i = keys(p.identity, ["database", "oid", "systemIdentifier", "role"]);
  if (i.database !== TARGET_DATABASE || !Number.isInteger(i.oid) || Number(i.oid) <= 0 || typeof i.systemIdentifier !== "string"
    || !/^[0-9]{1,20}$/u.test(i.systemIdentifier) || typeof i.role !== "string" || !i.role || i.role.length > 63) fail("MIGRATION0149_PLAN_INVALID");
  const b = keys(p.baseline, ["policyInstalled", "runtimeInstalled", "policyStateSha256", "functions"]);
  if (typeof b.policyInstalled !== "boolean" || typeof b.runtimeInstalled !== "boolean" || b.runtimeInstalled && !b.policyInstalled
    || (b.policyInstalled ? typeof b.policyStateSha256 !== "string" || !SHA.test(b.policyStateSha256) : b.policyStateSha256 !== null)
    || p.installation === "require-installed" && (!b.policyInstalled || !b.runtimeInstalled)) fail("MIGRATION0149_PLAN_INVALID");
  const f = keys(b.functions, PATCHES.map(([name]) => name));
  if (Object.values(f).some(v => typeof v !== "string" || !SHA.test(v))) fail("MIGRATION0149_PLAN_INVALID");
  const { planSha256, ...body } = p;
  if (digest(body) !== planSha256) fail("MIGRATION0149_PLAN_DIGEST_MISMATCH");
  return JSON.parse(JSON.stringify(p)) as Migration0149Plan;
}
export async function planMigration0149(db: Database, operationId: string, installation: MigrationInstallation): Promise<Migration0149Plan> {
  return db.run(async tx => {
    await tx.query("set transaction isolation level repeatable read read only");
    await tx.query("set local statement_timeout='30s'; set local search_path=public,pg_catalog");
    const id = await identity(tx); await exact(tx, false); const baseline = await inspect(tx);
    if (installation === "require-installed" && (!baseline.policyInstalled || !baseline.runtimeInstalled)) fail("MIGRATION0149_EXPLICIT_INSTALL_REQUIRED");
    const body = { format: "ido-migration0149-plan-v1", operationId, checkedAt: new Date().toISOString(), installation, identity: id,
      fromSchema: OLD_SCHEMA, toSchema: NEW_SCHEMA, fromLedgerSha256: OLD_LEDGER, toLedgerSha256: NEW_LEDGER,
      migrationChecksum: aiExperienceAdmissionMigration.checksum, policyChecksum: experiencePolicyChecksum(), runtimeChecksum: experienceRuntimeChecksum(), baseline };
    return captureMigration0149Plan({ ...body, planSha256: digest(body) });
  });
}
/** One transaction. The caller owns stopped services/closed admission, backup, new binaries and final health checks. */
export async function applyMigration0149(db: Database, input: unknown): Promise<Migration0149Result> {
  const plan = captureMigration0149Plan(input);
  return db.run(async tx => {
    await tx.query("set local statement_timeout='60s'; set local lock_timeout='5s'; set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1908202608]);
    const id = await identity(tx); if (digest(id) !== digest(plan.identity)) fail("MIGRATION0149_DATABASE_IDENTITY_CHANGED");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('ai-experience-policy-schema',0))");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('ai-experience-runtime-schema',0))");
    const applied = (await tx.query("select checksum from app_schema_migrations where id=$1", [NEW_SCHEMA])).rows;
    if (applied.length) {
      await exact(tx, true); const current = await inspect(tx);
      if (!current.policyInstalled || !current.runtimeInstalled || digest(current.functions) !== digest(plan.baseline.functions)) fail("MIGRATION0149_RECONCILE_MISMATCH");
      await verifyExperienceAdmission(tx);
      // Ledger proves this migration, not who ran it. Never claim this request's operation UUID was committed.
      // Later policy publications/usage are authoritative and are deliberately not overwritten or reset.
      return result("migration0149-reconciled", id, plan, false, false, []);
    }
    await exact(tx, false);
    // Closing service admission remains the controller's responsibility. These bounded locks also stop a late writer during DDL.
    await tx.query("lock table public.ai_generation_jobs,public.agent_runtime_tasks in share mode");
    if ((await tx.query("select exists(select 1 from public.ai_generation_jobs where status in ('queued','processing','cancel_requested')) or exists(select 1 from public.agent_runtime_tasks where status in ('queued','running')) busy")).rows[0]?.busy)
      fail("MIGRATION0149_ACTIVE_TASKS");
    const current = await inspect(tx);
    if (current.policyInstalled) await tx.query("lock table ai_experience_policy.state,ai_experience_policy.releases,ai_experience_policy.requests in share row exclusive mode");
    const locked = await inspect(tx);
    if (digest(locked) !== digest(plan.baseline)) fail("MIGRATION0149_PLAN_STALE");
    const scoped = bound(tx);
    if (!locked.policyInstalled) await installExperiencePolicySchema(scoped);
    if (!locked.runtimeInstalled) await installExperienceRuntime(scoped);
    const migration = await applyPostgresMigrations(scoped, [aiExperienceAdmissionMigration]);
    if (digest(migration.applied) !== digest([NEW_SCHEMA])) fail("MIGRATION0149_APPLY_RESULT_INVALID");
    await exact(tx, true); await verifyExperienceAdmission(tx); const final = await inspect(tx);
    if (!final.policyInstalled || !final.runtimeInstalled || digest(final.functions) !== digest(locked.functions)
      || locked.policyInstalled && final.policyStateSha256 !== locked.policyStateSha256) fail("MIGRATION0149_FINAL_STATE_CHANGED");
    if (!locked.policyInstalled && (await tx.query("select (select count(*) from ai_experience_policy.releases)=0 and (select count(*) from ai_experience_policy.requests)=0 and exists(select 1 from ai_experience_policy.state where singleton=true and revision=0 and draft is null and restored_from is null) valid")).rows[0]?.valid !== true)
      fail("MIGRATION0149_POLICY_INSTALL_STATE_INVALID");
    return result("migration0149-applied", id, plan, !locked.policyInstalled, !locked.runtimeInstalled, migration.applied);
  });
}
function result(status: Migration0149Result["status"], id: Identity, plan: Migration0149Plan, policy: boolean, runtime: boolean, migrationsApplied: readonly string[]): Migration0149Result {
  return { status, operationId: plan.operationId, planSha256: plan.planSha256, operationOwnershipProven: false, identity: id,
    schema: NEW_SCHEMA, ledgerSha256: NEW_LEDGER, admissionFunctionSha256: aiExperienceAdmissionFunctionSha256, installed: { policy, runtime },
    policyChanged: false, creditBalancesRewritten: false, usageReset: false, migrationsApplied };
}
