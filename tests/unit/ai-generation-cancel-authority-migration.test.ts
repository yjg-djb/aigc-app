import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI generation cancellation authority migration",()=>{
  it("requires an immutable exact-status and exact-attempt receipt for cancellation transitions",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0074_ai_generation_cancel_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("primary key(user_id,idempotency_key)");
    expect(sql).toContain("unique(generation_id,expected_status,expected_attempt_count)");
    expect(sql).toContain("AI_GENERATION_CANCEL_RECEIPT_JOB_INVALID");
    expect(sql).toContain("AI_GENERATION_CANCEL_RECEIPT_RESERVATION_INVALID");
    expect(sql).toContain("AI_GENERATION_CANCEL_SESSION_BOUND");
    expect(sql).toContain("AI_GENERATION_CANCEL_RECEIPT_REQUIRED");
    expect(sql).toContain("ai_design_generation_cancel_receipts");
    expect(sql).toContain("ai_display_session_cancel_receipts");
    expect(sql).toContain("deferrable initially deferred");
    expect(sql).toContain("ai_generation_cancel_receipt_immutable");
    expect(sql).toContain("ai_generation_cancel_receipts_owner");
  });
});
