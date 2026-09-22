import type { Database } from "../core/database.ts";
import { designerOrderIntentsMigrations } from "./designer-order-intents-migrations.ts";
import { readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
import { aiOperationsChecksum, installAiOperationsSchema } from "../storage/postgres/ai-operations-schema.ts";

/** Called by the maintenance owner after its target, stop-write and backup checks.
 * Installs ONLY the inactive operational schema. No bindings, enablement or paid probe.
 * The HTTP host must never call this function. */
export async function installAiOperationsCandidate(database: Database) {
  return database.run(async tx => {
    await tx.query("set local lock_timeout='5s'");
    await tx.query("set local statement_timeout='30s'");
    await tx.query("set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)",[1_908_202_608]);
    if(!(await readPostgresSchemaGate(tx,designerOrderIntentsMigrations,"0138_designer_order_intents")).compatible)throw Error("AI_OPERATIONS_0138_BASELINE_REQUIRED");
    const scoped:Database={query:(sql,p)=>tx.query(sql,p),run:work=>work(tx),health:()=>database.health(),close:async()=>{throw Error("MAINTENANCE_CALLER_OWNS_DATABASE");}};
    await installAiOperationsSchema(scoped);
    const current=(await tx.query("select enabled,version from ai_operations.settings where singleton=true")).rows[0];
    return {schema:"ai_operations/v1",checksum:aiOperationsChecksum,enabled:current?.enabled,version:current?.version};
  });
}
