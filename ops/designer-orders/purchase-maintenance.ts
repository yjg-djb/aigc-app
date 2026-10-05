import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";
import { verifySavedWorkRetentionSchema } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { installSavedWorkPurchaseSchema, verifySavedWorkPurchaseSchema } from "../../server/storage/postgres/saved-work-purchase-schema.ts";
import { installDesignerCart, verifyDesignerCartSchema } from "../../server/storage/postgres/designer-cart-schema.ts";
import { installDesignerOrderInvalidationSchema, verifyDesignerOrderInvalidationSchema } from "../../server/storage/postgres/designer-order-invalidation-schema.ts";
import { designerMigrationPlanSha, type MigrationPlan, type MaintenanceEvidence } from "./maintenance-migration.ts";
import { readDesignerMaintenanceDatabaseIdentity } from "./maintenance-readback.ts";

const operation = "ido-purchase-overlays-v1";
const overlays = ["saved_work_purchase", "designer_cart", "designer_order_invalidation"] as const;
const fail = (code: string) => Error(`PURCHASE_MAINTENANCE_${code}`);

export interface PurchaseMaintenancePlan extends MigrationPlan {
  configurationSha256: string;
  restoreReceiptSha256: string;
}
export interface PurchaseMaintenanceJournal {
  planSha256: string;
  stage: "purchase-intent" | "purchase-complete";
}
export interface PurchaseMaintenanceEvidence extends MaintenanceEvidence {
  configurationSha256: string;
  restoreReceiptSha256: string;
  previousWorkerReaped: boolean;
}
/** Trusted host boundary, deliberately no default or CLI. The adapter must durably CAS
 * a separate purchase journal, hold the exclusive lease throughout, reap any previous
 * worker, and independently verify stopped writers, backup/restore and delivery/config
 * evidence bound to this plan. Caller-supplied booleans alone are not live evidence.
 * The host must keep admission closed even if this process disappears. */
export interface PurchaseMaintenanceHost {
  withExclusiveLease<T>(work: () => Promise<T>): Promise<T>;
  inspect(): Promise<PurchaseMaintenanceEvidence>;
  readJournal(): Promise<PurchaseMaintenanceJournal | null>;
  compareAndSetJournal(before: PurchaseMaintenanceJournal | null, after: PurchaseMaintenanceJournal): Promise<void>;
}

export function purchaseMaintenancePlanSha(plan: PurchaseMaintenancePlan): string {
  if (!plan || Object.keys(plan).sort().join(",") !== "backupSha256,configurationSha256,databaseIdentity,deliverySha256,executionId,image,restoreReceiptSha256") throw fail("PLAN_INVALID");
  const base = designerMigrationPlanSha(plan);
  if (![plan.configurationSha256, plan.restoreReceiptSha256].every(value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value))) throw fail("PLAN_INVALID");
  return createHash("sha256").update(JSON.stringify([operation, base, plan.configurationSha256, plan.restoreReceiptSha256, overlays])).digest("hex");
}

async function identity(tx: QueryExecutor, expected: string) {
  if (await readDesignerMaintenanceDatabaseIdentity(tx) !== expected) throw fail("DATABASE_IDENTITY_MISMATCH");
}

/** Source means the exact ledger/retention base with absent overlays; installers still
 * validate the original public objects before DDL. It is not a full rollback receipt. */
