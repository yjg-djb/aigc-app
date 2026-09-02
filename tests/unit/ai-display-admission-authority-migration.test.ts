import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI display admission authority migration",()=>{
  it("adds account-bound idempotency evidence and exact scene-job bindings",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0063_ai_display_admission_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("idempotency_key uuid");
    expect(sql).toContain("request_fingerprint text");
    expect(sql).toContain("ai_display_session_idempotency_idx");
    expect(sql).toContain("validate_ai_display_generation_bindings");
    expect(sql).toContain("j.user_id=new.user_id and j.kind='scene'");
    expect(sql).toContain("AI_DISPLAY_BINDING_DUPLICATE");
  });
});
