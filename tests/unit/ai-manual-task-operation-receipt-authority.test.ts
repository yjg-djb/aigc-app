import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI manual-task operation receipt authority migration",()=>{
  it("makes historical receipts non-replayable and binds fresh receipts to the exact task and generation result",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0091_ai_manual_task_operation_receipt_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("receipt_version smallint not null default 1");
    expect(sql).toContain("result_generation_attempt_count integer");
    expect(sql).toContain("result_generation_updated_at timestamptz");
    expect(sql).toContain("AI_MANUAL_TASK_RECEIPT_VERSION_INVALID");
    expect(sql).toContain("t.updated_at is not distinct from new.created_at");
    expect(sql).toContain("t.resolution=new.reason");
    expect(sql).toContain("AI_MANUAL_TASK_EVENT_GENERATION_SNAPSHOT_INVALID");
    expect(sql).toContain("j.updated_at is not distinct from new.result_generation_updated_at");
  });
});