async function classify(tx: QueryExecutor, expected: string): Promise<"source" | "target"> {
  await identity(tx, expected);
  if (!(await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible) throw fail("BASELINE_REQUIRED");
  await verifySavedWorkRetentionSchema(tx);
  const { rows } = await tx.query<{ name: string; absent: boolean }>("select name,to_regnamespace(name) is null absent from unnest($1::text[]) as source(name) order by name", [overlays]);
  if (rows.length !== overlays.length || rows.some((row, index) => row.name !== [...overlays].sort()[index] || typeof row.absent !== "boolean")) throw fail("STATE_UNCONFIRMED");
  if (rows.every(row => row.absent)) return "source";
  if (rows.some(row => row.absent)) throw fail("PARTIAL_STATE");
  await verifySavedWorkPurchaseSchema(tx);
  await verifyDesignerCartSchema(tx);
  await verifyDesignerOrderInvalidationSchema(tx);
  return "target";
}

// Record even SQL errors sanitized by nested verifiers; never let them turn into success.
function observed(tx: QueryExecutor) {
  let failed = false;
  const query: QueryExecutor = { async query<Row extends object>(sql: string, values?: readonly unknown[]) {
    try { return await tx.query<Row>(sql, values); } catch (error) { failed = true; throw error; }
  } };
  return { query, assert: () => { if (failed) throw fail("QUERY_FAILED"); } };
}

/** Read-only classification. Caller holds the host lease and has reaped the previous
 * worker. The advisory lock waits for its DB transaction to finish. Errors stay errors;
 * missing replies, partial schemas and timeouts are never classified as source. */
export async function readPurchaseMaintenanceOutcome(database: Database, expected: string) {
  if (!/^[a-f0-9]{64}$/u.test(expected)) throw fail("IDENTITY_REQUIRED");
  return database.run(async tx => {
    await tx.query("set transaction read only; set local search_path=public,pg_catalog; set local lock_timeout='5s'; set local statement_timeout='10s'");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    const probe = observed(tx), state = await classify(probe.query, expected);
    probe.assert();
    return { state, databaseIdentity: expected, admissionOpened: false as const };
  });
}

/** No service start, backup generation, credentials, runtime deployment or business
 * writes. A reviewed host adapter and explicit live authorization remain prerequisites. */
export async function runPurchaseMaintenance(database: Database, plan: PurchaseMaintenancePlan, host: PurchaseMaintenanceHost) {
  const captured = Object.freeze({ ...plan }), planSha256 = purchaseMaintenancePlanSha(captured);
  return host.withExclusiveLease(async () => {
    const guard = async () => {
      const evidence = await host.inspect();
      if (evidence.planSha256 !== planSha256 || evidence.databaseIdentity !== captured.databaseIdentity
        || evidence.backupSha256 !== captured.backupSha256 || evidence.configurationSha256 !== captured.configurationSha256
        || evidence.restoreReceiptSha256 !== captured.restoreReceiptSha256
        || [evidence.leaseHeld, evidence.windowValid, evidence.admissionClosed, evidence.allWritersStopped,
          evidence.backupAfterStop, evidence.backupRestoreVerified, evidence.previousWorkerReaped].some(value => value !== true)) throw fail("EVIDENCE_REQUIRED");
    };
    await guard();
    const stored = await host.readJournal();
    let journal = stored ? Object.freeze({ ...stored }) : null;
    if (journal && (journal.planSha256 !== planSha256 || !["purchase-intent", "purchase-complete"].includes(journal.stage))) throw fail("JOURNAL_CONFLICT");
    const initial = await readPurchaseMaintenanceOutcome(database, captured.databaseIdentity);
    if (!journal) {
      if (initial.state !== "source") throw fail("UNOWNED_TARGET");
      await guard();
      const intent = Object.freeze({ planSha256, stage: "purchase-intent" as const });
      await host.compareAndSetJournal(null, intent); journal = intent;
    } else if (journal.stage === "purchase-complete" && initial.state !== "target") throw fail("COMPLETED_STATE_MISMATCH");
    await guard();
    const recovered = initial.state === "target";
    if (!recovered) {
      // Do not catch commit uncertainty here. Keep the durable intent and fail this run.
      // A subsequent run with the same plan must independently classify the DB again.
      await database.run(async tx => {
        await tx.query("set local search_path=public,pg_catalog; set local lock_timeout='5s'; set local statement_timeout='30s'");
        await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
        await guard();
        const probe = observed(tx), state = await classify(probe.query, captured.databaseIdentity);
        probe.assert();
        if (state !== "source") throw fail("STATE_CHANGED");
        const bound: Database = { query: (sql, values) => probe.query.query(sql, values), run: work => work(probe.query),
          health: () => database.health(), close: async () => { throw fail("CALLER_OWNS_DATABASE"); } };
        await installSavedWorkPurchaseSchema(bound);
        await installDesignerCart(bound);
        await installDesignerOrderInvalidationSchema(bound);
        if (await classify(probe.query, captured.databaseIdentity) !== "target") throw fail("TARGET_REQUIRED");
        probe.assert();
        await guard(); // Last host check inside the transaction, immediately before COMMIT.
      });
    }
    await guard();
    if ((await readPurchaseMaintenanceOutcome(database, captured.databaseIdentity)).state !== "target") throw fail("TARGET_REQUIRED");
    await guard();
    if (journal.stage !== "purchase-complete") await host.compareAndSetJournal(journal, Object.freeze({ planSha256, stage: "purchase-complete" }));
    await guard();
    return Object.freeze({ status: "purchase-complete" as const, recovered, admissionOpened: false,
      releaseReady: false, businessFlowsTested: false });
  });
}
