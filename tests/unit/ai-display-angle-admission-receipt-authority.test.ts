import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI display angle admission receipt authority migration",()=>{
  it("backfills legacy bindings as non-replayable evidence and fences every fresh binding transition",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0089_ai_display_angle_admission_receipt_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("receipt_version smallint not null default 2");
    expect(sql).toContain("receipt_version=1 or angle in('side','back')");
    expect(sql).toContain("AI_DISPLAY_ANGLE_LEGACY_RECEIPT_INVALID");
    expect(sql).toContain("AI_DISPLAY_ANGLE_RECEIPT_INVALID");
    expect(sql).toContain("AI_DISPLAY_ANGLE_BINDING_TRANSITION_INVALID");
    expect(sql).toContain("AI_DISPLAY_ANGLE_RECEIPT_REQUIRED");
    expect(sql).toContain("j.status='queued'");
    expect(sql).toContain("r.status='reserved'");
    expect(sql).toContain("deferrable initially deferred");
  });
});
