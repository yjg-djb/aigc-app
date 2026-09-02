import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI design cancel authority migration",()=>{
  it("binds an immutable account-scoped cancel receipt to exact job and session states",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0067_ai_design_cancel_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("validate_ai_design_cancel_binding");expect(sql).toContain("create table ai_design_generation_cancel_receipts");expect(sql).toContain("primary key(user_id,idempotency_key)");expect(sql).toContain("result_session_version=expected_session_version+1");expect(sql).toContain("result_generation_status in ('cancel_requested','cancelled')");expect(sql).toContain("ai_design_generation_cancel_receipt_immutable");
  });
});
