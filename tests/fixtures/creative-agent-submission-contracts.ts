import { createHash,randomUUID } from "node:crypto";
import { afterAll,beforeAll,describe,expect,it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { GenerationAttemptFence } from "../../server/context/ai-generation.ts";
import { captureAgentSubmission,type AgentSubmissionRepository } from "../../server/context/creative-agent-submission.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { creativeAgentSubmissionCandidateMigration as candidate } from "../../server/storage/postgres/creative-agent-submission-candidate.ts";
import { creativeAgentObservationCandidateMigration as observationCandidate } from "../../server/storage/postgres/creative-agent-observation-candidate.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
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
    async function afterJobLock<T>(fence:GenerationAttemptFence,expire:boolean,operation:(peer:AgentSubmissionRepository)=>Promise<T>) {
      const applicationName=`agent-lock-${randomUUID()}`,peer=createPostgresDatabase({connectionString:databaseUrl!,applicationName,maxConnections:1});
      let pending:Promise<{value:T;error?:never}|{error:unknown;value?:never}>|undefined;
      try {
        await peer.query("set lock_timeout='5s'");
        await database.query("update ai_generation_jobs set lease_until=clock_timestamp()+interval '2 seconds' where id=$1::uuid",[fence.generationId]);
        await database.run(async tx=>{
          await tx.query("select id from ai_generation_jobs where id=$1::uuid for update",[fence.generationId]);
          pending=operation(createPostgresAgentSubmissionRepository(peer)).then(value=>({value}),error=>({error}));
          let blocked=false;
          for(let attempt=0;attempt<150;attempt++){
            const waiting=(await database.query<{started_live:boolean}>(`select a.query_start<j.lease_until as started_live
              from pg_stat_activity a join ai_generation_jobs j on j.id=$2::uuid
              where a.application_name=$1 and a.wait_event_type='Lock' and cardinality(pg_blocking_pids(a.pid))>0`,[applicationName,fence.generationId])).rows[0];
            if(waiting){expect(waiting.started_live).toBe(true);blocked=true;break;}
            await new Promise(resolve=>setTimeout(resolve,10));
          }
          expect(blocked).toBe(true);
          if(expire)await tx.query("select pg_sleep(greatest(0,extract(epoch from lease_until-clock_timestamp()))::double precision+0.05) from ai_generation_jobs where id=$1::uuid",[fence.generationId]);
        });
        if(!pending)throw new Error("Agent lock operation did not start");
        return await pending;
      } finally {await pending;await peer.close();}
    }
    beforeAll(async()=>{
      database=createPostgresDatabase({connectionString:databaseUrl!});repository=createPostgresAgentSubmissionRepository(database);
      await applyPostgresMigrations(database,[...postgresSchemaMigrations,candidate,observationCandidate]);
      await database.query("insert into profiles(id,display_name) values($1::uuid,'Synthetic Agent owner'),($2::uuid,'Other synthetic owner')",[owner,otherOwner]);
    });
    afterAll(async()=>{await database?.close();});

    it("applies and replays the candidate without changing the frozen runtime manifest",async()=>{
      expect(postgresSchemaMigrations).toHaveLength(93);
      expect(postgresSchemaMigrations.at(-1)?.id).toBe("0093_ai_generation_job_state_authority");
      await expect(applyPostgresMigrations(database,[...postgresSchemaMigrations,candidate,observationCandidate])).resolves.toMatchObject({applied:[]});
      expect((await database.query<{checksum:string}>("select checksum from app_schema_migrations where id=$1",[candidate.id])).rows[0]?.checksum).toBe(candidate.checksum);
      expect((await database.query<{checksum:string}>("select checksum from app_schema_migrations where id=$1",[observationCandidate.id])).rows[0]?.checksum).toBe(observationCandidate.checksum);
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
    it("rejects first preparation when a live lease expires while waiting for the job lock",async()=>{
      const fence=await job(),wire=transport(),body=input();
      const result=await afterJobLock(fence,true,peer=>createCreativeAgentSubmissionService(peer,wire.adapter).submit(fence,body));
      expect(result.error).toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      await expect(repository.find(owner,fence.generationId)).resolves.toBeNull();expect(wire.calls).toHaveLength(0);
    },15000);
    it("rejects original preparation replay after expiry during job lock contention",async()=>{
      const {fence,command}=await prepared(),before=await repository.find(owner,fence.generationId);
      const result=await afterJobLock(fence,true,peer=>peer.prepare(fence,command));
      expect(result.error).toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      await expect(repository.find(owner,fence.generationId)).resolves.toEqual(before);
    },15000);
    it("maps lease expiry during claim lock contention before attempting the dispatch transition",async()=>{
      const {fence,command}=await prepared(),before=await repository.find(owner,fence.generationId);
      const result=await afterJobLock(fence,true,peer=>peer.claim(fence,command.scopeHash));
      expect(result.error).toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      await expect(repository.find(owner,fence.generationId)).resolves.toEqual(before);
    },15000);
    it("still grants one dispatch when the contended job lock is released with a live lease",async()=>{
      const {fence,command}=await prepared();
      const result=await afterJobLock(fence,false,peer=>peer.claim(fence,command.scopeHash));
      expect(result.error).toBeUndefined();expect(result.value?.dispatchToken).toEqual(expect.any(String));
      expect(result.value?.submission.state).toBe("dispatching");
      await expect(repository.claim(fence,command.scopeHash)).resolves.toMatchObject({dispatchToken:null});
    },15000);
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
      const error=await createCreativeAgentSubmissionService(broken,wire.adapter).submit(fence,body).catch((value:unknown)=>value);
      expect(error).toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",statusCode:503,recoveryWriteFailed:true});
      expect(((error as Error).cause as AggregateError).errors[1]).toBe(failure);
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
    function rollingBackAgentRepository(failure:Error):AgentSubmissionRepository{
      const rollback:Database={query:database.query.bind(database),health:database.health.bind(database),close:database.close.bind(database),
        run:operation=>database.run(async tx=>{await operation(tx);throw failure;})};
      return createPostgresAgentSubmissionRepository(rollback);
    }
    it("keeps dispatch uncertainty and prevents resending after the recovery write actually rolls back",async()=>{
      const fence=await job(),wire=transport({loseReply:true}),body=input(),failure=new Error("synthetic recovery rollback");
      const rollback=rollingBackAgentRepository(failure),broken:AgentSubmissionRepository={...repository,markUnknown:rollback.markUnknown};
      const error=await createCreativeAgentSubmissionService(broken,wire.adapter).submit(fence,body).catch((value:unknown)=>value);
      expect(error).toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",recoveryWriteFailed:true});
      expect(((error as Error).cause as AggregateError).errors).toEqual([expect.objectContaining({code:"AI_ENGINE_UNAVAILABLE"}),failure]);
      const saved=await repository.find(owner,fence.generationId);expect(saved).toMatchObject({state:"dispatching",taskId:null,dispatchToken:expect.any(String)});
      const fresh=createPostgresDatabase({connectionString:databaseUrl!}),freshWire=transport();
      try{
        const service=createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),freshWire.adapter);
        await expect(service.submit(fence,body)).resolves.toMatchObject({dispatched:false,submission:saved});
        await expect(service.recover(owner,fence.generationId)).resolves.toMatchObject({submission:saved,task:null});expect(freshWire.calls).toHaveLength(0);
      }finally{await fresh.close();}
      expect(wire.posts()).toHaveLength(1);
    });
    it("retains both transaction rollback causes and can later bind only the original dispatch receipt",async()=>{
      const fence=await job(),wire=transport(),body=input(),bindFailure=new Error("synthetic bind rollback"),recoveryFailure=new Error("synthetic unknown rollback");
      const broken:AgentSubmissionRepository={...repository,bind:rollingBackAgentRepository(bindFailure).bind,markUnknown:rollingBackAgentRepository(recoveryFailure).markUnknown};
      const error=await createCreativeAgentSubmissionService(broken,wire.adapter).submit(fence,body).catch((value:unknown)=>value);
      expect(error).toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",recoveryWriteFailed:true});expect(((error as Error).cause as AggregateError).errors).toEqual([bindFailure,recoveryFailure]);
      const saved=await repository.find(owner,fence.generationId);expect(saved).toMatchObject({state:"dispatching",taskId:null});
      await expect(repository.bind(owner,fence.generationId,randomUUID(),wire.externalId)).rejects.toMatchObject({code:"AI_AGENT_DISPATCH_CONFLICT"});
      await expect(repository.bind(owner,fence.generationId,saved!.dispatchToken!,wire.externalId)).resolves.toMatchObject({state:"bound",taskId:wire.externalId});
      await expect(createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,body)).resolves.toMatchObject({dispatched:false});expect(wire.posts()).toHaveLength(1);
    });
    it("does not downgrade a committed binding when only its acknowledgement was lost",async()=>{
      const fence=await job(),wire=transport(),body=input(),failure=new Error("synthetic lost bind acknowledgement");
      const broken:AgentSubmissionRepository={...repository,async bind(...args){await repository.bind(...args);throw failure;}};
      await expect(createCreativeAgentSubmissionService(broken,wire.adapter).submit(fence,body)).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",recoveryWriteFailed:false,cause:failure});
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"bound",taskId:wire.externalId});
      const service=createCreativeAgentSubmissionService(repository,wire.adapter);
      await expect(service.recover(owner,fence.generationId)).resolves.toMatchObject({task:{taskId:wire.externalId,status:"completed"}});
      await expect(service.submit(fence,body)).resolves.toMatchObject({dispatched:false});expect(wire.posts()).toHaveLength(1);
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
    async function boundObservation(){
      const data=await prepared();await createCreativeAgentSubmissionService(repository,data.wire.adapter).submit(data.fence,data.body);
      const observation=(status:CreativeAgentTask["status"]):CreativeAgentTask=>({taskId:data.wire.externalId,status,providerStatus:status,result:{opaque:"not stored"},error:null,createdAt:null,updatedAt:null});
      return {...data,observation,record:(status:CreativeAgentTask["status"])=>repository.recordObservation(data.fence,data.wire.adapter.submissionScope!,observation(status))};
    }
    it("persists external progress across a new connection without storing opaque artifacts or completing the job",async()=>{
      const {fence,wire}=await boundObservation(),before=(await database.query("select * from ai_generation_jobs where id=$1::uuid",[fence.generationId])).rows;
      const result=await createCreativeAgentSubmissionService(repository,wire.adapter).observeAttempt(fence);
      expect(result.recorded).toMatchObject({status:"completed",version:1,taskId:wire.externalId,attemptCount:1,workerId:fence.workerId});
      const fresh=createPostgresDatabase({connectionString:databaseUrl!});
      try{await expect(createPostgresAgentSubmissionRepository(fresh).findObservation(owner,fence.generationId)).resolves.toEqual(result.recorded);}finally{await fresh.close();}
      expect((await database.query("select * from ai_generation_jobs where id=$1::uuid",[fence.generationId])).rows).toEqual(before);
      const stored=(await database.query("select * from ai_agent_observations where generation_id=$1::uuid",[fence.generationId])).rows[0];
      expect(Object.keys(stored!).sort()).toEqual(["generation_id","user_id","scope_hash","task_id","status","attempt_count","worker_id","version","created_at","observed_at"].sort());
    });
    it("advances progress once and makes identical same-attempt observations read-only",async()=>{
      const data=await boundObservation(),first=await data.record("queued");expect(first.version).toBe(1);
      await expect(data.record("queued")).resolves.toEqual(first);
      const next=await data.record("processing");expect(next.version).toBe(2);
      const terminal=await data.record("completed");expect(terminal.version).toBe(3);expect(terminal.createdAt).toBe(first.createdAt);
      await expect(data.record("completed")).resolves.toEqual(terminal);
    });
    it("serializes concurrent equal observations without duplicate revisions",async()=>{
      const data=await boundObservation();
      const results=await Promise.all(Array.from({length:8},()=>data.record("processing")));
      expect(results.every(row=>row.version===1)).toBe(true);expect(new Set(results.map(row=>row.observedAt)).size).toBe(1);
    });
    it("rejects persisted regression and contradictory terminal states",async()=>{
      const data=await boundObservation();await data.record("processing");
      await expect(data.record("queued")).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});
      const terminal=await data.record("completed");
      for(const status of ["queued","processing","failed"] as const)await expect(data.record(status)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(terminal);
    });
    it("rejects wrong worker, attempt and expired lease including identical status replay",async()=>{
      const data=await boundObservation(),first=await data.record("queued"),scope=data.wire.adapter.submissionScope!;
      for(const changed of [{...data.fence,workerId:"foreign-worker"},{...data.fence,attemptCount:2}])await expect(repository.recordObservation(changed,scope,data.observation("processing"))).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      await database.query("update ai_generation_jobs set lease_until=now()-interval '1 minute' where id=$1::uuid",[data.fence.generationId]);
      await expect(data.record("queued")).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(first);
    });
    it("allows a new current attempt to retain the same task but rejects the old worker",async()=>{
      const data=await boundObservation(),first=await data.record("processing");
      await database.query("update ai_generation_jobs set attempt_count=2,lease_owner='next-agent-worker',lease_until=now()+interval '5 minutes' where id=$1::uuid",[data.fence.generationId]);
      const next=await repository.recordObservation({...data.fence,attemptCount:2,workerId:"next-agent-worker"},data.wire.adapter.submissionScope!,data.observation("processing"));
      expect(next).toMatchObject({version:2,taskId:first.taskId,status:first.status,attemptCount:2,workerId:"next-agent-worker"});
      await expect(data.record("completed")).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
    });
    it("hides another owner's observation and rejects substituted owner, scope or task ID",async()=>{
      const data=await boundObservation();await data.record("queued");
      await expect(repository.findObservation(otherOwner,data.fence.generationId)).resolves.toBeNull();
      await expect(repository.recordObservation({...data.fence,userId:otherOwner},data.wire.adapter.submissionScope!,data.observation("queued"))).rejects.toMatchObject({statusCode:404});
      await expect(repository.recordObservation(data.fence,"f".repeat(64),data.observation("queued"))).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_IDENTITY_CONFLICT"});
      await expect(repository.recordObservation(data.fence,data.wire.adapter.submissionScope!,{...data.observation("queued"),taskId:randomUUID()})).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_IDENTITY_CONFLICT"});
    });
    it("does not record an unbound submission",async()=>{
      const {fence,wire}=await prepared();
      const result=await createCreativeAgentSubmissionService(repository,wire.adapter).observeAttempt(fence);
      expect(result.recorded).toBeNull();expect(wire.calls).toHaveLength(0);
      await expect(repository.findObservation(owner,fence.generationId)).resolves.toBeNull();
    });
    it("keeps database guards effective for direct SQL regression, identity mutation, version bypass and deletion",async()=>{
      const data=await boundObservation(),record=await data.record("processing");
      for(const assignment of ["status='queued',version=version+1","version=version+2","task_id='f6100000-0000-4000-8000-000000000003',version=version+1","created_at=now()-interval '1 day',version=version+1","worker_id='wrong',version=version+1"])
        await expect(database.query(`update ai_agent_observations set ${assignment} where generation_id=$1::uuid`,[data.fence.generationId])).rejects.toThrow(/AI_AGENT_OBSERVATION_/u);
      await expect(database.query("delete from ai_agent_observations where generation_id=$1::uuid",[data.fence.generationId])).rejects.toThrow(/AI_AGENT_OBSERVATION_IMMUTABLE/u);
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(record);
    });
    it("rolls back an observation write when the enclosing transaction fails",async()=>{
      const data=await boundObservation();
      const failing:Database={query:database.query.bind(database),health:database.health.bind(database),close:database.close.bind(database),run:operation=>database.run(async tx=>{await operation(tx);throw new Error("synthetic observation rollback");})};
      await expect(createPostgresAgentSubmissionRepository(failing).recordObservation(data.fence,data.wire.adapter.submissionScope!,data.observation("completed"))).rejects.toThrow("synthetic observation rollback");
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toBeNull();
    });
    it("captures fence, scope and normalized status before transaction awaits and never reads opaque artifacts",async()=>{
      const data=await boundObservation(),mutableFence={...data.fence},mutableTask={...data.observation("processing")};
      Object.defineProperty(mutableTask,"result",{get(){throw new Error("opaque artifact must not be read");}});
      const pending=repository.recordObservation(mutableFence,data.wire.adapter.submissionScope!,mutableTask);
      mutableFence.workerId="changed";mutableFence.attemptCount=2;mutableTask.status="failed";mutableTask.taskId=randomUUID();
      await expect(pending).resolves.toMatchObject({status:"processing",taskId:data.wire.externalId,attemptCount:1,workerId:data.fence.workerId});
    });
    it("rejects stale worker attempts before any upstream call and preserves owner-only recovery",async()=>{
      const data=await boundObservation(),saved=await data.record("processing"),wire=transport({taskId:data.wire.externalId}),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      for(const fence of [{...data.fence,workerId:"old-worker"},{...data.fence,attemptCount:2},{...data.fence,userId:otherOwner}])await expect(service.observeAttempt(fence)).rejects.toThrow();
      await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 minute' where id=$1::uuid",[data.fence.generationId]);
      await expect(service.observeAttempt(data.fence)).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});expect(wire.calls).toHaveLength(0);
      await expect(service.recover(owner,data.fence.generationId)).resolves.toMatchObject({task:{taskId:data.wire.externalId,status:"completed"}});expect(wire.posts()).toHaveLength(0);
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);
    });
    it("rejects an attempt expiring while its precheck waits for the job lock without issuing a GET",async()=>{
      const data=await boundObservation(),saved=await data.record("processing"),wire=transport({taskId:data.wire.externalId});
      const result=await afterJobLock(data.fence,true,peer=>createCreativeAgentSubmissionService(peer,wire.adapter).observeAttempt(data.fence));
      expect(result.error).toMatchObject({code:"AI_AGENT_LEASE_INVALID"});expect(wire.calls).toHaveLength(0);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);
    },15000);
    it("still rejects a queried result when a new worker takes over after the precheck",async()=>{
      const data=await boundObservation(),saved=await data.record("processing");let queries=0;
      const port={...data.wire.adapter,async task(){queries++;await database.query("update ai_generation_jobs set attempt_count=2,lease_owner='replacement-worker',lease_until=clock_timestamp()+interval '5 minutes' where id=$1::uuid",[data.fence.generationId]);return data.observation("completed");}};
      await expect(createCreativeAgentSubmissionService(repository,port).observeAttempt(data.fence)).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});expect(queries).toBe(1);
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);
      await expect(repository.recordObservation({...data.fence,attemptCount:2,workerId:"replacement-worker"},data.wire.adapter.submissionScope!,data.observation("completed"))).resolves.toMatchObject({status:"completed",version:2,attemptCount:2,workerId:"replacement-worker"});
    });
    it("rejects a late queried result if its lease expires before persistence",async()=>{
      const data=await boundObservation();
      const port={submissionScope:data.wire.adapter.submissionScope,preflightSubmission:data.wire.adapter.preflightSubmission,createTask:data.wire.adapter.createTask,async task(){await database.query("update ai_generation_jobs set lease_until=now()-interval '1 minute' where id=$1::uuid",[data.fence.generationId]);return data.observation("completed");}};
      await expect(createCreativeAgentSubmissionService(repository,port).observeAttempt(data.fence)).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toBeNull();
    });
    it("rejects live regression against a terminal checkpoint after creating a fresh service and database connection",async()=>{
      const data=await boundObservation(),saved=await data.record("completed"),fresh=createPostgresDatabase({connectionString:databaseUrl!}),wire=transport({taskId:data.wire.externalId,queryStatus:"processing"});
      try{
        const service=createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),wire.adapter);
        await expect(service.recover(owner,data.fence.generationId)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});
        expect(wire.posts()).toHaveLength(0);
      }finally{await fresh.close();}
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);
    });
    it("returns a labelled persisted checkpoint through a new connection without contacting an unavailable upstream",async()=>{
      const data=await boundObservation(),saved=await data.record("processing"),fresh=createPostgresDatabase({connectionString:databaseUrl!});let queries=0;
      const port={submissionScope:data.wire.adapter.submissionScope,preflightSubmission:data.wire.adapter.preflightSubmission,createTask:data.wire.adapter.createTask,async task():Promise<CreativeAgentTask>{queries++;throw new Error("synthetic upstream outage");}};
      try{
        const checkpoint=await createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),port).checkpoint(owner,data.fence.generationId);
        expect(checkpoint).toMatchObject({source:"persisted_observation",recorded:saved});expect(queries).toBe(0);
      }finally{await fresh.close();}
    });
    it("rejects a response overtaken by a durable progress write while the GET was pending",async()=>{
      const data=await boundObservation();await data.record("queued");
      const port={submissionScope:data.wire.adapter.submissionScope,preflightSubmission:data.wire.adapter.preflightSubmission,createTask:data.wire.adapter.createTask,async task(){await data.record("completed");return data.observation("processing");}};
      await expect(createCreativeAgentSubmissionService(repository,port).recover(owner,data.fence.generationId)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toMatchObject({status:"completed",version:2});
    });
    it("returns live progress ahead of its checkpoint without implicitly recording or completing it",async()=>{
      const data=await boundObservation(),saved=await data.record("queued"),before=(await database.query("select * from ai_generation_jobs where id=$1::uuid",[data.fence.generationId])).rows;
      await expect(createCreativeAgentSubmissionService(repository,data.wire.adapter).recover(owner,data.fence.generationId)).resolves.toMatchObject({task:{status:"completed"}});
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);
      expect((await database.query("select * from ai_generation_jobs where id=$1::uuid",[data.fence.generationId])).rows).toEqual(before);
    });
    it("keeps contradictory live success separate from a persisted failed observation",async()=>{
      const data=await boundObservation(),saved=await data.record("failed"),service=createCreativeAgentSubmissionService(repository,data.wire.adapter);
      await expect(service.recover(owner,data.fence.generationId)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});
      await expect(service.checkpoint(owner,data.fence.generationId)).resolves.toMatchObject({source:"persisted_observation",recorded:saved});
    });
    it("hides foreign checkpoints and rejects reading a saved record under a different endpoint scope",async()=>{
      const data=await boundObservation();await data.record("processing");
      const wire=transport({taskId:data.wire.externalId}),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      await expect(service.checkpoint(otherOwner,data.fence.generationId)).rejects.toMatchObject({statusCode:404});expect(wire.calls).toHaveLength(0);
      const changed=transport({baseUrl:"https://different.example.test/api/v1"});
      await expect(createCreativeAgentSubmissionService(repository,changed.adapter).checkpoint(owner,data.fence.generationId)).rejects.toMatchObject({code:"AI_AGENT_SCOPE_CONFLICT"});expect(changed.calls).toHaveLength(0);
    });
    it("uses durable progress as the floor of a newly started bounded observer",async()=>{
      const data=await boundObservation();await data.record("completed");
      const wire=transport({taskId:data.wire.externalId,queryStatus:"queued"});
      await expect(createCreativeAgentSubmissionService(repository,wire.adapter).observe(owner,data.fence.generationId)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});
      expect(wire.calls.filter(call=>call.path.endsWith(data.wire.externalId))).toHaveLength(1);expect(wire.posts()).toHaveLength(0);
    });
    async function bindingDuringRead(state:"prepared"|"dispatching"|"outcome_unknown",operation:(service:ReturnType<typeof createCreativeAgentSubmissionService>,data:Awaited<ReturnType<typeof prepared>>)=>Promise<void>,queryStatus:"completed"|"queued"="completed"){
      const data=await prepared();let token:string|null=null;
      if(state!=="prepared")token=(await repository.claim(data.fence,data.command.scopeHash)).dispatchToken;
      if(state==="outcome_unknown")await repository.markUnknown(owner,data.fence.generationId,token!);
      const fresh=createPostgresDatabase({connectionString:databaseUrl!}),peer=createPostgresAgentSubmissionRepository(fresh);
      const wire=transport({taskId:data.wire.externalId,queryStatus});let reads=0;
      const interleaved:AgentSubmissionRepository={...peer,async find(userId,generationId){
        const original=await peer.find(userId,generationId);
        if(++reads===1){
          if(!token)token=(await repository.claim(data.fence,data.command.scopeHash)).dispatchToken;
          await repository.bind(owner,data.fence.generationId,token!,wire.externalId);
          await repository.recordObservation(data.fence,data.command.scopeHash,{taskId:wire.externalId,status:"processing",providerStatus:"processing",result:null,error:null,createdAt:null,updatedAt:null});
        }
        return original;
      }};
      try{await operation(createCreativeAgentSubmissionService(interleaved,wire.adapter),{...data,wire});}
      finally{await fresh.close();}
    }
    it.each(["prepared","dispatching","outcome_unknown"] as const)("reconciles a real %s to bound commit between separate checkpoint reads",async state=>{
      await bindingDuringRead(state,async(service,data)=>{
        const result=await service.checkpoint(owner,data.fence.generationId);
        expect(result).toMatchObject({source:"persisted_observation",submission:{state:"bound",taskId:data.wire.externalId,...data.command},recorded:{status:"processing",version:1}});
        expect(data.wire.calls).toHaveLength(0);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(result.recorded);
      });
    });
    it("queries the newly bound original task across connections without resending or writing progress",async()=>{
      await bindingDuringRead("dispatching",async(service,data)=>{
        await expect(service.recover(owner,data.fence.generationId)).resolves.toMatchObject({submission:{state:"bound",...data.command},task:{taskId:data.wire.externalId,status:"completed"}});
        expect(data.wire.posts()).toHaveLength(0);expect(data.wire.calls.filter(call=>call.path.endsWith(data.wire.externalId))).toHaveLength(1);
        await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toMatchObject({status:"processing",version:1});
      });
    });
    it("uses the reconciled binding in a bounded observation window",async()=>{
      await bindingDuringRead("outcome_unknown",async(service,data)=>{
        await expect(service.observe(owner,data.fence.generationId)).resolves.toMatchObject({reason:"terminal_observed",readCount:1,observation:{task:{taskId:data.wire.externalId,status:"completed"}}});expect(data.wire.posts()).toHaveLength(0);
      });
    });
    it("records subsequent progress through the existing attempt fence after binding reconciliation",async()=>{
      await bindingDuringRead("prepared",async(service,data)=>{
        await expect(service.observeAttempt(data.fence)).resolves.toMatchObject({recorded:{status:"completed",version:2,taskId:data.wire.externalId,attemptCount:data.fence.attemptCount,workerId:data.fence.workerId}});expect(data.wire.posts()).toHaveLength(0);
      });
    });
    it("still rejects stale upstream progress after reconciling a concurrent bind",async()=>{
      await bindingDuringRead("dispatching",async(service,data)=>{
        await expect(service.recover(owner,data.fence.generationId)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});
        await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toMatchObject({status:"processing",version:1});expect(data.wire.posts()).toHaveLength(0);
      },"queued");
    });
    function stalledReadTransport(taskId:string){
      let ready!:()=>void,signal:AbortSignal|null|undefined,reads=0;const started=new Promise<void>(resolve=>{ready=resolve;}),calls:string[]=[];
      const adapter=createAiEngineStagingAdapter(environment,async(url,init)=>{
        calls.push(`${init?.method??"GET"} ${new URL(String(url)).pathname}`);
        if(String(url).endsWith("manifest"))return new Response(JSON.stringify({contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false}));
        if(++reads===1){signal=init?.signal;ready();return new Promise<Response>(()=>undefined);}
        return new Response(JSON.stringify({task_id:taskId,status:"completed"}));
      });
      return{adapter,started,calls,signal:()=>signal};
    }
    it("aborts the active task GET when its persisted observation window is cancelled",async()=>{
      const data=await boundObservation(),saved=await data.record("processing"),wire=stalledReadTransport(data.wire.externalId),controller=new AbortController();
      const service=createCreativeAgentSubmissionService(repository,wire.adapter),pending=service.observe(owner,data.fence.generationId,{signal:controller.signal});
      await wire.started;controller.abort();await expect(pending).resolves.toMatchObject({reason:"aborted",readCount:1,observation:null});
      expect(wire.signal()?.aborted).toBe(true);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);
      await expect(service.recover(owner,data.fence.generationId)).resolves.toMatchObject({task:{taskId:data.wire.externalId,status:"completed"}});
      expect(wire.calls).toEqual(["GET /api/v1/mobile-contract/manifest",`GET /api/v1/tasks/${data.wire.externalId}`,`GET /api/v1/tasks/${data.wire.externalId}`]);
    });
    it("aborts the active GET on the overall observation deadline without changing durable progress",async()=>{
      const data=await boundObservation(),saved=await data.record("processing"),wire=stalledReadTransport(data.wire.externalId);
      const pending=createCreativeAgentSubmissionService(repository,wire.adapter).observe(owner,data.fence.generationId,{timeoutMs:1000});
      await wire.started;await expect(pending).resolves.toMatchObject({reason:"deadline",readCount:1,observation:null});
      expect(wire.signal()?.aborted).toBe(true);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);expect(wire.calls).toHaveLength(2);
    });
    it("allows another recovery of the same persisted task to finish while a stalled caller is aborted",async()=>{
      const data=await boundObservation(),wire=stalledReadTransport(data.wire.externalId),controller=new AbortController(),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      const first=expect(service.recover(owner,data.fence.generationId,{signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});await wire.started;
      await expect(service.recover(owner,data.fence.generationId)).resolves.toMatchObject({task:{taskId:data.wire.externalId,status:"completed"}});
      controller.abort();await first;expect(wire.signal()?.aborted).toBe(true);expect(wire.calls).toHaveLength(3);
      await expect(repository.find(owner,data.fence.generationId)).resolves.toMatchObject({state:"bound",taskId:data.wire.externalId});await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toBeNull();
    });
    function delayedManifestTransport(taskId:string){
      let ready!:()=>void,release!:()=>void,signal:AbortSignal|null|undefined;
      const started=new Promise<void>(resolve=>{ready=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;}),calls:string[]=[];
      const adapter=createAiEngineStagingAdapter(environment,async(url,init)=>{
        calls.push(`${init?.method??"GET"} ${new URL(String(url)).pathname}`);
        if(String(url).endsWith("manifest")){signal=init?.signal;ready();await gate;return new Response(JSON.stringify({contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false}));}
        return new Response(JSON.stringify({task_id:taskId,status:"completed"}));
      });
      return{adapter,started,release,calls,signal:()=>signal};
    }
    it("releases a cancelled direct recovery before shared manifest completion while another recovery continues",async()=>{
      const data=await boundObservation(),saved=await data.record("processing"),wire=delayedManifestTransport(data.wire.externalId),controller=new AbortController(),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      let failure:unknown;const stopped=service.recover(owner,data.fence.generationId,{signal:controller.signal}).catch(error=>{failure=error;});await wire.started;
      const other=service.recover(owner,data.fence.generationId);
      try{controller.abort();await new Promise<void>(resolve=>setImmediate(resolve));expect(failure).toMatchObject({name:"AbortError"});expect(wire.signal()?.aborted).toBe(false);expect(wire.calls).toHaveLength(1);}
      finally{wire.release();await stopped;}
      await expect(other).resolves.toMatchObject({task:{taskId:data.wire.externalId,status:"completed"}});
      expect(wire.calls).toEqual(["GET /api/v1/mobile-contract/manifest",`GET /api/v1/tasks/${data.wire.externalId}`]);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);
    });
    it("keeps late shared verification reusable after an observation window expires during preflight",async()=>{
      const data=await boundObservation(),wire=delayedManifestTransport(data.wire.externalId),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      const pending=service.observe(owner,data.fence.generationId,{timeoutMs:1000});await wire.started;
      try{await expect(pending).resolves.toMatchObject({reason:"deadline",readCount:1,observation:null});expect(wire.signal()?.aborted).toBe(false);expect(wire.calls).toHaveLength(1);}
      finally{wire.release();}
      const fresh=createPostgresDatabase({connectionString:databaseUrl!});
      try{await expect(createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),wire.adapter).recover(owner,data.fence.generationId)).resolves.toMatchObject({task:{taskId:data.wire.externalId,status:"completed"}});}
      finally{await fresh.close();}
      expect(wire.calls).toEqual(["GET /api/v1/mobile-contract/manifest",`GET /api/v1/tasks/${data.wire.externalId}`]);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toBeNull();
    });
    it("stops an attempt after the real authority precheck without contacting upstream or recording progress",async()=>{
      const data=await boundObservation(),controller=new AbortController(),wire=transport({taskId:data.wire.externalId});
      const stopping:AgentSubmissionRepository={...repository,async assertAttempt(fence){await repository.assertAttempt(fence);controller.abort();}};
      await expect(createCreativeAgentSubmissionService(stopping,wire.adapter).observeAttempt(data.fence,{signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});
      expect(wire.calls).toHaveLength(0);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toBeNull();await expect(repository.find(owner,data.fence.generationId)).resolves.toMatchObject({state:"bound",taskId:data.wire.externalId});
    });
    it("aborts the worker's active GET without writing and allows a later explicit observation",async()=>{
      const data=await boundObservation(),saved=await data.record("processing"),wire=stalledReadTransport(data.wire.externalId),controller=new AbortController(),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      const stopped=expect(service.observeAttempt(data.fence,{signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});await wire.started;controller.abort();await stopped;
      expect(wire.signal()?.aborted).toBe(true);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);
      await expect(service.observeAttempt(data.fence)).resolves.toMatchObject({recorded:{status:"completed",version:2,taskId:data.wire.externalId}});
      expect(wire.calls).toEqual(["GET /api/v1/mobile-contract/manifest",`GET /api/v1/tasks/${data.wire.externalId}`,`GET /api/v1/tasks/${data.wire.externalId}`]);
    });
    it("returns the real committed observation when cancellation arrives after persistence",async()=>{
      const data=await boundObservation(),controller=new AbortController();
      const stopping:AgentSubmissionRepository={...repository,async recordObservation(...args){const saved=await repository.recordObservation(...args);controller.abort();return saved;}};
      const result=await createCreativeAgentSubmissionService(stopping,data.wire.adapter).observeAttempt(data.fence,{signal:controller.signal});
      expect(controller.signal.aborted).toBe(true);expect(result.recorded).toMatchObject({status:"completed",version:1,taskId:data.wire.externalId});
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(result.recorded);
      expect((await database.query<{status:string;provider_invoked:boolean}>("select status,provider_invoked from ai_generation_jobs where id=$1::uuid",[data.fence.generationId])).rows[0]).toEqual({status:"processing",provider_invoked:false});
    });
    it("persists each bounded watch step through a fresh connection until the original task becomes terminal",async()=>{
      const data=await boundObservation(),statuses=["queued","processing","completed"] as const,options:{taskId:string;queryStatus:typeof statuses[number]}={taskId:data.wire.externalId,queryStatus:"queued"},wire=transport(options),fresh=createPostgresDatabase({connectionString:databaseUrl!});let index=0;
      const port={...wire.adapter,async task(taskId:string,signal?:AbortSignal){const task=await wire.adapter.task(taskId,signal);options.queryStatus=statuses[Math.min(++index,2)]!;return task;}};
      try{
        const result=await createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),port).watchAttempt(data.fence,{intervalMs:1});
        expect(result).toMatchObject({reason:"terminal_observed",readCount:3,latest:{recorded:{taskId:data.wire.externalId,status:"completed",version:3}}});
        await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(result.latest?.recorded);expect(wire.posts()).toHaveLength(0);expect(wire.calls.filter(call=>call.path.endsWith(data.wire.externalId))).toHaveLength(3);
      }finally{await fresh.close();}
    });
    it("retains a committed watch acknowledgement when a stop arrives after the first write",async()=>{
      const data=await boundObservation(),controller=new AbortController(),wire=transport({taskId:data.wire.externalId,queryStatus:"processing"});
      const stopping:AgentSubmissionRepository={...repository,async recordObservation(...args){const saved=await repository.recordObservation(...args);controller.abort();return saved;}};
      const result=await createCreativeAgentSubmissionService(stopping,wire.adapter).watchAttempt(data.fence,{signal:controller.signal,intervalMs:1});
      expect(result).toMatchObject({reason:"aborted",readCount:1,latest:{recorded:{status:"processing",version:1}}});await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(result.latest?.recorded);
      expect(wire.calls.filter(call=>call.path.endsWith(data.wire.externalId))).toHaveLength(1);expect(wire.posts()).toHaveLength(0);
    });
    it("rejects the next watch step before GET after a worker takeover and permits the current worker to resume",async()=>{
      const data=await boundObservation(),wire=transport({taskId:data.wire.externalId,queryStatus:"processing"});
      const replaced:AgentSubmissionRepository={...repository,async recordObservation(...args){const saved=await repository.recordObservation(...args);await database.query("update ai_generation_jobs set attempt_count=2,lease_owner='watch-replacement',lease_until=clock_timestamp()+interval '5 minutes' where id=$1::uuid",[data.fence.generationId]);return saved;}};
      await expect(createCreativeAgentSubmissionService(replaced,wire.adapter).watchAttempt(data.fence,{intervalMs:1})).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toMatchObject({status:"processing",version:1,attemptCount:1});expect(wire.calls.filter(call=>call.path.endsWith(data.wire.externalId))).toHaveLength(1);
      const current=transport({taskId:data.wire.externalId});
      await expect(createCreativeAgentSubmissionService(repository,current.adapter).watchAttempt({...data.fence,attemptCount:2,workerId:"watch-replacement"},{intervalMs:1})).resolves.toMatchObject({reason:"terminal_observed",readCount:1,latest:{recorded:{status:"completed",version:2,attemptCount:2}}});expect(current.posts()).toHaveLength(0);
    });
    it("expires an active watch GET without changing durable progress and permits explicit recovery",async()=>{
      const data=await boundObservation(),saved=await data.record("processing"),wire=stalledReadTransport(data.wire.externalId),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      await expect(service.watchAttempt(data.fence,{timeoutMs:1000})).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_DEADLINE"});
      expect(wire.signal()?.aborted).toBe(true);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);
      await expect(service.watchAttempt(data.fence)).resolves.toMatchObject({reason:"terminal_observed",readCount:1,latest:{recorded:{status:"completed",version:2}}});
      expect(wire.calls).toEqual(["GET /api/v1/mobile-contract/manifest",`GET /api/v1/tasks/${data.wire.externalId}`,`GET /api/v1/tasks/${data.wire.externalId}`]);
    });
    it.each([false,true])("preserves the actual persisted watch outcome after its deadline (lost receipt: %s)",async lostReceipt=>{
      const data=await boundObservation(),wire=transport({taskId:data.wire.externalId});let signal:AbortSignal|undefined;
      const port={...wire.adapter,async task(taskId:string,currentSignal?:AbortSignal){signal=currentSignal;return wire.adapter.task(taskId,currentSignal);}};
      const delayed:AgentSubmissionRepository={...repository,async recordObservation(...args){
        const saved=await repository.recordObservation(...args);
        if(!signal!.aborted)await new Promise<void>(resolve=>signal!.addEventListener("abort",()=>resolve(),{once:true}));
        if(lostReceipt)throw signal!.reason;
        return saved;
      }};
      const pending=createCreativeAgentSubmissionService(delayed,port).watchAttempt(data.fence,{timeoutMs:1000});
      if(lostReceipt)await expect(pending).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_DEADLINE"});
      else await expect(pending).resolves.toMatchObject({reason:"deadline",readCount:1,latest:{recorded:{status:"completed",version:1}}});
      await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toMatchObject({status:"completed",version:1,taskId:data.wire.externalId});
      expect(wire.posts()).toHaveLength(0);expect(wire.calls.filter(call=>call.path.endsWith(data.wire.externalId))).toHaveLength(1);
      expect((await database.query<{status:string;provider_invoked:boolean}>("select status,provider_invoked from ai_generation_jobs where id=$1::uuid",[data.fence.generationId])).rows[0]).toEqual({status:"processing",provider_invoked:false});
    });
    it("submits and persists terminal observation then replays through a fresh connection without another POST",async()=>{
      const fence=await job(),body=input(),wire=transport(),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      const result=await service.submitAndWatchAttempt(fence,body);
      expect(result).toMatchObject({dispatched:true,submission:{state:"bound",taskId:wire.externalId},watch:{reason:"terminal_observed",readCount:1,latest:{recorded:{status:"completed",version:1}}}});expect(wire.posts()).toHaveLength(1);
      const fresh=createPostgresDatabase({connectionString:databaseUrl!}),replay=transport({taskId:wire.externalId});
      try{
        const repeated=await createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),replay.adapter).submitAndWatchAttempt(fence,body);
        expect(repeated).toMatchObject({dispatched:false,watch:{reason:"terminal_observed",latest:{recorded:result.watch.latest?.recorded}}});expect(replay.posts()).toHaveLength(0);
      }finally{await fresh.close();}
      expect((await database.query<{status:string;provider_invoked:boolean}>("select status,provider_invoked from ai_generation_jobs where id=$1::uuid",[fence.generationId])).rows[0]).toEqual({status:"processing",provider_invoked:false});
    });
    it("keeps a lost combined submission unknown on explicit replay without repeating POST",async()=>{
      const fence=await job(),body=input(),wire=transport({loseReply:true}),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      await expect(service.submitAndWatchAttempt(fence,body)).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN"});
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"outcome_unknown",taskId:null});
      const replay=transport();await expect(createCreativeAgentSubmissionService(repository,replay.adapter).submitAndWatchAttempt(fence,body)).resolves.toMatchObject({dispatched:false,watch:{reason:"submission_unknown",latest:{recorded:null}}});
      expect(wire.posts()).toHaveLength(1);expect(replay.calls).toHaveLength(0);await expect(repository.findObservation(owner,fence.generationId)).resolves.toBeNull();
    });
    it("retains the committed binding when combined observation is stopped after submission",async()=>{
      const fence=await job(),body=input(),wire=transport(),controller=new AbortController();
      const stopping:AgentSubmissionRepository={...repository,async bind(...args){const bound=await repository.bind(...args);controller.abort();return bound;}};
      await expect(createCreativeAgentSubmissionService(stopping,wire.adapter).submitAndWatchAttempt(fence,body,{signal:controller.signal})).resolves.toMatchObject({dispatched:true,submission:{state:"bound",taskId:wire.externalId},watch:{reason:"aborted",readCount:0,latest:null}});
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"bound",taskId:wire.externalId});await expect(repository.findObservation(owner,fence.generationId)).resolves.toBeNull();expect(wire.posts()).toHaveLength(1);expect(wire.calls.filter(call=>call.path.endsWith(wire.externalId))).toHaveLength(0);
    });
    it("keeps a successful submission bound after a bad observation and recovers it without another create",async()=>{
      const fence=await job(),body=input(),wire=transport({queryId:randomUUID()});
      await expect(createCreativeAgentSubmissionService(repository,wire.adapter).submitAndWatchAttempt(fence,body)).rejects.toMatchObject({code:"AI_ENGINE_INVALID_RESPONSE"});
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"bound",taskId:wire.externalId});await expect(repository.findObservation(owner,fence.generationId)).resolves.toBeNull();
      const recovered=transport({taskId:wire.externalId});await expect(createCreativeAgentSubmissionService(repository,recovered.adapter).submitAndWatchAttempt(fence,body)).resolves.toMatchObject({dispatched:false,watch:{reason:"terminal_observed",latest:{recorded:{status:"completed",version:1}}}});expect(wire.posts()).toHaveLength(1);expect(recovered.posts()).toHaveLength(0);
    });
    it("restores a prepared command through a new worker and connection without caller input",async()=>{
      const data=await prepared(),fresh=createPostgresDatabase({connectionString:databaseUrl!}),wire=transport();
      await database.query("update ai_generation_jobs set attempt_count=2,lease_owner='stored-replacement',lease_until=clock_timestamp()+interval '5 minutes' where id=$1::uuid",[data.fence.generationId]);
      try{
        const result=await createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),wire.adapter).resumeStoredAttempt({...data.fence,attemptCount:2,workerId:"stored-replacement"});
        expect(result).toMatchObject({dispatched:true,submission:{idempotencyKey:data.command.idempotencyKey,requestBody:data.command.requestBody,requestFingerprint:data.command.requestFingerprint},watch:{reason:"terminal_observed",latest:{recorded:{attemptCount:2,workerId:"stored-replacement",status:"completed"}}}});expect(wire.posts()).toHaveLength(1);expect(wire.posts()[0]!.body).toBe(data.command.requestBody);
      }finally{await fresh.close();}
    });
    it("restores a bound task for a replacement worker without repeating its create",async()=>{
      const data=await boundObservation();await data.record("processing");const fresh=createPostgresDatabase({connectionString:databaseUrl!}),wire=transport({taskId:data.wire.externalId});
      await database.query("update ai_generation_jobs set attempt_count=2,lease_owner='stored-replacement',lease_until=clock_timestamp()+interval '5 minutes' where id=$1::uuid",[data.fence.generationId]);
      try{
        await expect(createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),wire.adapter).resumeStoredAttempt({...data.fence,attemptCount:2,workerId:"stored-replacement"})).resolves.toMatchObject({dispatched:false,submission:{taskId:data.wire.externalId},watch:{reason:"terminal_observed",latest:{recorded:{status:"completed",version:2,attemptCount:2}}}});expect(wire.posts()).toHaveLength(0);
      }finally{await fresh.close();}
      expect((await database.query<{status:string;provider_invoked:boolean}>("select status,provider_invoked from ai_generation_jobs where id=$1::uuid",[data.fence.generationId])).rows[0]).toEqual({status:"processing",provider_invoked:false});
    });
    it("restores an unknown submission through a fresh connection without querying or creating upstream",async()=>{
      const fence=await job(),wire=transport({loseReply:true});await expect(createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,input())).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN"});
      const fresh=createPostgresDatabase({connectionString:databaseUrl!}),recovered=transport();
      try{await expect(createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),recovered.adapter).resumeStoredAttempt(fence)).resolves.toMatchObject({dispatched:false,submission:{state:"outcome_unknown",taskId:null},watch:{reason:"submission_unknown",latest:{recorded:null}}});expect(recovered.calls).toHaveLength(0);}
      finally{await fresh.close();}
      expect(wire.posts()).toHaveLength(1);
    });
    it("rechecks the lease after restoring the command before preparing a dispatch",async()=>{
      const data=await prepared();const expiring:AgentSubmissionRepository={...repository,async find(...args){const found=await repository.find(...args);await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 minute' where id=$1::uuid",[data.fence.generationId]);return found;}};
      await expect(createCreativeAgentSubmissionService(expiring,data.wire.adapter).resumeStoredAttempt(data.fence)).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      expect(data.wire.calls).toHaveLength(0);await expect(repository.find(owner,data.fence.generationId)).resolves.toMatchObject({state:"prepared",dispatchToken:null,requestBody:data.command.requestBody});
    });
    it("extends an active Agent lease with a database receipt without changing task or observation facts",async()=>{
      const data=await boundObservation(),saved=await data.record("processing");await database.query("update ai_generation_jobs set lease_until=clock_timestamp()+interval '60 seconds' where id=$1::uuid",[data.fence.generationId]);
      const facts=async()=>(await database.query<{facts:unknown}>("select to_jsonb(j)-'lease_until'-'updated_at' as facts from ai_generation_jobs j where id=$1::uuid",[data.fence.generationId])).rows[0]!.facts,before=await facts(),calls=data.wire.calls.length;
      const result=await createCreativeAgentSubmissionService(repository,data.wire.adapter).renewAttempt(data.fence);
      expect(result).toMatchObject(data.fence);expect(Object.isFrozen(result)).toBe(true);
      const persisted=(await database.query<{lease_until:Date;valid:boolean}>("select lease_until,lease_until>clock_timestamp()+interval '295 seconds' as valid from ai_generation_jobs where id=$1::uuid",[data.fence.generationId])).rows[0]!;
      expect(persisted.valid).toBe(true);expect(persisted.lease_until.toISOString()).toBe(result.leaseUntil);
      expect(await facts()).toEqual(before);await expect(repository.findObservation(owner,data.fence.generationId)).resolves.toEqual(saved);expect(data.wire.calls).toHaveLength(calls);
    });
    it("does not shorten an already longer lease",async()=>{
      const data=await prepared();const before=(await database.query<{lease_until:Date}>("update ai_generation_jobs set lease_until=clock_timestamp()+interval '600 seconds' where id=$1::uuid returning lease_until",[data.fence.generationId])).rows[0]!.lease_until.toISOString();
      await expect(repository.renewAttempt(data.fence,data.wire.adapter.submissionScope!,30)).resolves.toMatchObject({leaseUntil:before});expect(data.wire.calls).toHaveLength(0);
    });
    it.each(["expired","cancel_requested"] as const)("does not revive a %s attempt by renewal",async mode=>{
      const data=await prepared();
      if(mode==="expired")await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 minute' where id=$1::uuid",[data.fence.generationId]);
      else {
        await database.query("insert into ai_credit_reservations(generation_id,user_id,attempt_count,credits,price_version,status) select id,user_id,attempt_count,estimated_credits,billing_price_version,'reserved' from ai_generation_jobs where id=$1::uuid",[data.fence.generationId]);
        await createPostgresAiGenerationRepository(database).requestCancellation(owner,data.fence.generationId,"processing",1,randomUUID(),createHash("sha256").update("synthetic renewal cancellation").digest("hex"));
      }
      const read=async()=>(await database.query<{lease_until:Date}>("select lease_until from ai_generation_jobs where id=$1::uuid",[data.fence.generationId])).rows[0]!.lease_until.toISOString(),before=await read();
      await expect(repository.renewAttempt(data.fence,data.wire.adapter.submissionScope!,300)).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});expect(await read()).toBe(before);expect(data.wire.calls).toHaveLength(0);
    });
    it.each([{workerId:"other-worker"},{attemptCount:2}])("rejects renewal with a mismatched attempt fence %#",async changed=>{
      const data=await prepared();await expect(repository.renewAttempt({...data.fence,...changed},data.wire.adapter.submissionScope!,300)).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});expect(data.wire.calls).toHaveLength(0);
    });
    it.each(["missing","scope"] as const)("rejects renewal with %s Agent association",async mode=>{
      const data=await prepared(),fence=mode==="missing"?await job():data.fence,scope=mode==="scope"?"f".repeat(64):data.wire.adapter.submissionScope!;
      await expect(repository.renewAttempt(fence,scope,300)).rejects.toMatchObject({code:mode==="missing"?"AI_AGENT_SUBMISSION_NOT_FOUND":"AI_AGENT_SCOPE_CONFLICT"});expect(data.wire.calls).toHaveLength(0);
    });
    it("does not renew a lease that expires while waiting for its job lock",async()=>{
      const data=await prepared(),result=await afterJobLock(data.fence,true,peer=>peer.renewAttempt(data.fence,data.wire.adapter.submissionScope!,300));
      expect(result.error).toMatchObject({code:"AI_AGENT_LEASE_INVALID"});expect((await database.query<{expired:boolean}>("select lease_until<clock_timestamp() as expired from ai_generation_jobs where id=$1::uuid",[data.fence.generationId])).rows[0]!.expired).toBe(true);expect(data.wire.calls).toHaveLength(0);
    },15000);
    function preflightTransport(mode:"mismatch"|"timeout"="mismatch"){
      const calls:string[]=[];
      const adapter=createAiEngineStagingAdapter({...environment,AI_ENGINE_TIMEOUT_MS:"1000"},async url=>{
        calls.push(String(url));
        if(mode==="timeout")return new Promise<Response>(()=>undefined);
        return new Response(JSON.stringify({contract_version:"incompatible",release_scope:"pre_integration_only",real_user_traffic_allowed:false}));
      });
      return{adapter,calls};
    }
    it("preserves the exact prepared command when manifest preflight fails before any dispatch marker",async()=>{
      const fence=await job(),wire=preflightTransport(),body=input(),command=captureAgentSubmission(wire.adapter.submissionScope!,owner,body);
      await expect(createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,body)).rejects.toMatchObject({code:"AI_ENGINE_CONTRACT_MISMATCH"});
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({...command,state:"prepared",dispatchToken:null,taskId:null});
      expect(wire.calls).toEqual([`${environment.AI_ENGINE_BASE_URL}/mobile-contract/manifest`]);
    });
    it("retries the original prepared command explicitly through a new connection after preflight recovery",async()=>{
      const fence=await job(),broken=preflightTransport(),body=input();
      await expect(createCreativeAgentSubmissionService(repository,broken.adapter).submit(fence,body)).rejects.toMatchObject({code:"AI_ENGINE_CONTRACT_MISMATCH"});
      const before=await repository.find(owner,fence.generationId),fresh=createPostgresDatabase({connectionString:databaseUrl!}),wire=transport();
      try{
        const result=await createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(fresh),wire.adapter).submit(fence,body);
        expect(result).toMatchObject({dispatched:true,submission:{state:"bound",idempotencyKey:before!.idempotencyKey,requestBody:before!.requestBody,requestFingerprint:before!.requestFingerprint}});
        expect(wire.posts()).toHaveLength(1);expect(wire.posts()[0]!.body).toBe(before!.requestBody);
      }finally{await fresh.close();}
    });
    it("leaves a timed-out manifest as prepared instead of inventing an unknown external submission",async()=>{
      const fence=await job(),wire=preflightTransport("timeout"),body=input();
      await expect(createCreativeAgentSubmissionService(repository,wire.adapter).submit(fence,body)).rejects.toMatchObject({code:"AI_ENGINE_TIMEOUT"});
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"prepared",dispatchToken:null,taskId:null});
      expect(wire.calls).toEqual([`${environment.AI_ENGINE_BASE_URL}/mobile-contract/manifest`]);
    });
    it("rechecks the lease after successful preflight before claiming or posting",async()=>{
      const fence=await job(),wire=transport(),body=input();
      const port={...wire.adapter,async preflightSubmission(){await wire.adapter.preflightSubmission();await database.query("update ai_generation_jobs set lease_until=now()-interval '1 minute' where id=$1::uuid",[fence.generationId]);}};
      await expect(createCreativeAgentSubmissionService(repository,port).submit(fence,body)).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});
      await expect(repository.find(owner,fence.generationId)).resolves.toMatchObject({state:"prepared",dispatchToken:null});expect(wire.posts()).toHaveLength(0);
    });
    it("does not allow failed preflight to authorize changing the original command or key",async()=>{
      const fence=await job(),broken=preflightTransport(),body=input();
      await expect(createCreativeAgentSubmissionService(repository,broken.adapter).submit(fence,body)).rejects.toMatchObject({code:"AI_ENGINE_CONTRACT_MISMATCH"});
      const wire=transport(),service=createCreativeAgentSubmissionService(repository,wire.adapter);
      for(const changed of [{...body,idempotency_key:randomUUID()},{...body,creative:{text:"changed"}}])
        await expect(service.submit(fence,changed)).rejects.toMatchObject({code:"AI_AGENT_COMMAND_CONFLICT"});
      expect(wire.calls).toHaveLength(0);
    });
    it("lets a competing instance win during preflight without a second dispatch",async()=>{
      const fence=await job(),wire=transport(),body=input();let signalReady!:()=>void,release!:()=>void;
      const ready=new Promise<void>(resolve=>{signalReady=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
      const slow={...wire.adapter,async preflightSubmission(){signalReady();await gate;await wire.adapter.preflightSubmission();}};
      const pending=createCreativeAgentSubmissionService(repository,slow).submit(fence,body);await ready;
      try{await expect(createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(database),wire.adapter).submit(fence,body)).resolves.toMatchObject({dispatched:true});}
      finally{release();}
      await expect(pending).resolves.toMatchObject({dispatched:false,submission:{state:"bound",taskId:wire.externalId}});expect(wire.posts()).toHaveLength(1);
    });
    it("does not preflight or resend existing dispatching, unknown or bound submissions during an upstream outage",async()=>{
      for(const state of ["dispatching","outcome_unknown","bound"] as const){
        const {fence,wire,body}=await prepared(),claim=await repository.claim(fence,wire.adapter.submissionScope!);
        if(state==="outcome_unknown")await repository.markUnknown(owner,fence.generationId,claim.dispatchToken!);
        if(state==="bound")await repository.bind(owner,fence.generationId,claim.dispatchToken!,wire.externalId);
        const broken=preflightTransport();
        await expect(createCreativeAgentSubmissionService(repository,broken.adapter).submit(fence,body)).resolves.toMatchObject({dispatched:false,submission:{state}});
        expect(broken.calls).toHaveLength(0);
      }
    });
  });
}
