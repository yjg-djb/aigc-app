import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI manual task operation authority migration",()=>{
  it("requires exact versioned immutable operator evidence",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0075_ai_manual_task_operation_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("add column version integer not null default 1");expect(sql).toContain("ai_manual_task_event_actor_idempotency_idx");expect(sql).toContain("request_fingerprint~'^[0-9a-f]{64}$'");expect(sql).toContain("AI_MANUAL_TASK_EVENT_TASK_INVALID");expect(sql).toContain("AI_MANUAL_TASK_EVENT_GENERATION_INVALID");expect(sql).toContain("AI_MANUAL_TASK_OPERATION_EVENT_REQUIRED");expect(sql).toContain("deferrable initially deferred");
  });
});
