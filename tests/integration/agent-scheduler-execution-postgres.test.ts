// @vitest-environment node
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {createInterface} from "node:readline";
import {execFileSync,spawn} from "node:child_process";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {beforeAll,afterAll,describe,expect,it} from "vitest";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {installAiOperationsSchema,aiOperationsChecksum} from "../../server/storage/postgres/ai-operations-schema.ts";
import {designerOrderIntentsMigrations} from "../../server/candidates/designer-order-intents-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {installOutputReviewSchema} from "../../server/storage/postgres/agent-output-review-schema.ts";
import {installContentMutationReceiptSchema} from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import {installContentRecommendationSchema} from "../../server/storage/postgres/content-recommendation-schema.ts";
import {installViewingHistorySchema} from "../../server/storage/postgres/viewing-history-schema.ts";
import {installOrderReviewsSchema} from "../../server/storage/postgres/order-reviews-schema.ts";
import {installContentViewerBlocksSchema} from "../../server/storage/postgres/content-viewer-blocks-schema.ts";
import {installDeletionRuntime} from "../../server/storage/postgres/account-deletion-runtime-schema.ts";
import {acquireAgentScheduler,currentAgentPass,verifyAgentProcessLogin} from "../../server/candidates/agent-scheduler-binding.ts";
import {createPostgresAgentAppTaskRepository} from "../../server/storage/postgres/agent-app-task-repository.ts";
import {captureAgentAppCommand} from "../../server/context/agent-app-task.ts";
import {createPostgresAgentMediaRepository} from "../../server/storage/postgres/agent-app-media-repository.ts";
import {createAgentMediaService} from "../../server/orchestration/agent-app-media-service.ts";
import {createAgentAppRuntime} from "../../server/candidates/agent-app-runtime.ts";
import {createAiEngineStagingAdapter} from "../../server/integrations/ai-engine-staging-adapter.ts";
import {createDisplayAgentStagingAdapter} from "../../server/integrations/display-agent-staging-adapter.ts";
import {createAgentSafetyReviewService} from "../../server/orchestration/agent-safety-review-service.ts";
import {createPostgresSafetyReviewJournal} from "../../server/storage/postgres/agent-safety-review-repository.ts";
import {createCreativeAgentArtifactAdapter} from "../../server/integrations/creative-agent-artifact-adapter.ts";
import {createDisplayAgentArtifactAdapter} from "../../server/integrations/display-agent-artifact-adapter.ts";
import {reviewedDesignWire} from "../fixtures/creative-agent-reviewed-design.ts";
import {vehicleCatalogHttp,compareSpecialistAdmissions,specialistQuote} from "../fixtures/agent-specialist-ordinary.ts";
import {agentAppFixture} from "../fixtures/agent-app-runtime.ts";

