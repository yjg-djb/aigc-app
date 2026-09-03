import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI template usage event result authority migration",()=>{
  it("backfills exact event snapshots and requires each fresh result to advance the prior projection once",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0090_ai_template_usage_event_result_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("result_use_count integer");
    expect(sql).toContain("AI_TEMPLATE_USAGE_RESULT_BACKFILL_PROJECTION_MISSING");
    expect(sql).toContain("AI_TEMPLATE_USAGE_RESULT_BACKFILL_INVALID");
    expect(sql).toContain("AI_TEMPLATE_USAGE_EVENT_RESULT_INVALID");
    expect(sql).toContain("u.baseline_use_count+");
    expect(sql).toContain("result_use_count is not null");
    expect(sql).toContain("new.result_use_count is null");
    expect(sql).toContain("new.result_use_count<>coalesce(prior_count,0)+1");
    expect(sql).toContain("create trigger ai_template_usage_event_immutable");
  });
});
