import type { Database, QueryExecutor } from "../core/database.ts";
import { readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
import { verifySavedWorkRetentionSchema } from "../storage/postgres/saved-work-retention-schema.ts";
import { verifySavedWorkPurchaseSchema } from "../storage/postgres/saved-work-purchase-schema.ts";
import { verifyDesignerCartSchema } from "../storage/postgres/designer-cart-schema.ts";
import { verifyDesignerOrderInvalidationSchema } from "../storage/postgres/designer-order-invalidation-schema.ts";
import { designerOrderLedger, DESIGNER_ORDER_SCHEMA, AI_EXPERIENCE_RELEASE_SCHEMA, type DesignerOrderSchema } from "./designer-order-ledger.ts";

const components = ["database_schema_0138", "saved_work_retention", "saved_work_purchase", "designer_cart", "designer_order_invalidation"] as const;
export type DesignerPurchaseSchemaComponent = typeof components[number] | "database_schema_0148" | "database_schema_0149";
export type DesignerPurchaseSchemaStatus = "verified" | "absent" | "not_confirmed" | "not_checked";
export type DesignerPurchaseSchemaCheck = Readonly<{
  component: DesignerPurchaseSchemaComponent;
  status: DesignerPurchaseSchemaStatus;
  level: "migration_ledger" | "structural_checks";
}>;
export type DesignerPurchaseSchemaReport = Readonly<{
  scope: "designer_purchase_schema_preflight";
  ready: boolean;
  releaseReady: false;
  businessFlowsTested: false;
  checks: readonly DesignerPurchaseSchemaCheck[];
}>;

function report(statuses: ReadonlyMap<DesignerPurchaseSchemaComponent, DesignerPurchaseSchemaStatus>, schema:DesignerOrderSchema=DESIGNER_ORDER_SCHEMA): DesignerPurchaseSchemaReport {
  const checks = components.map(component => Object.freeze({ component:component==="database_schema_0138" && schema!==DESIGNER_ORDER_SCHEMA ? (schema===AI_EXPERIENCE_RELEASE_SCHEMA ? "database_schema_0149" as const : "database_schema_0148" as const) : component, status: statuses.get(component) ?? "not_checked",
    level: component === "database_schema_0138" ? "migration_ledger" as const : "structural_checks" as const }));
  return Object.freeze({ scope: "designer_purchase_schema_preflight", ready: checks.every(check => check.status === "verified"),
    releaseReady: false, businessFlowsTested: false, checks: Object.freeze(checks) });
}

/** For callers that did not acquire a database or were already closed/cancelled. */
export function designerPurchaseSchemaNotChecked(): DesignerPurchaseSchemaReport { return report(new Map()); }

type Probe = (tx: QueryExecutor, schema:DesignerOrderSchema) => Promise<DesignerPurchaseSchemaStatus>;
function overlay(schema: string, verify: (tx: QueryExecutor) => Promise<void>): Probe {
  return async tx => {
    const { rows } = await tx.query<{ present: boolean }>("select to_regnamespace($1) is not null as present", [schema]);
    // Only an exact catalogue observation proves absence. Permissions, SQL
    // failures and malformed results must never be described as missing schema.
    if (rows.length !== 1 || typeof rows[0]?.present !== "boolean") return "not_confirmed";
    if (!rows[0].present) return "absent";
    await verify(tx);
    return "verified";
  };
}

const probes: Readonly<Record<typeof components[number], Probe>> = {
  database_schema_0138: async (tx,schema) => {
    const gate = await readPostgresSchemaGate(tx, designerOrderLedger(schema), schema);
    return gate.compatible ? "verified" : gate.status === "schema_ledger_missing" ? "absent" : "not_confirmed";
  },
  saved_work_retention: overlay("saved_work", verifySavedWorkRetentionSchema),
  saved_work_purchase: overlay("saved_work_purchase", verifySavedWorkPurchaseSchema),
  designer_cart: overlay("designer_cart", verifyDesignerCartSchema),
  designer_order_invalidation: overlay("designer_order_invalidation", verifyDesignerOrderInvalidationSchema),
};

/** Explicit schema observation only. Borrows the database; never installs an
 * overlay, reads private objects, mounts routes or executes a business flow. */
export async function inspectDesignerPurchaseSchema(database: Database, signal?: AbortSignal, schema:DesignerOrderSchema=DESIGNER_ORDER_SCHEMA): Promise<DesignerPurchaseSchemaReport> {
  const statuses = new Map<DesignerPurchaseSchemaComponent, DesignerPurchaseSchemaStatus>();
  const attempted = new Set<DesignerPurchaseSchemaComponent>();
  const fence = () => signal?.throwIfAborted();
  try {
    fence();
    await database.run(async tx => {
      const control = async (sql: string) => { fence(); await tx.query(sql); fence(); };
      await control("set transaction read only");
      await control("set local statement_timeout='5s'");
      await control("set local lock_timeout='1s'");
      await control("set local search_path=public,pg_catalog");
      for (const component of components) {
        fence(); attempted.add(component);
        // Identifiers are from the fixed component list, never caller input.
        const savepoint = `purchase_schema_${component}`;
        await control(`savepoint ${savepoint}`);
        let queryFailed = false;
        const observed: QueryExecutor = {
          async query<Row extends object>(statement: string, parameters?: readonly unknown[]) {
            fence();
            try { const result = await tx.query<Row>(statement, parameters); fence(); return result; }
            catch (error) { queryFailed = true; throw error; }
          },
        };
        let status: DesignerPurchaseSchemaStatus;
        try { status = await probes[component](observed,schema); fence(); }
        catch { fence(); status = "not_confirmed"; }
        // Some existing verifiers deliberately sanitize SQL failures. Track the
        // actual query boundary so a swallowed failure cannot become verified.
        if (queryFailed) status = "not_confirmed";
        if (status !== "verified") await control(`rollback to savepoint ${savepoint}`);
        await control(`release savepoint ${savepoint}`);
        statuses.set(component, status);
      }
      fence();
    });
    // Database.run also owns COMMIT and connection release. A late failure or
    // cancellation invalidates the whole observation, including earlier checks.
    fence();
  } catch {
    for (const component of attempted) statuses.set(component, "not_confirmed");
  }
  return report(statuses,schema);
}