const admin=process.env.IDO_AGENT_JOBS_TEST_URL, pg=process.env.IDO_AGENT_JOBS_TEST_CONTAINER;
const url=admin && new URL(admin);
if(url && (url.hostname!=="127.0.0.1" || url.pathname!=="/agent_jobs_test" || !/^ido-agent-jobs-[a-f0-9]{16}$/.test(pg??"")))throw Error("Dedicated local acceptance DB required");
const databaseName="agent_jobs_test", role="agent_jobs_test_worker", web="agent_jobs_test_web";
const secret=randomBytes(32).toString("hex");
const docker=["--context","desktop-linux"];
let transport:import("node:child_process").ChildProcessWithoutNullStreams|null=null;
const pending=new Map<number,{resolve:(value:{status:number;body:string})=>void;reject:(error:Error)=>void}>();let nextRequest=0;
function py(request:unknown):Promise<{status:number;body:string}>{
  if(!transport){
    const mount=(file:string,to:string)=>["--mount","type=bind,source="+resolve(file)+",target="+to+",readonly"];
    transport=spawn("docker",[...docker,"run","--pull=never","-i","--rm","--read-only","--network","container:"+pg,
      "-e","PYTHONDONTWRITEBYTECODE=1","-e","PYTHONPATH=/app","-e","DATABASE_URL","-e","AI_OPERATIONS_SCHEMA_SHA256",
      ...mount("ido-ai-engine/backend/app","/app/app"),...mount("tests/fixtures/ai-agent-startup-environment.json","/startup.json"),
      ...mount("tests/fixtures/agent-upstream-asgi.py","/fixture.py"),"--entrypoint","python","sha256:4068e241aadb547419449b23b1217d6e528d1f880fa6c77bd9c970ab4162f83a","-u","/fixture.py"],
      {env:{...process.env,DATABASE_URL:"postgresql+asyncpg://ido_python_agent:"+secret+"@127.0.0.1/"+databaseName,AI_OPERATIONS_SCHEMA_SHA256:aiOperationsChecksum},stdio:["pipe","pipe","pipe"]});
    const lines=createInterface({input:transport.stdout});
    lines.on("line",line=>{if(!line.startsWith("{"))return;let msg;try{msg=JSON.parse(line);}catch{return;}const active=pending.get(msg.number);if(!active)return;
      pending.delete(msg.number);if(msg.failure)active.reject(Error("Original Python: "+msg.failure));else active.resolve(msg.response);});
    const rejectAll=(error:Error)=>{for(const x of pending.values())x.reject(error);pending.clear();};
    transport.on("error",rejectAll);transport.on("exit",code=>rejectAll(Error("Original local Python stopped: "+code)));
    transport.stderr.resume();
  }
  const id=++nextRequest;
  return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});transport!.stdin.write(JSON.stringify({number:id,request})+"\n");});
}
async function stopTransport(){
  if(!transport)return;
  const child=transport;transport=null;
  if(child.exitCode===null){const end=new Promise<void>(resolve=>child.once("exit",()=>resolve()));child.stdin.end();await end;}
}
const upstream:typeof fetch=async(address,init)=>{
  const dest=new URL(String(address));
  if(dest.hostname!=="agent.synthetic.invalid")throw Error("External host refused");
  const response=await py({method:init?.method??"GET",path:dest.pathname+dest.search,body:init?.body,headers:Object.fromEntries(new Headers(init?.headers))});
  return new Response(response.body,{status:response.status,headers:{"content-type":"application/json"}});
};
const upstreamEnv={AI_ENGINE_ENABLED:"true",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",AI_ENGINE_BASE_URL:"https://agent.synthetic.invalid/api/v1",AI_ENGINE_API_TOKEN:"b".repeat(64),AI_ENGINE_CONTRACT_VERSION:"1.0.0",AI_ENGINE_RELEASE_SCOPE:"pre_integration_only",AI_ENGINE_TIMEOUT_MS:"60000"};
const creative=createAiEngineStagingAdapter(upstreamEnv,upstream), display=createDisplayAgentStagingAdapter(upstreamEnv,upstream);
describe.skipIf(!admin).sequential("Leased Node worker submits original Python creative and presentation records",()=>{
  let owner:ReturnType<typeof createPostgresDatabase>,worker:typeof owner,fixture:Awaited<ReturnType<typeof agentAppFixture>>;
  let runtime:ReturnType<typeof createAgentAppRuntime>,creativeId:string,displayId:string,sourceId:string;
  let admittedDisplay:ReturnType<typeof captureAgentAppCommand>,originalAdmission:()=>Promise<void>;
  let specialistPorts:Pick<ReturnType<typeof fixture.runtimeOptions>,"review"|"displayArtifacts">&{photoReview:ReturnType<typeof createAgentSafetyReviewService>};
  function script(file:string){
    try{execFileSync("docker",[...docker,"exec","-i",pg!,"psql","-X","-q","-U","postgres","-d",databaseName,"-v","ON_ERROR_STOP=1","-v","expected_db="+databaseName,
      "-v","web_role="+web,"-v","ai_worker_role="+role,"-v","creative_scope="+creative.submissionScope,"-v","display_scope="+display.submissionScope,
      "-v","display_price="+specialistQuote.priceVersion,"-v","display_credits="+specialistQuote.credits,"-v","display_provider="+specialistQuote.provider,"-v","display_model="+specialistQuote.model,"-v","display_ttl="+specialistQuote.dispatchTtlSeconds,"-v","display_undelivered="+fixture.policies.display.undeliveredPolicy,
      "-v","source_grant_ttl_ms=600000","-v","storage_identity="+fixture.object.storage.storageIdentity,"-v","retention_ms=3600000","-v","media_url_prefix=https://synthetic.invalid/api/ai/agent-media/content?access_token=","-v","python_role=ido_python_agent","-v","allowance_id=fixture-ark"],{input:readFileSync("ops/consumer-web-runtime-20261206/"+file),stdio:["pipe","pipe","pipe"]});}
    catch(e){throw Error(String((e as {stderr:Buffer}).stderr),{cause:e});}
  }
  async function poll(){try{await runtime.scheduler.runOnce();}catch(e){const leaf=(x:unknown):string=>x instanceof AggregateError?x.errors.map(leaf).join(" | "):String(x instanceof Error?[x.message,(x as {code?:string}).code,x.cause?leaf(x.cause):null,(x as {where?:string}).where,x.stack?.split("\n").filter(s=>/server[\\/]/.test(s)).slice(0,5).join(" ")].filter(Boolean).join(" > "):x);throw Error(leaf(e),{cause:e});}}
  beforeAll(async()=>{
    owner=createPostgresDatabase({connectionString:admin!});
    for(const file of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0004_task_queue_index.sql","0005_model_invocation_allowances.sql","0006_model_allowance_provisions.sql"])
      await owner.query(readFileSync("ido-ai-engine/backend/migrations/"+file,"utf8"));
    await applyPostgresMigrations(owner,designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(owner);await installCreativeMaterialSchema(owner);await installOutputReviewSchema(owner);
    await applyPostgresMigrations(owner,aiExperienceReleaseMigrations);await installAiOperationsSchema(owner);
    for(const login of [role,web,"ido_python_agent","fixture_eraser","fixture_identity"])await owner.query("create role "+login+" login nosuperuser noinherit nobypassrls password '"+secret+"'");
    await owner.query("insert into agent_model_allowances(id,policy_sha256,image_limit,vision_limit,expires_at) values('fixture-ark',repeat('e',64),1,1,clock_timestamp()+interval '1 hour');insert into ai_operations.bindings(capability,scope,policy_sha256) values('image','fixture-ark',repeat('e',64)),('vision','fixture-ark',repeat('e',64))");
    await owner.query(readFileSync("ops/mobile-candidate/mobile-phone-auth.sql","utf8"));
    await owner.query("create table mobile_auth.native_login_reservations(quota_key text not null,reserved_at timestamptz not null)");
    await installContentMutationReceiptSchema(owner);await installContentRecommendationSchema(owner,{grantRole:web});
    await installViewingHistorySchema(owner);await installOrderReviewsSchema(owner,{grantRole:web});await installContentViewerBlocksSchema(owner,{grantRole:web});
    await installDeletionRuntime(owner,databaseName,web,"fixture_eraser","fixture_identity");
    fixture=await agentAppFixture(owner,300,"release_undelivered_v1");
    const source=fixture.createInput();
    expect((await fixture.request("/api/ai/agent-tasks/creative",source)).status).toBe(202);
    await fixture.runtime().scheduler.runOnce();
    const design=await fixture.runtime().service.get(fixture.userId,source.idempotencyKey);sourceId=design.id;
    const confirmed=await fixture.request("/api/ai/agent-tasks/"+design.id+"/confirm",{...design.design!,idempotencyKey:randomUUID()});
    expect(confirmed.status).toBe(200);
    const cid=(await confirmed.json()).confirmationId;
    for(const file of ["install-agent-scheduler.sql","install-agent-job-operations.sql","install-agent-execution.sql","install-agent-publication.sql","install-agent-asset-cleanup.sql","install-python-agent.sql"])script(file);
    const login=new URL(admin!);login.username=role;login.password=secret;worker=createPostgresDatabase({connectionString:login.href});
    await verifyAgentProcessLogin(worker,{mode:"worker",database:databaseName,role,release:"b".repeat(40)});
    const options=fixture.runtimeOptions();
    const policies={creative:{...fixture.policies.creative,scopeHash:creative.submissionScope!},display:{...fixture.policies.display,scopeHash:display.submissionScope!}};
    const media=createAgentMediaService(createPostgresAgentMediaRepository(worker),options.storage,{origin:"https://synthetic.invalid",ttlMs:180000,timeoutMs:5000});
    runtime=createAgentAppRuntime({...options,database:worker,policies,issuer:media.issuer,models:media.models,creative:{...creative,preflightSubmission:async()=>{await creative.findSubmission(randomUUID(),randomUUID(),randomUUID());}},display,
      creativeArtifacts:{...options.creativeArtifacts,scopeHash:creative.submissionScope!}});
    const repo=createPostgresAgentAppTaskRepository(owner);
    const ci=fixture.createInput();creativeId=ci.idempotencyKey;
    const di={idempotencyKey:randomUUID(),expectedPriceVersion:policies.display.priceVersion,input:{projectId:fixture.projectId,modelId:null,selection:{confirmationId:cid,sourceTaskId:design.design!.taskId,sourceTaskVersion:design.design!.taskVersion,identityFingerprintSha256:design.design!.identitySha256,outputs:["scene"],scene:"雪地"}}};
    displayId=di.idempotencyKey;admittedDisplay=captureAgentAppCommand("display",di);
    originalAdmission=async()=>{await repo.admit(fixture.foreign,captureAgentAppCommand("creative",ci),policies.creative);await repo.admit(fixture.userId,admittedDisplay,policies.display);};
  },120000);
  it("original Python endpoints create two bound tasks with real submission identities",async()=>{
    await originalAdmission();await poll();
    const original=await owner.query("select a.idempotency_key,a.id,a.user_id,a.status,a.operation from agent_runtime_tasks a where idempotency_key=any($1::text[]) order by operation",[[creativeId,displayId]]);
    expect(original.rows.map(x=>x.operation)).toEqual(["presentation.create","production.create"]);
    expect(original.rows.map(x=>x.status)).toEqual(["queued","queued"]);
    expect((await owner.query("select count(*)::int n from ai_agent_media_grants where viewer_id=$1 and generation_id=$2",[fixture.userId,sourceId])).rows[0]?.n).toBeGreaterThan(0);
    const bound=await owner.query("select generation_id,task_id,state from ai_agent_submissions where generation_id=$1 union all select generation_id,task_id,state from ai_display_agent_submissions where generation_id=$2",[creativeId,displayId]);
    expect(bound.rows).toHaveLength(2);for(const row of bound.rows){expect(row.state).toBe("bound");expect(original.rows.find(x=>x.id===row.task_id)?.idempotency_key).toBe(row.generation_id);}
  },180000);
  it("reclaims the pending jobs, confirms an actual interrupted upstream failure, and settles once",async()=>{
    const upstreamIds=(await owner.query("select id from agent_runtime_tasks where idempotency_key=any($1::text[])",[[creativeId,displayId]])).rows.map(x=>x.id);
    expect(upstreamIds).toHaveLength(2);await py({interrupt:upstreamIds});
    await owner.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()-interval '1 second' where generation_id=any($1::uuid[])",[[creativeId,displayId]]);
    await poll();await poll();
    const rows=(await owner.query("select j.status,f.reason,c.status credit,count(*) over()::int total from ai_generation_jobs j join ai_agent_app_failures f on f.generation_id=j.id join ai_credit_reservations c on c.generation_id=j.id where j.id=any($1::uuid[])",[[creativeId,displayId]])).rows;
    expect(rows).toHaveLength(2);for(const row of rows){expect(row.status).toBe("failed");expect(row.reason).toBe("upstream_failed");expect(row.credit).toBe("released");}
    expect((await owner.query("select count(*)::int n from agent_runtime_tasks")).rows[0]?.n).toBe(2);
    expect((await owner.query("select count(*)::int n from ai_operations.calls")).rows[0]?.n).toBe(0);
  },180000);
  it("cannot read or alter unclaimed jobs, unrelated users or completed source records",async()=>{
    await expect(worker.query("select * from ai_agent_submissions")).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select * from ido_agent_execution.creative_submission($1,$2,'creative',$3,'stale',1)",[creativeId,fixture.userId,creative.submissionScope])).rejects.toThrow();
    await expect(worker.query("select * from ido_agent_execution.display_selection($1,$2,'display',$3,'stale',1,$4)",[displayId,fixture.foreign,display.submissionScope,sourceId])).rejects.toThrow();
    await expect(worker.query("update ai_credit_accounts set reserved_credits=0 where false")).rejects.toMatchObject({code:"42501"});
  });
  it("validates only the fixed deletion heartbeat and release-bound scheduler ownership",async()=>{
    const revision="a".repeat(40),realm="https://auth.synthetic.invalid/realms/account";
    const connection=(roleName:string)=>{const login=new URL(admin!);login.username=roleName;login.password=secret;return login.href;};
    const app=createPostgresDatabase({connectionString:connection(web)}), deletion=createPostgresDatabase({connectionString:connection("fixture_eraser")});
    const linked={mode:"worker" as const,database:databaseName,role,release:revision,profile:"a".repeat(64)};
    const ready=async()=>Boolean((await worker.query("select ido_agent_runtime.deletion_ready($1,$2) as ok",[revision,realm])).rows[0]?.ok);
    try{
      expect(await ready()).toBe(false);
      await deletion.query("select account_deletion_runtime.report_health($1,$2,true)",[revision,realm]);
      expect(await ready()).toBe(true);
      expect((await worker.query("select ido_agent_runtime.deletion_ready($1,$2) as ok",["c".repeat(40),realm])).rows[0]?.ok).toBe(false);
      await expect(worker.query("select * from account_deletion_runtime.worker_health")).rejects.toMatchObject({code:"42501"});
      for(const db of [app,deletion])await expect(db.query("select ido_agent_runtime.deletion_ready($1,$2)",[revision,realm])).rejects.toMatchObject({code:"42501"});
      await owner.query("update account_deletion_runtime.worker_health set checked_at=clock_timestamp()-interval '46 seconds'");
      expect(await ready()).toBe(false);
      const lease=await acquireAgentScheduler(connection(role),linked,()=>{});
      try{
        expect(await currentAgentPass(app,linked,45000)).toBeNull();
        await lease.report(true);
        expect(await currentAgentPass(app,linked,45000)).not.toBeNull();
        expect(await currentAgentPass(app,{...linked,release:"b".repeat(40)},45000)).toBeNull();
        expect(await currentAgentPass(app,{...linked,profile:"b".repeat(64)},45000)).toBeNull();
        await expect(acquireAgentScheduler(connection(role),linked,()=>{})).rejects.toThrow("AGENT_SCHEDULER_OWNER_UNAVAILABLE");
        await expect(app.query("select ido_agent_runtime.report_health($1,true)",[revision])).rejects.toMatchObject({code:"42501"});
        await expect(worker.query("select ido_agent_runtime.report_health($1,true)",[revision])).rejects.toThrow("AI scheduler ownership mismatch");
      }finally{await lease.close();}
      expect(await currentAgentPass(app,linked,45000)).toBeNull();
      const restarted=await acquireAgentScheduler(connection(role),linked,()=>{});
      try{await restarted.report(true);expect(await currentAgentPass(app,linked,45000)).not.toBeNull();}
      finally{await restarted.close();}
    }finally{await app.close();await deletion.close();}
  });
  it("publishes reviewed original outputs after a lost object-store acknowledgement and charges once",async()=>{
    const opts=fixture.runtimeOptions(),scope="d".repeat(64),probeId=randomUUID(),policy="synthetic-review-v1";
    const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=","base64");
    const hash=(value:Uint8Array|string)=>createHash("sha256").update(value).digest("hex");
    const probe=hash(JSON.stringify({scopeHash:scope,probeId}));
    await owner.query("insert into ai_agent_safety_budgets(scope_hash,max_calls) values($1,30)",[scope]);
    await owner.query("insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) values('review',$1,$1,$2)",[scope,probe]);
    await owner.query("update ai_operations.settings set enabled=true");
    let calls=0;
    const outcomes=new Map<string,"block"|"review"|"unknown">();
    const provider={scopeHash:scope,policyVersion:policy,async review(_id:string,content:Uint8Array){calls++;const decision=outcomes.get(_id)??"allow";if(decision==="unknown")throw Error("Synthetic moderation transport interruption");return {sha256:hash(content),policyVersion:policy,
      decision,reviewId:"local-"+randomUUID()};}};
    const reviewOptions={maxCalls:30,acceptanceId:probe};
    await createAgentSafetyReviewService(createPostgresSafetyReviewJournal(owner,true),provider,reviewOptions).probe(probeId,bytes,"image/png",new AbortController().signal);
    const review=createAgentSafetyReviewService(createPostgresSafetyReviewJournal(worker,true),provider,reviewOptions);
    const fetchImage:typeof fetch=async address=>{
      if(!["https://assets.example/scene.png","https://synthetic.invalid/reviewed-design.png"].includes(String(address)))throw Error("External asset refused");
      return new Response(new Uint8Array(bytes),{headers:{"content-type":"image/png"}});
    };
    const gateway=createAgentMediaService(createPostgresAgentMediaRepository(worker),opts.storage,{origin:"https://synthetic.invalid",ttlMs:180000,timeoutMs:5000});
    const policies={creative:{...fixture.policies.creative,scopeHash:creative.submissionScope!},display:{...fixture.policies.display,scopeHash:display.submissionScope!}};
    const run=createAgentAppRuntime({...opts,database:worker,policies,review,outputReviewResolutionEnabled:true,issuer:gateway.issuer,models:gateway.models,
      creative:{...creative,preflightSubmission:async()=>{await creative.findSubmission(randomUUID(),randomUUID(),randomUUID());}},display,
      creativeArtifacts:createCreativeAgentArtifactAdapter({scopeHash:creative.submissionScope!,allowedOrigins:["https://synthetic.invalid"],retentionMs:3600000,fetcher:fetchImage}),
      displayArtifacts:createDisplayAgentArtifactAdapter({allowedOrigins:["https://assets.example"],retentionMs:3600000,fetcher:fetchImage})});
    specialistPorts={review,photoReview:createAgentSafetyReviewService(createPostgresSafetyReviewJournal(owner,true),provider,reviewOptions),displayArtifacts:createDisplayAgentArtifactAdapter({allowedOrigins:["https://assets.example"],retentionMs:3600000,fetcher:fetchImage})};
    runtime=run;
    const repo=createPostgresAgentAppTaskRepository(owner);
    const ci=fixture.createInput(),did=randomUUID(),cid=ci.idempotencyKey;

    await repo.admit(fixture.foreign,captureAgentAppCommand("creative",ci),policies.creative);
    await repo.admit(fixture.userId,captureAgentAppCommand("display",{idempotencyKey:did,expectedPriceVersion:policies.display.priceVersion,input:admittedDisplay.input.display_agent}),policies.display);
    await poll();
    const tasks=await owner.query("select id,idempotency_key,operation from agent_runtime_tasks where idempotency_key=any($1::text[])",[[cid,did]]);
    const taskId=(id:string)=>String(tasks.rows.find(r=>r.idempotency_key===id)!.id);
    const design=reviewedDesignWire({artifactId:randomUUID(),sha256:hash(bytes),byteLength:bytes.length,contentType:"image/png"});
    const id=randomUUID(),href="https://assets.example/scene.png";
    const source={completion_state:"complete",generated_assets:[{asset_id:id,kind:"scene",url:href,mime_type:"image/png",content_sha256:hash(bytes),byte_length:bytes.length}],
      reviews:[{asset_id:id,kind:"scene",review_id:randomUUID(),reference_sha256:hash(href),content_sha256:hash(bytes),reviewed:true,passed:true,
        core_design_preserved:true,product_structure_valid:true,presentation_intent_satisfied:true,score:.95,aesthetic_coherence:.95,scene_compliance_score:.95,product_fidelity_score:.95,missing_requirements:[],violations:[]}],
      failed_assets:[],decision:{primary_asset_id:id}};
    await py({complete:{[taskId(cid)]:design.result,[taskId(did)]:source}});
    const due=()=>owner.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()-interval '1 second' where generation_id=any($1::uuid[])",[[cid,did]]);
    await due();fixture.controls.storageAckLost=true;
    try{await expect(poll()).rejects.toThrow("SYNTHETIC_LOST_WRITE_ACK");}finally{fixture.controls.storageAckLost=false;}
    const staged=await owner.query("select count(*)::int n from ai_private_publications where generation_id=any($1::uuid[])",[[cid,did]]);
    expect(staged.rows[0]?.n).toBe(2);
    expect((await owner.query("select status from ai_credit_reservations where generation_id=any($1::uuid[])",[[cid,did]])).rows.map(x=>x.status)).toEqual(["reserved","reserved"]);
    await due();await poll();await poll();
    const confirmed=await owner.query("select j.user_id,j.status,p.object_key,r.status charge from ai_generation_jobs j join ai_private_results p on p.generation_id=j.id join ai_credit_reservations r on r.generation_id=j.id where j.id=any($1::uuid[])",[[cid,did]]);
    expect(confirmed.rows).toHaveLength(2);for(const r of confirmed.rows){expect(r.status).toBe("completed");expect(r.charge).toBe("charged");expect(r.object_key).toContain("/"+r.user_id+"/");}
    expect((await owner.query("select quality_review_id from ai_confirmed_design_sources where generation_id=$1",[cid])).rows[0]?.quality_review_id).toBe(design.reviewId);
    expect((await owner.query("select state from ai_display_publications where generation_id=$1",[did])).rows[0]?.state).toBe("published");
    expect(calls).toBe(3);expect((await owner.query("select count(*)::int n from ai_operations.calls where capability='review'")).rows[0]?.n).toBe(3);
    expect((await owner.query("select count(*)::int n from agent_runtime_tasks where idempotency_key=any($1::text[])",[[cid,did]])).rows[0]?.n).toBe(2);
    for(const outcome of ["block","review","unknown"] as const){
      const command=fixture.createInput(),generation=command.idempotencyKey,artifact=randomUUID();
      const dataId=hash(JSON.stringify({scopeHash:scope,generationId:generation,artifactId:artifact}));
      outcomes.set(dataId,outcome);
      await repo.admit(fixture.foreign,captureAgentAppCommand("creative",command),policies.creative);
      await poll();
      const task=await owner.query("select id from agent_runtime_tasks where idempotency_key=$1",[generation]);
      const result=reviewedDesignWire({artifactId:artifact,sha256:hash(bytes),byteLength:bytes.length,contentType:"image/png"}).result;
      await py({complete:{[String(task.rows[0]!.id)]:result}});
      const revisit=()=>owner.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()-interval '1 second' where generation_id=$1",[generation]);
      await revisit();
      if(outcome==="unknown"){
        for(let i=0;i<2;i++){await expect(poll()).rejects.toThrow("AI_SAFETY_RESPONSE_UNKNOWN");await revisit();}
      }else{await poll();await revisit();await poll();}
      const row=(await owner.query(`select j.status,c.status charge,r.state review,r.decision,f.reason from ai_generation_jobs j
        join ai_credit_reservations c on c.generation_id=j.id join ai_agent_safety_reviews r on r.data_id=$2 left join ai_agent_app_failures f on f.generation_id=j.id where j.id=$1`,[generation,dataId])).rows[0];
      if(outcome==="unknown")expect(row).toMatchObject({status:"processing",charge:"reserved",review:"uncertain",decision:null,reason:null});
      else expect(row).toMatchObject({status:"failed",charge:"released",review:"completed",decision:outcome,reason:outcome==="block"?"content_rejected":"review_unavailable"});
      expect((await owner.query("select count(*)::int n from ai_private_results where generation_id=$1",[generation])).rows[0]?.n).toBe(0);
    }
    expect(calls).toBe(6);
    await expect(worker.query("update ai_private_results set state='revoked' where false")).rejects.toMatchObject({code:"42501"});
    script("rollback-agent-publication.sql");
    expect((await owner.query("select to_regnamespace('ido_agent_output') missing")).rows[0]?.missing).toBeNull();
    expect((await owner.query("select count(*)::int n from ai_private_results where generation_id=any($1::uuid[]) and state='active'",[[cid,did]])).rows[0]?.n).toBe(2);
    script("install-agent-publication.sql");script("install-agent-publication.sql");
  },300000);
  it("serves the original vehicle catalog and scopes personal vehicles to their owner",async()=>{
    const login=new URL(admin!);login.username=web;login.password=secret;
    const app=createPostgresDatabase({connectionString:login.href});
    try {
      script("install-agent-web-media.sql");script("install-agent-web-media.sql");
      await verifyAgentProcessLogin(app,{mode:"external",database:databaseName,role,release:"b".repeat(40)});
      await vehicleCatalogHttp(owner,app,fixture,()=>display.preflightVehicleTransfer!());
      script("rollback-agent-web-media.sql");
      expect((await owner.query("select to_regprocedure('ido_agent_runtime.owned_material(uuid)') removed")).rows[0]?.removed).toBeNull();
    } finally {await app.close();}
  });
  it("compares original admission and the ordinary Web role for try-on, wearable and vehicle applications",async()=>{
    const login=new URL(admin!);login.username=web;login.password=secret;const app=createPostgresDatabase({connectionString:login.href});
    try {
      script("install-agent-web-media.sql");
      await verifyAgentProcessLogin(app,{mode:"external",database:databaseName,role,release:"b".repeat(40)});
      await display.preflightSubmission();await display.preflightWearableDisplay();await display.preflightVehicleProduct();
      for(const file of ["install-web-consumer-identity.sql","install-designer-consumer-sessions.sql","install-designer-consumer-task-read.sql","install-agent-web-drafts.sql","install-designer-funding.sql","install-specialist-display-admission.sql","install-specialist-display-admission.sql","install-specialist-source-grants.sql","install-personal-vehicle-preview.sql","install-personal-photo-intake.sql","install-personal-photo-intake.sql"])script(file);
      await compareSpecialistAdmissions(owner,app,worker,fixture,display,creative,sourceId,specialistPorts,async(id,mode)=>{
        const asset=randomUUID(),href="https://assets.example/scene.png",bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=","base64");
        const hash=(v:string|Uint8Array)=>createHash("sha256").update(v).digest("hex"),kind=mode==="vehicle_product_v1"?"scene":"model_display";
        await py({complete:{[id]:{completion_state:"complete",generated_assets:[{asset_id:asset,kind,url:href,mime_type:"image/png",byte_length:bytes.length,content_sha256:hash(bytes)}],failed_assets:[],
          reviews:[{asset_id:asset,kind,review_id:randomUUID(),reference_sha256:hash(href),content_sha256:hash(bytes),reviewed:true,passed:true,core_design_preserved:true,product_structure_valid:true,
          presentation_intent_satisfied:true,score:.96,aesthetic_coherence:.96,scene_compliance_score:.96,product_fidelity_score:.96,missing_requirements:[],violations:[]}],decision:{primary_asset_id:asset}}}});
      });
      script("rollback-personal-photo-intake.sql");script("rollback-specialist-source-grants.sql");script("rollback-specialist-display-admission.sql");expect((await owner.query("select to_regprocedure('ido_agent_runtime.specialist_exists(uuid)') present")).rows[0]?.present).toBeNull();
    }finally{await app.close();}
  },180000);
  it("scopes a personal vehicle preview to the display lease, selected image and exact stored expiry",async()=>{
    const {seedPersonalVehicle,assertPersonalVehiclePreview}=await import("../fixtures/personal-vehicle-preview.ts");
    const login=new URL(admin!);login.username=web;login.password=secret;
    const app=createPostgresDatabase({connectionString:login.href});
    try{
      script("install-personal-vehicle-preview.sql");script("install-personal-vehicle-preview.sql");
      await verifyAgentProcessLogin(app,{mode:"external",database:databaseName,role,release:"b".repeat(40)});
      script("install-agent-web-media.sql");
      script("install-personal-photo-upload.sql");script("install-personal-photo-upload.sql");
      const {checkPersonalPhotoUpload}=await import("../fixtures/personal-photo-upload.ts");
      expect(await checkPersonalPhotoUpload(owner,owner,fixture.userId,fixture.foreign)).toBe("passed");
      expect(await checkPersonalPhotoUpload(owner,app,fixture.userId,fixture.foreign)).toBe("passed");
      const asset=await seedPersonalVehicle(owner,fixture.userId);
      const selection={id:asset.id,sha256:asset.sha256,revision:asset.revision};
      const command=captureAgentAppCommand("display",{idempotencyKey:randomUUID(),expectedPriceVersion:admittedDisplay.expectedPriceVersion,
        input:{...(admittedDisplay.input.display_agent as object),vehicle:selection}});
      const repo=createPostgresAgentAppTaskRepository(owner);
      await repo.admit(fixture.userId,command,{...fixture.policies.display,scopeHash:display.submissionScope!});
      await owner.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()+interval '2 hours' where generation_id<>$1",[command.id]);
      const claim=await createPostgresAgentAppTaskRepository(worker).claim("display",display.submissionScope!,"local-car-preview-check",120);
      expect(claim?.fence.generationId).toBe(command.id);
      await assertPersonalVehiclePreview({admin:owner,web:app,worker,claim:claim!,asset,otherUserId:fixture.foreign});
      script("rollback-personal-photo-upload.sql");script("rollback-personal-vehicle-preview.sql");
      expect((await owner.query("select to_regnamespace('ido_material_preview') removed")).rows[0]?.removed).toBeNull();
    }finally{await app.close();}
  },45000);
  it("processes mobile personal photos with the original reviewer and isolated scheduled runtime",async()=>{
    const {checkPersonPhotoMobileIntake}=await import("../fixtures/person-photo-mobile-intake.ts");
    const login=new URL(admin!);login.username=web;login.password=secret;
    const app=createPostgresDatabase({connectionString:login.href});
    try{
      for(const file of ["install-agent-web-media.sql","install-web-consumer-identity.sql","install-designer-consumer-sessions.sql","install-designer-consumer-task-read.sql","install-agent-web-drafts.sql","install-designer-funding.sql","install-specialist-display-admission.sql","install-personal-photo-intake.sql"])script(file);
      await verifyAgentProcessLogin(app,{mode:"external",database:databaseName,role,release:"b".repeat(40)});
      // Separate unrelated, pending local-fixture tasks from this review pass.
      await owner.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()+interval '1 hour' where next_check_at is not null and next_check_at<=clock_timestamp()");
      await checkPersonPhotoMobileIntake(owner,app,worker,fixture.userId,fixture.foreign,pass=>{
        const opts=fixture.runtimeOptions(),policies={creative:{...opts.policies.creative,scopeHash:creative.submissionScope!},display:{...opts.policies.display,scopeHash:display.submissionScope!}};
        const scheduler=createAgentAppRuntime({...opts,database:worker,policies,creative,display,creativeArtifacts:{...opts.creativeArtifacts,scopeHash:creative.submissionScope!},reviewPersonalPhoto:pass}).scheduler;
        return async()=>{try{return await scheduler.runOnce();}catch(e){if(e instanceof AggregateError)throw e.errors[0];throw e;}};
      });
      const {checkPhotoLeaseExpiry}=await import("../fixtures/person-photo-review-expiry.ts");
      await checkPhotoLeaseExpiry(owner,app,worker,fixture.userId,()=>script("rollback-personal-photo-intake.sql"));
    }finally{await app.close();}
  },90000);
  afterAll(async()=>{await stopTransport();await fixture?.close();await worker?.close();await owner?.close();});
});
