import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI display cancellation authority migration",()=>{
  it("requires exact-version account receipts for atomic session, job and reservation cancellation",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0073_ai_display_cancel_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("add column version integer not null default 1");
    expect(sql).toContain("primary key(user_id,idempotency_key)");
    expect(sql).toContain("result_session_version=expected_session_version+1");
    expect(sql).toContain("AI_DISPLAY_CANCEL_RECEIPT_JOB_INVALID");
    expect(sql).toContain("AI_DISPLAY_CANCEL_RECEIPT_RESERVATION_INVALID");
    expect(sql).toContain("AI_DISPLAY_CANCEL_RECEIPT_REQUIRED");
    expect(sql).toContain("deferrable initially deferred");
    expect(sql).toContain("ai_display_session_cancel_receipt_immutable");
    expect(sql).toContain("ai_display_session_cancel_receipts_owner");
  });
});
