import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI design reset authority migration",()=>{
  it("binds a deferred reset transition to an immutable account-scoped receipt",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0068_ai_design_reset_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("create table ai_design_session_reset_receipts");expect(sql).toContain("primary key(user_id,idempotency_key)");expect(sql).toContain("previous_generation_status in('completed','failed','cancelled')");expect(sql).toContain("validate_ai_design_reset_transition");expect(sql).toContain("deferrable initially deferred");expect(sql).toContain("AI_DESIGN_RESET_RECEIPT_REQUIRED");expect(sql).toContain("ai_design_session_reset_receipt_immutable");
  });
});
