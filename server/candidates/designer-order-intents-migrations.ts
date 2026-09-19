import type { Database } from "../core/database.ts";
import { designerOrderDeliveriesMigrations } from "./designer-order-deliveries-migrations.ts";
import { designerOrderIntentsCandidateMigration } from "../storage/postgres/designer-order-intents-candidate.ts";
import { initializePostgresSchemaGate,readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
export const designerOrderIntentsMigrations=Object.freeze([...designerOrderDeliveriesMigrations,designerOrderIntentsCandidateMigration]);
export function installDesignerOrderIntentsCandidate(database:Database) {
  return database.run(async tx=>{
    await tx.query("set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)",[1_908_202_608]);
    const head="0138_designer_order_intents";
    if (!(await readPostgresSchemaGate(tx,designerOrderIntentsMigrations,head)).compatible && !(await readPostgresSchemaGate(tx,designerOrderDeliveriesMigrations,"0137_designer_order_deliveries")).compatible) throw Error("DESIGNER_ORDER_INTENTS_BASELINE_REQUIRED");
    const bound:Database={query:(sql,params)=>tx.query(sql,params),run:work=>work(tx),health:()=>database.health(),close:async()=>{throw Error("CALLER_OWNS_CONNECTION");}};
    return initializePostgresSchemaGate(bound,designerOrderIntentsMigrations,head);
  });
}
