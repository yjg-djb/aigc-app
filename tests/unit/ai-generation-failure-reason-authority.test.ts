import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { normalizeAiFailureCode } from "../../server/context/ai-generation.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI generation failure reason authority",()=>{
  it("normalizes provider error names into bounded machine codes",()=>{
    expect(normalizeAiFailureCode("upstream_unavailable")).toBe("UPSTREAM_UNAVAILABLE");
    expect(normalizeAiFailureCode("TimeoutError")).toBe("AI_PROVIDER_TIMEOUT");
    expect(normalizeAiFailureCode("Error")).toBe("AI_PROVIDER_FAILURE");
    expect(normalizeAiFailureCode("provider secret: sk-private")).toBe("AI_PROVIDER_FAILURE");
  });

  it("backfills exact failed-attempt reasons and makes their authority immutable",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0092_ai_generation_failure_reason_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("create or replace function ai_generation_failure_reason");
    expect(sql).toContain("t.source_id=c.generation_id::text||':'||c.attempt_count::text");
    expect(sql).toContain("AI_MANUAL_TASK_GENERATION_REASON_BACKFILL_INVALID");
    expect(sql).toContain("ai_manual_task_generation_failure_reason_shape");
    expect(sql).toContain("new.reason=ai_generation_failure_reason(c.error_code)");
    expect(sql).toContain("AI_MANUAL_TASK_GENERATION_SOURCE_IMMUTABLE");
    expect(sql).not.toContain("error_message");
  });
});
