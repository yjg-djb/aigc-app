import type { QueryExecutor } from "../core/database.ts";
import { readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
import { designerOrderIntentsMigrations } from "./designer-order-intents-migrations.ts";
import { selectDesignerOrderHostProfile } from "./designer-order-host-profile.ts";

/** Captures one profile and connection for startup/poll/readiness reuse.
 * Not wired into any host. Never installs or repairs a migration. */
export function createDesignerOrderHostSchemaVerifier(options:{readonly environment:Readonly<Record<string,string|undefined>>;readonly database:QueryExecutor}) {
  const profile=selectDesignerOrderHostProfile(options.environment);
  if(!profile)return null;
  const database=options.database;
  return Object.freeze({profile,
    read:()=>readPostgresSchemaGate(database,designerOrderIntentsMigrations,profile.schema),
    async verify(){
      if(!(await readPostgresSchemaGate(database,designerOrderIntentsMigrations,profile.schema)).compatible)
        throw Object.assign(Error("设计订单主机数据库版本未满足"),{code:"DESIGNER_ORDER_HOST_SCHEMA_REQUIRED",statusCode:503});
    },
  });
}
