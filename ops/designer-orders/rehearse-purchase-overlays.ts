import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";
import { verifySavedWorkRetentionSchema } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { installSavedWorkPurchaseSchema, verifySavedWorkPurchaseSchema } from "../../server/storage/postgres/saved-work-purchase-schema.ts";
import { installDesignerCart, verifyDesignerCartSchema } from "../../server/storage/postgres/designer-cart-schema.ts";
import { installDesignerOrderInvalidationSchema, verifyDesignerOrderInvalidationSchema } from "../../server/storage/postgres/designer-order-invalidation-schema.ts";

export type PurchaseRehearsalIdentity = Readonly<{ name: string; system: string; oid: string }>;
const overlays = ["saved_work_purchase", "designer_cart", "designer_order_invalidation"] as const;
const fail = (code: string) => Error(`PURCHASE_OVERLAY_REHEARSAL_${code}`);

async function identity(tx: QueryExecutor, expected: PurchaseRehearsalIdentity) {
  const { rows } = await tx.query<{ name: string; system: string; oid: string }>("select current_database() name,system_identifier::text system,(select oid::text from pg_database where datname=current_database()) oid from pg_control_system()");
  if (rows.length !== 1 || rows[0]?.name !== expected.name || rows[0]?.system !== expected.system || rows[0]?.oid !== expected.oid) throw fail("TARGET_MISMATCH");
}

/** Catalog-only evidence for the public objects these installers can alter. No business rows. */
async function catalogFingerprint(tx: QueryExecutor) {
  const functions = (await tx.query(`select p.oid::regprocedure::text name,pg_get_functiondef(p.oid) definition,p.proowner,p.proacl
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in ('guard_designer_purchase_version','guard_designer_delivery_job','guard_designer_order_delivery','guard_designer_order_intent') order by name`)).rows;
  const policies = (await tx.query(`select p.polname,pg_get_expr(p.polqual,p.polrelid) qualification,pg_get_expr(p.polwithcheck,p.polrelid) check_expression,p.polcmd,p.polroles,p.polpermissive
    from pg_policy p where p.polrelid='public.designer_purchase_versions'::regclass order by p.polname`)).rows;
  const columns = (await tx.query(`select c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod) type,a.attnotnull,pg_get_expr(d.adbin,d.adrelid) initial
    from pg_attribute a join pg_class c on c.oid=a.attrelid left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where c.oid in ('public.orders'::regclass,'public.designer_order_intents'::regclass) and a.attnum>0 and not a.attisdropped order by c.relname,a.attnum`)).rows;
  const constraints = (await tx.query(`select conrelid::regclass::text relation,conname,pg_get_constraintdef(oid) definition,convalidated
    from pg_constraint where conrelid in ('public.orders'::regclass,'public.designer_order_intents'::regclass) order by relation,conname`)).rows;
  const triggers = (await tx.query(`select tgrelid::regclass::text relation,tgname,pg_get_triggerdef(oid) definition,tgenabled
    from pg_trigger where not tgisinternal and tgrelid in ('public.orders'::regclass,'public.designer_order_intents'::regclass) order by relation,tgname`)).rows;
  return createHash("sha256").update(JSON.stringify({ functions, policies, columns, constraints, triggers })).digest("hex");
}

async function baseline(tx: QueryExecutor, expected: PurchaseRehearsalIdentity) {
  await identity(tx, expected);
  if (!(await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible) throw fail("BASELINE_REQUIRED");
  await verifySavedWorkRetentionSchema(tx);
  const { rows } = await tx.query<{ name: string; absent: boolean }>("select name,to_regnamespace(name) is null absent from unnest($1::text[]) as source(name) order by name", [overlays]);
  if (rows.length !== overlays.length || rows.some((row, index) => row.absent !== true || row.name !== [...overlays].sort()[index])) throw fail("ABSENT_OVERLAYS_REQUIRED");
  return catalogFingerprint(tx);
}

/** Disposable-copy rehearsal only. Deliberately has no apply mode or CLI.
 * DDL takes locks even though it rolls back: never run against the live application DB.
 * Caller owns creation/cleanup of the isolated DB and any source-backup provenance.
 */
export async function rehearsePurchaseOverlays(database: Database, target: PurchaseRehearsalIdentity) {
  const expected = Object.freeze({ ...target });
  if (!/^purchase_overlay_rehearsal_[a-f0-9]{32}$/u.test(expected.name) || !/^[0-9]{1,20}$/u.test(expected.system) || !/^[0-9]{1,10}$/u.test(expected.oid)) throw fail("DISPOSABLE_TARGET_REQUIRED");
  const rolledBack = fail("EXPECTED_ROLLBACK");
  let before: string | undefined;
  try {
    await database.run(async tx => {
      await tx.query("set local search_path=public,pg_catalog; set local lock_timeout='5s'; set local statement_timeout='30s'");
      await identity(tx, expected);
      await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
      before = await baseline(tx, expected);
      const bound: Database = { query: (sql, values) => tx.query(sql, values), run: work => work(tx),
        health: () => database.health(), close: async () => { throw fail("CALLER_OWNS_DATABASE"); } };
      // One outer transaction; nested installers cannot independently COMMIT.
      await installSavedWorkPurchaseSchema(bound);
      await installDesignerCart(bound);
      await installDesignerOrderInvalidationSchema(bound);
      await verifySavedWorkPurchaseSchema(tx);
      await verifyDesignerCartSchema(tx);
      await verifyDesignerOrderInvalidationSchema(tx);
      await identity(tx, expected);
      throw rolledBack;
    });
    throw fail("ROLLBACK_NOT_OBSERVED");
  } catch (error) {
    // A lost rollback reply is NOT evidence of success; preserve the original failure.
    if (error !== rolledBack) throw error;
  }
  const after = await database.run(async tx => {
    await tx.query("set transaction read only; set local search_path=public,pg_catalog; set local statement_timeout='5s'; set local lock_timeout='1s'");
    return baseline(tx, expected);
  });
  if (!before || before !== after) throw fail("RESTORATION_NOT_CONFIRMED");
  return Object.freeze({ status: "rehearsed_and_rolled_back" as const, baseline: "0138_designer_order_intents",
    installOrder: overlays, verifiedInsideTransaction: true, catalogRestorationVerified: true, catalogSha256: after,
    committed: false, releaseReady: false, businessFlowsTested: false, liveEnvironmentVerified: false });
}
