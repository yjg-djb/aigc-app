import { managementAppRuntimeMigrations } from "./agent-app-migrations.ts";
import { designerPurchaseVersionCandidateMigration } from "../storage/postgres/designer-purchase-version-candidate.ts";
import type { Database } from "../core/database.ts";
import { initializePostgresSchemaGate, readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";

/** Explicit test/upgrade input only. Existing runtime manifests remain unchanged.
 * Apply through the exact-prefix schema gate. Other historical forks are unsupported.
 */
export const designerPurchaseVersionMigrations = Object.freeze([
  ...managementAppRuntimeMigrations, designerPurchaseVersionCandidateMigration,
]);

/** Explicit migration-owner operation. No runtime imports or invokes this installer.
 * Only the complete reviewed 0123 history (or an exact replay) is accepted.
 */
export function installDesignerPurchaseVersionCandidate(database: Database) {
  return database.run(async tx => {
    await tx.query("set local search_path = public, pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    const head = designerPurchaseVersionCandidateMigration.id;
    const current = await readPostgresSchemaGate(tx, designerPurchaseVersionMigrations, head);
    if (!current.compatible && !(await readPostgresSchemaGate(tx, managementAppRuntimeMigrations, "0123_management_account_domains")).compatible) {
      throw new Error("DESIGNER_PURCHASE_VERSION_BASELINE_REQUIRED");
    }
    const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx),
      health: () => database.health(), close: async () => { throw new Error("MIGRATION_CALLER_OWNS_CONNECTION"); } };
    return initializePostgresSchemaGate(bound, designerPurchaseVersionMigrations, head);
  });
}
