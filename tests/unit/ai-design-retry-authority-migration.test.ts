import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI design retry authority migration",()=>{
  it("binds an immutable retry receipt to the exact session, job and reserved attempt",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0065_ai_design_retry_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("create table ai_design_generation_retry_receipts");
    expect(sql).toContain("result_session_version=expected_session_version+1");
    expect(sql).toContain("unique(session_id,expected_session_version)");
    expect(sql).toContain("validate_ai_design_generation_retry_receipt");
    expect(sql).toContain("r.attempt_count=new.reserved_attempt_count");
    expect(sql).toContain("ai_design_generation_retry_receipt_immutable");
  });
});
