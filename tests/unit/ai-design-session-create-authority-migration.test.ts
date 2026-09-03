import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI design-session create authority migration",()=>{
  it("requires one immutable account-scoped receipt for every new initial session",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0071_ai_design_session_create_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("create table ai_design_session_create_receipts");expect(sql).toContain("primary key(user_id,idempotency_key)");expect(sql).toContain("unique(session_id)");expect(sql).toContain("result_session_version=1");expect(sql).toContain("validate_ai_design_session_create_receipt");expect(sql).toContain("AI_DESIGN_SESSION_CREATE_RECEIPT_REQUIRED");expect(sql).toContain("deferrable initially deferred");expect(sql).toContain("ai_design_session_create_receipt_immutable");expect(sql).toContain("s.template=new.result_template");expect(sql).toContain("s.manufacturing_profile=new.result_manufacturing_profile");
  });
});
