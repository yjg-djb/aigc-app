import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("AI generation lease fencing migration",()=>{
  it("fails closed on invalid active leases and indexes expiry recovery",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0080_ai_generation_lease_fencing"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("AI_GENERATION_LEASE_SHAPE_BACKFILL_INVALID");
    expect(sql).toContain("ai_generation_job_lease_shape");
    expect(sql).toContain("attempt_count between 1 and max_attempts");
    expect(sql).toContain("lease_owner is not null");
    expect(sql).toContain("ai_generation_jobs_expired_lease_idx");
  });
});
