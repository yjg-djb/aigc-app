import type { Database } from "../core/database.ts";
import { designerDeliveryJobsMigrations } from "./designer-delivery-jobs-migrations.ts";
import { designerOrderDeliveriesCandidateMigration } from "../storage/postgres/designer-order-deliveries-candidate.ts";
import { initializePostgresSchemaGate, readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
export const designerOrderDeliveriesMigrations = Object.freeze([...designerDeliveryJobsMigrations, designerOrderDeliveriesCandidateMigration]);
/** Explicit isolated candidate install: exact 0136 prefix or exact 0137 replay. */
export function installDesignerOrderDeliveriesCandidate(database: Database) {
  return database.run(async tx => {
    await tx.query("set local search_path = public, pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    const head = designerOrderDeliveriesCandidateMigration.id;
    if (!(await readPostgresSchemaGate(tx, designerOrderDeliveriesMigrations, head)).compatible &&
      !(await readPostgresSchemaGate(tx, designerDeliveryJobsMigrations, "0136_designer_delivery_jobs")).compatible) throw Error("DESIGNER_ORDER_DELIVERIES_BASELINE_REQUIRED");
    const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => database.health(),
      close: async () => { throw Error("MIGRATION_CALLER_OWNS_CONNECTION"); } };
    return initializePostgresSchemaGate(bound, designerOrderDeliveriesMigrations, head);
  });
}
