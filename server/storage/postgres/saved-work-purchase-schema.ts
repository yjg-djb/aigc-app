import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { verifySavedWorkRetentionSchema } from "./saved-work-retention-schema.ts";
import { designerOrderIntentsMigrations } from "../../candidates/designer-order-intents-migrations.ts";
import { readPostgresSchemaGate } from "./runtime-schema-gate.ts";

// Append-only overlay. Historical migrations and immutable source snapshots stay intact.
const guards = [
  ["guard_designer_purchase_version", "designer-purchase-version.sql"],
  ["guard_designer_delivery_job", "designer-delivery-jobs.sql"],
  ["guard_designer_order_delivery", "designer-order-deliveries.sql"],
].map(([name, file]) => {
  const sql = readFileSync(new URL(file!, import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const start = sql.indexOf(`create function ${name}()`), end = sql.indexOf("$$;", start) + 3;
  if (start < 0 || end < 3) throw Error("SAVED_WORK_PURCHASE_BASELINE_REQUIRED");
  const original = sql.slice(start, end), needle = "r.expires_at>clock_timestamp()";
  if (original.split(needle).length !== 2) throw Error("SAVED_WORK_PURCHASE_BASELINE_REQUIRED");
  const updated = original.replace("create function", "create or replace function").replace(needle, `(${needle} or saved_work.retained(r.generation_id))`);
  const body = (value: string) => value.slice(value.indexOf("$$") + 2, value.lastIndexOf("$$"));
  return { name: name!, originalBody: body(original), updatedBody: body(updated), updated };
});
const policy = `alter policy designer_purchase_version_owner on designer_purchase_versions using(
 user_id=nullif(current_setting('app.account_id',true),'')::uuid
 and exists(select 1 from profiles p join saved_work.private_results r on r.user_id=p.id
  where p.id=designer_purchase_versions.user_id and r.generation_id=designer_purchase_versions.generation_id
   and p.account_status='active' and r.state='active' and r.expires_at>clock_timestamp())
);`;
const checksum = createHash("sha256").update(guards.map(value => value.updated).join("\n") + policy).digest("hex");
async function checkGuards(tx: QueryExecutor, installed: boolean) {
  for (const guard of guards) {
    const row = (await tx.query<{ body: string; definer: boolean }>("select prosrc body,prosecdef definer from pg_proc where oid=$1::regprocedure", [`public.${guard.name}()`])).rows[0];
    if (!row || row.definer || row.body !== (installed ? guard.updatedBody : guard.originalBody)) throw Error("SAVED_WORK_PURCHASE_GUARD_REQUIRED");
  }
}
/** Read-only deployment verification. Never installs, repairs, locks or changes business data. */
export async function verifySavedWorkPurchaseSchema(tx: QueryExecutor): Promise<void> {
  try {
    if ((await tx.query("select to_regnamespace('saved_work_purchase') is not null present")).rows[0]?.present !== true)
      throw Error("SAVED_WORK_PURCHASE_SCHEMA_REQUIRED");
    if (!(await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible)
      throw Error("SAVED_WORK_PURCHASE_BASELINE_REQUIRED");
    await verifySavedWorkRetentionSchema(tx);
    const rows = (await tx.query("select version,checksum,policy_definition=(select pg_get_expr(polqual,polrelid) from pg_policy where polrelid='designer_purchase_versions'::regclass and polname='designer_purchase_version_owner') policy_valid from saved_work_purchase.schema_version")).rows;
    if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0]?.checksum !== checksum || rows[0]?.policy_valid !== true)
      throw Error("SAVED_WORK_PURCHASE_SCHEMA_REQUIRED");
    await checkGuards(tx, true);
  } catch {
    throw Object.assign(Error("SAVED_WORK_PURCHASE_SCHEMA_REQUIRED"), { code: "SAVED_WORK_PURCHASE_SCHEMA_REQUIRED", statusCode: 503 });
  }
}
/** Explicit migration-owner action only; no startup DDL, data backfill or expiry extension. */
export async function installSavedWorkPurchaseSchema(database: Database) {
  await database.run(async tx => {
    await tx.query("set local search_path=public,pg_catalog; set local lock_timeout='5s'; set local statement_timeout='30s'");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    if (!(await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible) throw Error("SAVED_WORK_PURCHASE_BASELINE_REQUIRED");
    await verifySavedWorkRetentionSchema(tx);
    const exists = (await tx.query("select to_regnamespace('saved_work_purchase') is not null present")).rows[0]?.present;
    if (exists !== true && exists !== false) throw Error("SAVED_WORK_PURCHASE_SCHEMA_REQUIRED");
    await checkGuards(tx, exists);
    if (!exists) {
      await tx.query("create schema saved_work_purchase; create table saved_work_purchase.schema_version(version integer primary key check(version=1),checksum text not null,policy_definition text not null)");
      for (const guard of guards) await tx.query(guard.updated);
      await tx.query(policy);
      await tx.query("insert into saved_work_purchase.schema_version select 1,$1,pg_get_expr(polqual,polrelid) from pg_policy where polrelid='designer_purchase_versions'::regclass and polname='designer_purchase_version_owner'", [checksum]);
      await tx.query("revoke all on schema saved_work_purchase from public; revoke all on all tables in schema saved_work_purchase from public");
    }
    await verifySavedWorkPurchaseSchema(tx);
  });
}
