import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI display session create receipt authority migration",()=>{
  it("backfills immutable receipts and requires exact initial session, job and reservation authority",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0088_ai_display_session_create_receipt_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("AI_DISPLAY_SESSION_CREATE_RECEIPT_BACKFILL_INVALID");
    expect(sql).toContain("AI_DISPLAY_SESSION_CREATE_RECEIPT_INVALID");
    expect(sql).toContain("AI_DISPLAY_SESSION_CREATE_RECEIPT_REQUIRED");
    expect(sql).toContain("AI_DISPLAY_SESSION_IDENTITY_IMMUTABLE");
    expect(sql).toContain("j.status='queued'");
    expect(sql).toContain("j.attempt_count=0");
    expect(sql).toContain("r.status='reserved'");
    expect(sql).toContain("deferrable initially deferred");
  });
});
