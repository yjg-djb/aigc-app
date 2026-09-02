import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI design generation authority migration",()=>{
  it("binds one immutable account/session/version receipt to an exact product job",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0064_ai_design_generation_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("AI_DESIGN_GENERATION_EXISTING_BINDING_INVALID");
    expect(sql).toContain("validate_ai_design_generation_binding");
    expect(sql).toContain("create table ai_design_generation_receipts");
    expect(sql).toContain("result_session_version=expected_session_version+1");
    expect(sql).toContain("unique(session_id,expected_session_version)");
    expect(sql).toContain("j.user_id=new.user_id and j.kind='product'");
    expect(sql).toContain("ai_design_generation_receipt_immutable");
  });
});
