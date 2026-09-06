import { createHash,randomUUID } from "node:crypto";
import { afterAll,beforeAll,describe,expect,it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { GenerationAttemptFence } from "../../server/context/ai-generation.ts";
import { captureAgentSubmission,type AgentSubmissionRepository } from "../../server/context/creative-agent-submission.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";
import { creativeAgentSubmissionCandidateMigration as candidate } from "../../server/storage/postgres/creative-agent-submission-candidate.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

// Registered at the end of the existing fixed AI suite; no extra PG database or test entry point.
export function registerCreativeAgentSubmissionContracts():void {
  const databaseUrl=process.env.TEST_DATABASE_URL;
  (databaseUrl?describe:describe.skip)("candidate Creative Agent durable submission contracts",()=>{
    let database:Database,repository:AgentSubmissionRepository;
    const owner="f6000000-0000-4000-8000-000000000001",otherOwner="f6000000-0000-4000-8000-000000000002",project="f6000000-0000-4000-8000-000000000003";
    const environment={AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://agent.example.test/api/v1",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false"};
    function transport(options:{loseReply?:boolean;taskId?:string;queryId?:string;baseUrl?:string;queryStatus?:"queued"|"processing"|"completed"|"failed"}={}) {
      const calls:{path:string;method:string;body:string|null}[]=[],externalId=options.taskId??randomUUID();
      const adapter=createAiEngineStagingAdapter({...environment,AI_ENGINE_BASE_URL:options.baseUrl??environment.AI_ENGINE_BASE_URL},async(url,init)=>{
        const path=new URL(String(url)).pathname;calls.push({path,method:init?.method??"GET",body:typeof init?.body==="string"?init.body:null});
        if(path.endsWith("manifest"))return new Response(JSON.stringify({contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false}));
        if(init?.method==="POST" && options.loseReply) throw new TypeError("synthetic lost create response");
        return new Response(JSON.stringify({task_id:init?.method==="POST"?externalId:options.queryId??externalId,status:init?.method==="POST"?"queued":options.queryStatus??"completed",result:{opaque:"synthetic"}}));
      });
      return {adapter,calls,externalId,posts:()=>calls.filter(call=>call.method==="POST")};
    }
    async function job(userId=owner):Promise<GenerationAttemptFence> {
      const id=randomUUID();
      await database.query(`insert into ai_generation_jobs(id,user_id,project_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,
        billing_price_version,estimated_credits,provider_invoked,attempt_count,max_attempts,lease_owner,lease_until,started_at)
        values($1::uuid,$2::uuid,$3::uuid,'product','processing','contract','contract-v1','live','synthetic candidate','{}'::jsonb,repeat('f',64),
        '2026-08-02-product-v1',1,false,1,3,'agent-contract-worker',now()+interval '5 minutes',now())`,[id,userId,project]);
      return {generationId:id,userId,attemptCount:1,workerId:"agent-contract-worker"};
    }
    const input=(key=randomUUID())=>({project_id:project,idempotency_key:key,creative:{text:"synthetic original",colors:["blue"]}});
    async function prepared() {
      const fence=await job(),wire=transport(),body=input(),command=captureAgentSubmission(wire.adapter.submissionScope!,owner,body);
      await repository.prepare(fence,command);
      return {fence,wire,body,command};
    }
    beforeAll(async()=>{
      database=createPostgresDatabase({connectionString:databaseUrl!});repository=createPostgresAgentSubmissionRepository(database);
      await applyPostgresMigrations(database,[...postgresSchemaMigrations,candidate]);
      await database.query("insert into profiles(id,display_name) values($1::uuid,'Synthetic Agent owner'),($2::uuid,'Other synthetic owner')",[owner,otherOwner]);
    });
    afterAll(async()=>{await database?.close();});

    it("applies and replays the candidate without changing the frozen runtime manifest",async()=>{
      expect(postgresSchemaMigrations).toHaveLength(93);
      expect(postgresSchemaMigrations.at(-1)?.id).toBe("0093_ai_generation_job_state_authority");
      await expect(applyPostgresMigrations(database,[...postgresSchemaMigrations,candidate])).resolves.toMatchObject({applied:[]});
      expect((await database.query<{checksum:string}>("select checksum from app_schema_migrations where id=$1",[candidate.id])).rows[0]?.checksum).toBe(candidate.checksum);
    });
    it("retains exact prepared bytes and fingerprint across a new database connection",async()=>{
      const {fence,command}=await prepared();
      const reconnected=createPostgresDatabase({connectionString:databaseUrl!});
      try {await expect(createPostgresAgentSubmissionRepository(reconnected).find(owner,fence.generationId)).resolves.toMatchObject({...command,state:"prepared",dispatchToken:null,taskId:null});}
      finally {await reconnected.close();}
    });
    it("allows only one outbound create across concurrent service instances",async()=>{
      const fence=await job(),wire=transport(),body=input();
      const results=await Promise.all(Array.from({length:8},()=>createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(database),wire.adapter).submit(fence,body)));
      expect(results.filter(result=>result.dispatched)).toHaveLength(1);expect(wire.posts()).toHaveLength(1);
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"bound",taskId:wire.externalId});
    });
    it("rejects changed bytes or keys for the same local task",async()=>{
      const {fence,wire,body}=await prepared();
      const service=createCreativeAgentSubmissionService(repository,wire.adapter);
      for(const changed of [{...body,creative:{text:"changed"}},{...body,idempotency_key:randomUUID()}]) await expect(service.submit(fence,changed)).rejects.toMatchObject({code:"AI_AGENT_COMMAND_CONFLICT"});
      expect(wire.posts()).toHaveLength(0);
    });
    it("prevents a scoped key from being reused for another local task or owner",async()=>{
      const {wire,body}=await prepared();
      const service=createCreativeAgentSubmissionService(repository,wire.adapter);
      for(const userId of [owner,otherOwner])await expect(service.submit(await job(userId),body)).rejects.toMatchObject({code:"AI_AGENT_BINDING_CONFLICT"});
      expect(wire.posts()).toHaveLength(0);
    });
    it("hides foreign submissions and refuses foreign job preparation",async()=>{
      const {fence,wire,body}=await prepared(),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      await expect(repository.find(otherOwner,fence.generationId)).resolves.toBeNull();
      await expect(service.recover(otherOwner,fence.generationId)).rejects.toMatchObject({statusCode:404});
      await expect(service.submit({...fence,userId:otherOwner},body)).rejects.toMatchObject({statusCode:404});expect(wire.calls).toHaveLength(0);
    });
    it("rejects project or fingerprint substitution before dispatch",async()=>{
      const fence=await job(),wire=transport(),command=captureAgentSubmission(wire.adapter.submissionScope!,owner,{...input(),project_id:randomUUID()});
      await expect(repository.prepare(fence,command)).rejects.toThrow();
      await expect(repository.prepare(fence,{...captureAgentSubmission(wire.adapter.submissionScope!,owner,input()),requestFingerprint:"0".repeat(64)})).rejects.toThrow();
      await expect(repository.find(owner,fence.generationId)).resolves.toBeNull();
    });
    it("requires the current worker, attempt and live lease before preparing",async()=>{
      const fence=await job(),wire=transport(),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      for(const wrong of [{...fence,workerId:"other-worker"},{...fence,attemptCount:2}])await expect(service.submit(wrong,input())).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      await database.query("update ai_generation_jobs set lease_until=now()-interval '1 minute' where id=$1::uuid",[fence.generationId]);
      await expect(service.submit(fence,input())).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});expect(wire.calls).toHaveLength(0);
    });
    it("checks lease authority again between prepare and dispatch claim",async()=>{
      const {fence,wire}=await prepared();
      await database.query("update ai_generation_jobs set lease_until=now()-interval '1 minute' where id=$1::uuid",[fence.generationId]);
      await expect(repository.claim(fence,wire.adapter.submissionScope!)).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"prepared"});
    });
    it("keeps a lost create response unknown across restart without another POST",async()=>{
      const fence=await job(),wire=transport({loseReply:true}),body=input();
      await expect(createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,body)).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN"});
      const reconnected=createPostgresDatabase({connectionString:databaseUrl!}),freshWire=transport({loseReply:true});
      try {
        const service=createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(reconnected),freshWire.adapter);
        await expect(service.submit(fence,body)).resolves.toMatchObject({dispatched:false,submission:{state:"outcome_unknown",taskId:null}});
        await expect(service.recover(owner,fence.generationId)).resolves.toMatchObject({task:null,submission:{state:"outcome_unknown"}});
        expect(freshWire.calls).toHaveLength(0);expect(wire.posts()).toHaveLength(1);
      } finally {await reconnected.close();}
    });
    it("does not redispatch after a crash following the durable dispatch marker",async()=>{
      const {fence,wire,body}=await prepared();await repository.claim(fence,wire.adapter.submissionScope!);
      const service=createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(database),wire.adapter);
      await expect(service.submit(fence,body)).resolves.toMatchObject({dispatched:false,submission:{state:"dispatching"}});
      await expect(service.recover(owner,fence.generationId)).resolves.toMatchObject({task:null});expect(wire.calls).toHaveLength(0);
    });
    it("accepts a late receipt with its original token and makes exact binding replay read-only",async()=>{
      const {fence,wire}=await prepared(),claim=await repository.claim(fence,wire.adapter.submissionScope!);
      await repository.markUnknown(owner,fence.generationId,claim.dispatchToken!);
      const bound=await repository.bind(owner,fence.generationId,claim.dispatchToken!,wire.externalId);
      await expect(repository.bind(owner,fence.generationId,claim.dispatchToken!,wire.externalId)).resolves.toEqual(bound);
      await expect(repository.markUnknown(owner,fence.generationId,claim.dispatchToken!)).resolves.toEqual(bound);
      const reconnected=createPostgresDatabase({connectionString:databaseUrl!}),freshWire=transport({taskId:wire.externalId});
      try {
        await expect(createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(reconnected),freshWire.adapter).recover(owner,fence.generationId)).resolves.toMatchObject({task:{taskId:wire.externalId,status:"completed"}});
        expect(freshWire.posts()).toHaveLength(0);expect(freshWire.calls.map(call=>call.path)).toEqual(["/api/v1/mobile-contract/manifest",`/api/v1/tasks/${wire.externalId}`]);
      } finally {await reconnected.close();}
    });
    it("rejects stale or unrelated receipt tokens without changing the original marker",async()=>{
      const {fence,wire}=await prepared(),claim=await repository.claim(fence,wire.adapter.submissionScope!);
      await expect(repository.bind(owner,fence.generationId,randomUUID(),wire.externalId)).rejects.toMatchObject({code:"AI_AGENT_DISPATCH_CONFLICT"});
      await expect(repository.markUnknown(owner,fence.generationId,randomUUID())).rejects.toMatchObject({code:"AI_AGENT_DISPATCH_CONFLICT"});
      await expect(repository.find(owner,fence.generationId)).resolves.toEqual(claim.submission);
    });
    it("cannot bind the same external task to two local generations",async()=>{
      const first=await prepared(),second=await prepared(),a=await repository.claim(first.fence,first.wire.adapter.submissionScope!),b=await repository.claim(second.fence,second.wire.adapter.submissionScope!);
      await repository.bind(owner,first.fence.generationId,a.dispatchToken!,first.wire.externalId);
      await expect(repository.bind(owner,second.fence.generationId,b.dispatchToken!,first.wire.externalId)).rejects.toMatchObject({code:"AI_AGENT_BINDING_CONFLICT"});
      await expect(repository.find(owner,second.fence.generationId)).resolves.toMatchObject({state:"dispatching",taskId:null});
    });
    it("protects bound identity, command bytes, token and deletion at the database boundary",async()=>{
      const {fence,wire}=await prepared(),claim=await repository.claim(fence,wire.adapter.submissionScope!);
      await repository.bind(owner,fence.generationId,claim.dispatchToken!,wire.externalId);
      for(const assignment of ["request_body='{}'","idempotency_key='f6100000-0000-4000-8000-000000000001'","dispatch_token='f6100000-0000-4000-8000-000000000002'","state='prepared'","task_id='f6100000-0000-4000-8000-000000000003'"])
        await expect(database.query(`update ai_agent_submissions set ${assignment} where generation_id=$1::uuid`,[fence.generationId])).rejects.toThrow(/AI_AGENT_/u);
      await expect(database.query("delete from ai_agent_submissions where generation_id=$1::uuid",[fence.generationId])).rejects.toThrow(/AI_AGENT_SUBMISSION_IMMUTABLE/u);
    });
    it("refuses to read or dispatch an old submission against a changed endpoint scope",async()=>{
      const {fence,body}=await prepared(),wire=transport({baseUrl:"https://different.example.test/api/v1"}),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      await expect(service.recover(owner,fence.generationId)).rejects.toMatchObject({code:"AI_AGENT_SCOPE_CONFLICT"});
      await expect(service.submit(fence,body)).rejects.toMatchObject({code:"AI_AGENT_COMMAND_CONFLICT"});expect(wire.calls).toHaveLength(0);
    });
    it("rejects another queried task and never settles local generation or credits",async()=>{
      const {fence,wire}=await prepared(),claim=await repository.claim(fence,wire.adapter.submissionScope!);
      await repository.bind(owner,fence.generationId,claim.dispatchToken!,wire.externalId);
      const wrong=transport({queryId:randomUUID()});
      await expect(createCreativeAgentSubmissionService(repository,wrong.adapter).recover(owner,fence.generationId)).rejects.toMatchObject({code:"AI_ENGINE_INVALID_RESPONSE"});
      expect((await database.query<{status:string;provider_invoked:boolean}>("select status,provider_invoked from ai_generation_jobs where id=$1::uuid",[fence.generationId])).rows[0]).toEqual({status:"processing",provider_invoked:false});
    });
    it("marks uncertainty when the external create succeeds but binding persistence fails",async()=>{
      const fence=await job(),wire=transport(),body=input();
      const broken:AgentSubmissionRepository={...repository,async bind(){throw new Error("synthetic persistence failure");}};
      await expect(createCreativeAgentSubmissionService(broken,wire.adapter).submit(fence,body)).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN"});
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"outcome_unknown",taskId:null});expect(wire.posts()).toHaveLength(1);
    });
    it("retains the dispatch marker and surfaces failure when recording uncertainty also fails",async()=>{
      const fence=await job(),wire=transport({loseReply:true}),body=input();
      const failure=new Error("synthetic uncertainty persistence failure"),broken:AgentSubmissionRepository={...repository,async markUnknown(){throw failure;}};
      await expect(createCreativeAgentSubmissionService(broken,wire.adapter).submit(fence,body)).rejects.toBe(failure);
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"dispatching",taskId:null});
      await expect(createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,body)).resolves.toMatchObject({dispatched:false});expect(wire.posts()).toHaveLength(1);
    });
    it("rolls back a prepared insert before any external call when its transaction fails",async()=>{
      const fence=await job(),wire=transport();
      const failing:Database={query:database.query.bind(database),health:database.health.bind(database),close:database.close.bind(database),
        run:operation=>database.run(async tx=>{await operation(tx);throw new Error("synthetic transaction rollback");})};
      await expect(createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(failing),wire.adapter).submit(fence,input())).rejects.toThrow("synthetic transaction rollback");
      await expect(repository.find(owner,fence.generationId)).resolves.toBeNull();expect(wire.calls).toHaveLength(0);
    });
    it("does not allow SQL NULL semantics to admit missing command identity",async()=>{
      const fence=await job(),wire=transport(),body=JSON.stringify({creative:{text:"missing owner"}}),hash=createHash("sha256").update(body).digest("hex");
      await expect(database.query("insert into ai_agent_submissions(generation_id,user_id,project_id,scope_hash,idempotency_key,request_body,request_fingerprint,state) values($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,'prepared')",[fence.generationId,owner,project,wire.adapter.submissionScope,randomUUID(),body,hash])).rejects.toThrow();
      await expect(repository.find(owner,fence.generationId)).resolves.toBeNull();
    });
    it("retains a late external ID after lease expiry without reviving or completing its local job",async()=>{
      const {fence,wire}=await prepared(),claim=await repository.claim(fence,wire.adapter.submissionScope!);
      await database.query("update ai_generation_jobs set lease_until=now()-interval '1 minute' where id=$1::uuid",[fence.generationId]);
      await expect(repository.bind(owner,fence.generationId,claim.dispatchToken!,wire.externalId)).resolves.toMatchObject({state:"bound"});
      expect((await database.query<{expired:boolean;status:string}>("select lease_until<now() as expired,status from ai_generation_jobs where id=$1::uuid",[fence.generationId])).rows[0]).toEqual({expired:true,status:"processing"});
    });
    it("observes the bound original task through a new connection without completing or settling it",async()=>{
      const {fence,wire,body}=await prepared();
      await createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,body);
      const before=await repository.find(owner,fence.generationId);
      const snapshot=async()=>({
        job:(await database.query("select * from ai_generation_jobs where id=$1::uuid",[fence.generationId])).rows,
        reservations:(await database.query("select * from ai_credit_reservations where generation_id=$1::uuid",[fence.generationId])).rows,
        costs:(await database.query("select * from ai_generation_cost_events where generation_id=$1::uuid",[fence.generationId])).rows,
        account:(await database.query("select * from ai_credit_accounts where user_id=$1::uuid",[owner])).rows,
      });
      const state=await snapshot(),reconnected=createPostgresDatabase({connectionString:databaseUrl!}),fresh=transport({taskId:wire.externalId});
      try {
        const service=createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(reconnected),fresh.adapter);
        await expect(service.observe(owner,fence.generationId)).resolves.toMatchObject({reason:"terminal_observed",readCount:1,observation:{submission:before,task:{taskId:wire.externalId,status:"completed"}}});
        expect(fresh.calls.map(call=>[call.method,call.path])).toEqual([["GET","/api/v1/mobile-contract/manifest"],["GET",`/api/v1/tasks/${wire.externalId}`]]);
      }finally{await reconnected.close();}
      expect(await snapshot()).toEqual(state);await expect(repository.find(owner,fence.generationId)).resolves.toEqual(before);
    });
    it("observes persisted unknown submission without an upstream call or state change",async()=>{
      const fence=await job(),wire=transport({loseReply:true});
      await expect(createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,input())).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN"});
      const before=await repository.find(owner,fence.generationId),reconnected=createPostgresDatabase({connectionString:databaseUrl!}),fresh=transport();
      try {
        const service=createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(reconnected),fresh.adapter);
        await expect(service.observe(owner,fence.generationId)).resolves.toMatchObject({reason:"submission_unknown",readCount:1,observation:{submission:before,task:null}});
        expect(fresh.calls).toHaveLength(0);
      }finally{await reconnected.close();}
      await expect(repository.find(owner,fence.generationId)).resolves.toEqual(before);
    });
    it("does not allow an observer to read another owner's bound task",async()=>{
      const {fence,wire,body}=await prepared();await createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,body);
      const fresh=transport({taskId:wire.externalId});
      await expect(createCreativeAgentSubmissionService(repository,fresh.adapter).observe(otherOwner,fence.generationId)).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_NOT_FOUND",statusCode:404});
      expect(fresh.calls).toHaveLength(0);
    });
    it("limits repeated original-task reads without creating or rewriting a submission",async()=>{
      const {fence,wire,body}=await prepared();await createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,body);
      const before=await repository.find(owner,fence.generationId),fresh=transport({taskId:wire.externalId,queryStatus:"processing"});
      await expect(createCreativeAgentSubmissionService(repository,fresh.adapter).observe(owner,fence.generationId,{maxReads:3,intervalMs:1})).resolves.toMatchObject({reason:"read_limit",readCount:3,observation:{task:{status:"processing"}}});
      expect(fresh.calls.filter(call=>call.path.endsWith(wire.externalId))).toHaveLength(3);expect(fresh.posts()).toHaveLength(0);
      await expect(repository.find(owner,fence.generationId)).resolves.toEqual(before);
    });
  });
}
