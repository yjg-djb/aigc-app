import type { Database } from "../core/database.ts";
import { designerPurchaseVersionMigrations } from "./designer-purchase-version-migrations.ts";
import { designerDeliveryJobsCandidateMigration } from "../storage/postgres/designer-delivery-jobs-candidate.ts";
import { initializePostgresSchemaGate, readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
export const designerDeliveryJobsMigrations = Object.freeze([...designerPurchaseVersionMigrations, designerDeliveryJobsCandidateMigration]);
/** Explicit candidate install from exact 0135 only; never called by a runtime. */
export function installDesignerDeliveryJobsCandidate(database: Database) {
  return database.run(async tx => {
    await tx.query("set local search_path = public, pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    const head = designerDeliveryJobsCandidateMigration.id;
    if (!(await readPostgresSchemaGate(tx, designerDeliveryJobsMigrations, head)).compatible &&
      !(await readPostgresSchemaGate(tx, designerPurchaseVersionMigrations, "0135_designer_purchase_versions")).compatible) throw Error("DESIGNER_DELIVERY_JOBS_BASELINE_REQUIRED");
    const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => database.health(),
      close: async () => { throw Error("MIGRATION_CALLER_OWNS_CONNECTION"); } };
    return initializePostgresSchemaGate(bound, designerDeliveryJobsMigrations, head);
  });
}
