import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI template-usage authority migration",()=>{
  it("seals the historical baseline and requires immutable events for every increment",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0072_ai_template_usage_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("create table ai_template_usage_events");expect(sql).toContain("unique(user_id,event_type,event_id)");expect(sql).toContain("counts_toward_projection");expect(sql).toContain("generation_admitted");expect(sql).toContain("explicit_selection");expect(sql).toContain("AI_TEMPLATE_USAGE_COUNT_EVIDENCE_REQUIRED");expect(sql).toContain("AI_TEMPLATE_USAGE_PROJECTION_MISMATCH");expect(sql).toContain("deferrable initially deferred");expect(sql).toContain("ai_template_usage_event_immutable");expect(sql).toContain("ai_template_usage_events_owner");
  });
});
