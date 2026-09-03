import { describe,expect,it,vi } from "vitest";

import { assertAiGenerationJobAuthority,type GenerationJob } from "../../server/context/ai-generation.ts";
import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const queued:GenerationJob={id:"a6000000-0000-4000-8000-000000000006",user_id:"a1000000-0000-4000-8000-000000000001",project_id:null,kind:"product",status:"queued",provider:"contract",model:"contract-v1",mode:"live",prompt:"private",input:{},input_fingerprint:"a".repeat(64),billing_price_version:"price-v1",estimated_credits:4,provider_invoked:false,attempt_count:0,max_attempts:3,available_at:"2026-09-04T00:00:00.000Z",lease_owner:null,lease_until:null,image_url:null,storage_path:null,error_code:null,error_message:null,retryable:true,cancel_requested_at:null,started_at:null,completed_at:null,created_at:"2026-09-04T00:00:00.000Z",updated_at:"2026-09-04T00:00:00.000Z"};

describe("AI generation job state authority",()=>{
  it("accepts coherent states and fails closed on contradictory results",()=>{
    expect(assertAiGenerationJobAuthority(queued)).toBe(queued);
    expect(()=>assertAiGenerationJobAuthority({...queued,status:"completed",image_url:null,retryable:false,completed_at:"2026-09-04T00:01:00.000Z"})).toThrow(expect.objectContaining({code:"AI_GENERATION_AUTHORITY_INVALID"}));
    expect(()=>assertAiGenerationJobAuthority({...queued,status:"failed",image_url:"https://private.test/stale.webp",error_code:"UPSTREAM_FAILURE",error_message:"private",completed_at:"2026-09-04T00:01:00.000Z"})).toThrow(expect.objectContaining({code:"AI_GENERATION_AUTHORITY_INVALID"}));
    expect(()=>assertAiGenerationJobAuthority({...queued,status:"cancelled",retryable:false,cancel_requested_at:"2026-09-04T00:00:30.000Z",completed_at:"2026-09-04T00:01:00.000Z",error_code:"UPSTREAM_FAILURE",error_message:"private"})).not.toThrow();
  });

  it("installs a fail-closed database state-shape constraint",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0093_ai_generation_job_state_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("AI_GENERATION_JOB_STATE_BACKFILL_INVALID");
    expect(sql).toContain("ai_generation_job_state_authority");
    expect(sql).toContain("status='completed'");
    expect(sql).toContain("status='failed'");
    expect(sql).toContain("status='cancelled'");
  });
});
