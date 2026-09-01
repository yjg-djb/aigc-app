import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("merchant store authorization audit migration",()=>{
  it("backfills exact audit evidence and installs immutable deferred database guards",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0049_merchant_store_authorization_audit"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("platform.merchant.review");expect(sql).toContain("platform.merchant.govern");
    expect(sql).toContain("STORE_GOVERNANCE_AUDIT_BACKFILL_INCOMPLETE");expect(sql).toContain("platform_merchant_store_event_audit_idx");
    expect(sql).toContain("store_governance_events_immutable");expect(sql).toContain("create constraint trigger store_governance_platform_audit_required");
    expect(sql).toContain("create constraint trigger store_status_governance_event_required");expect(sql).toContain("create constraint trigger store_qualification_governance_event_required");
    expect(sql).toContain("STORE_GOVERNANCE_PLATFORM_AUDIT_REQUIRED");expect(sql).toContain("STORE_STATUS_GOVERNANCE_EVENT_REQUIRED");expect(sql).toContain("STORE_QUALIFICATION_GOVERNANCE_EVENT_REQUIRED");
  });
});
