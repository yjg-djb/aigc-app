import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI design apply authority migration",()=>{
  it("binds an immutable account-scoped apply receipt to the exact completed session and job",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0066_ai_design_apply_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("AI_DESIGN_APPLY_EXISTING_BINDING_INVALID");
    expect(sql).toContain("validate_ai_design_apply_binding");
    expect(sql).toContain("AI_DESIGN_APPLY_BINDING_TARGET_INVALID");
    expect(sql).toContain("create table ai_design_generation_apply_receipts");
    expect(sql).toContain("primary key(user_id,idempotency_key)");
    expect(sql).toContain("result_session_version=expected_session_version+1");
    expect(sql).toContain("r.session_id=new.session_id and r.idempotency_key=new.generation_id");
    expect(sql).toContain("ai_design_generation_apply_receipt_immutable");
  });
});
