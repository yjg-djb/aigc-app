import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI design strategies authority migration",()=>{
  it("requires immutable account-scoped receipts for exact-version strategy transitions",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0070_ai_design_strategies_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("create table ai_design_strategy_receipts");expect(sql).toContain("primary key(user_id,idempotency_key)");expect(sql).toContain("unique(session_id,expected_session_version)");expect(sql).toContain("result_session_version=expected_session_version+1");expect(sql).toContain("validate_ai_design_strategies_transition");expect(sql).toContain("deferrable initially deferred");expect(sql).toContain("AI_DESIGN_STRATEGIES_RECEIPT_REQUIRED");expect(sql).toContain("ai_design_strategy_receipt_immutable");expect(sql).toContain("s.strategies=new.result_strategies");expect(sql).toContain("ai_design_intent_receipts");
  });
});
