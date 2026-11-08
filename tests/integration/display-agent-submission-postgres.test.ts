// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll,beforeAll,describe,expect,it,vi } from "vitest";
import type { Database,QueryExecutor } from "../../server/core/database.ts";
import { assessGenerationSafety,generationAttemptFence } from "../../server/context/ai-generation.ts";
import { captureDisplayIntent,type DisplaySubmissionRepository } from "../../server/context/display-agent-submission.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { confirmedDesignCandidateMigration } from "../../server/storage/postgres/confirmed-design-candidate.ts";
import { displayAgentSubmissionCandidateMigration } from "../../server/storage/postgres/display-agent-submission-candidate.ts";
import { createPostgresConfirmedDesignRepository } from "../../server/storage/postgres/confirmed-design-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresDisplayPreparationRepository } from "../../server/storage/postgres/confirmed-design-display-repository.ts";
import { createPostgresDisplaySubmissionRepository } from "../../server/storage/postgres/display-agent-submission-repository.ts";
import { createDisplayAgentPreparationService } from "../../server/orchestration/display-agent-preparation-service.ts";
import { createDisplayAgentSubmissionService } from "../../server/orchestration/display-agent-submission-service.ts";
import { createDisplayVehicleReferenceService } from "../../server/orchestration/display-vehicle-reference-service.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { privateStorageLifecycle } from "../fixtures/ai-private-storage-lifecycle.ts";
import { displayTransport,displayWire } from "../fixtures/display-agent-submission.ts";
import { displayPythonTransport } from "../fixtures/display-agent-python-transport.ts";
import { createDisplayAgentStagingAdapter } from "../../server/integrations/display-agent-staging-adapter.ts";

const url=process.env.DISPLAY_DISPATCH_TEST_DATABASE_URL;
if(url!==undefined&&url!=="postgresql://display_test:synthetic_only@127.0.0.1:56435/display_dispatch")throw Error("ISOLATED_DISPLAY_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("DisplayAgent durable platform dispatch",()=>{
 let database:Database;
 const cleanup:(()=>Promise<void>)[]=[];
 beforeAll(async()=>{database=createPostgresDatabase({connectionString:url!});
  await applyPostgresMigrations(database,[...privateStorageCandidateMigrations,confirmedDesignCandidateMigration,displayAgentSubmissionCandidateMigration]);
 },30000);
 afterAll(async()=>{for(const close of cleanup)await close();await database?.close();});
 async function fixture(vehicleMode=false){
  const source=await privateStorageLifecycle(database,undefined,randomUUID());cleanup.push(source.close);
  await source.expire();await source.fresh().scheduler.runOnce();
  expect((await source.state()).job?.status).toBe("completed");
  const wire=displayWire(),designs=createPostgresConfirmedDesignRepository(database);
  const identity=vehicleMode?{...wire.record.identity_fingerprint,specialist_skill_id:"category.vehicle_wrap.body_wrap",product_form:"汽车车身贴膜"}:wire.record.identity_fingerprint;
  const brief={...wire.record.design_brief,identity_fingerprint:identity};
  const saved=await designs.registerReviewedSource({generationId:source.generationId,userId:source.userId,projectId:source.artifact.projectId,
   taskId:source.artifact.taskId,taskVersion:3,briefJson:JSON.stringify(brief),identityJson:JSON.stringify(identity),
   assetSha256:source.artifact.sha256,qualityReviewId:randomUUID()});
  const confirmed=await designs.confirm(source.userId,{generationId:source.generationId,taskId:source.artifact.taskId,taskVersion:3,identitySha256:saved.identitySha256,idempotencyKey:randomUUID()});
  const vehicle={id:randomUUID(),sha256:"e".repeat(64),revision:"v1"};
  const intent=captureDisplayIntent({...wire.intent,...(vehicleMode?{modelId:null,vehicle}:{}),projectId:source.artifact.projectId,selection:{...wire.intent.selection,
   ...(vehicleMode?{outputs:["scene"] as const}:{}),confirmationId:confirmed.confirmationId,sourceTaskId:source.artifact.taskId,identityFingerprintSha256:saved.identitySha256}});
  const generationId=randomUUID();
  const wrapped=(tx:QueryExecutor):QueryExecutor=>({query:<Row extends object>(sql:string,p?:readonly unknown[])=>
   tx.query<Row>(sql.replace("where status='queued' and available_at",`where id='${generationId}'::uuid and status='queued' and available_at`),p)});
  const scoped:Database={query:(sql,p)=>wrapped(database).query(sql,p),run:fn=>database.run(tx=>fn(wrapped(tx))),health:()=>database.health(),close:async()=>{}};
  const generations=createPostgresAiGenerationRepository(scoped);
  await generations.admit(source.userId,{id:generationId,kind:"scene",prompt:"synthetic display",input:{display_agent:intent},fingerprint:"d".repeat(64),priceVersion:"synthetic-display",estimatedCredits:2,
   provider:"presentation-agent",model:"synthetic",mode:"live",safety:assessGenerationSafety({})});
  await database.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid",[generationId,intent.projectId]);
  const job=await generations.claimNext("display-test",300),fence=generationAttemptFence(job!,"display-test");
  let tickets=0;
  const vehicleReference={...vehicle,kind:"personal" as const,ownerId:source.userId,mimeType:"image/png" as const,byteLength:100,expiresAt:null};
  const vehicles=createDisplayVehicleReferenceService({async resolve(){return vehicleReference;}},{async issue(){return {url:"https://synthetic.invalid/car",sha256:vehicle.sha256,expiresAt:new Date(Date.now()+600000).toISOString()};}});
  const prepare=createDisplayAgentPreparationService(createPostgresDisplayPreparationRepository(database,{async issue(result){return {url:`https://synthetic.invalid/design?ticket=${++tickets}`,expiresAt:result.expiresAt};}}),
   createPostgresPrivateResultRepository(database),{async resolve(){return {url:"https://synthetic.invalid/owned-model"};}},vehicles);
  const transport=displayTransport(),repository=createPostgresDisplaySubmissionRepository(database);
  const agent=vehicleMode?{...transport.agent,async preflightVehicleTransfer(){}}:transport.agent;
  const service=(repo:DisplaySubmissionRepository=repository)=>createDisplayAgentSubmissionService(repo,prepare,agent);
  const credit=async()=>({account:(await database.query("select available_credits,reserved_credits,lifetime_charged_credits from ai_credit_accounts where user_id=$1::uuid",[source.userId])).rows[0],
   reservations:(await database.query("select attempt_count,status,credits from ai_credit_reservations where generation_id=$1::uuid",[generationId])).rows});
  return {source,intent,generationId,fence,repository,service,prepare,generations,transport,credit};
 }
 it("persists one owned vehicle and the original film in the immutable submission",async()=>{
  const h=await fixture(true),result=await h.service().submit(h.fence,h.intent);
  expect(result.dispatched).toBe(true);
  const body=JSON.parse(result.submission.requestBody);
  expect(body.vehicle_transfer).toMatchObject({contract_version:"vehicle_transfer_v1",content_sha256:h.intent.vehicle!.sha256,asset:{url:"https://synthetic.invalid/car"}});
  expect(JSON.parse(result.submission.intentJson)).toEqual(h.intent);
  expect((await h.service().reconcile(h.source.userId,h.generationId)).submission.state).toBe("bound");
 });
 it("dispatches once concurrently, binds confirmation and existing credits, and survives reconnect",async()=>{
  const h=await fixture(),before=await h.credit();
  const results=await Promise.all(Array.from({length:6},()=>h.service().submit(h.fence,h.intent)));
  expect(results.filter(r=>r.dispatched)).toHaveLength(1);
  expect(h.transport.fetcher.mock.calls.filter(([,o])=>o?.method==="POST")).toHaveLength(1);
  const fresh=createPostgresDatabase({connectionString:url!});
  try{
   const recovered=await h.service(createPostgresDisplaySubmissionRepository(fresh)).reconcile(h.source.userId,h.generationId);
   expect(recovered.submission).toMatchObject({state:"bound",taskId:h.transport.taskId,intentJson:JSON.stringify(h.intent)});
   expect(recovered.task).toEqual({taskId:h.transport.taskId,taskVersion:3,status:"completed"});
   expect(await h.credit()).toEqual(before);expect((await h.generations.findJob(h.source.userId,h.generationId))?.status).toBe("processing");
  }finally{await fresh.close();}
  expect(await h.repository.find(h.source.foreignUserId,h.generationId)).toBeNull();
  await expect(h.service().reconcile(h.source.foreignUserId,h.generationId)).rejects.toMatchObject({statusCode:404});
 });
 it("recovers a lost receipt with GET only, including after lease expiry",async()=>{
  const h=await fixture();h.transport.controls.loseReceipt=true;
  await expect(h.service().submit(h.fence,h.intent)).rejects.toMatchObject({code:"AI_DISPLAY_SUBMISSION_OUTCOME_UNKNOWN"});
  expect((await h.repository.find(h.source.userId,h.generationId))?.state).toBe("outcome_unknown");
  await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid",[h.generationId]);
  expect((await h.service().submit(h.fence,h.intent)).dispatched).toBe(false);
  expect((await h.service().reconcile(h.source.userId,h.generationId)).submission.state).toBe("bound");
  expect(h.transport.fetcher.mock.calls.filter(([,o])=>o?.method==="POST")).toHaveLength(1);
 });
 it("preserves unknown receipt on 404 or digest mismatch without another POST",async()=>{
  const h=await fixture();h.transport.controls.loseReceipt=true;
  await expect(h.service().submit(h.fence,h.intent)).rejects.toThrow();
  h.transport.controls.notFound=true;expect((await h.service().reconcile(h.source.userId,h.generationId)).task).toBeNull();
  h.transport.controls.notFound=false;h.transport.controls.wrongDigest=true;
  await expect(h.service().reconcile(h.source.userId,h.generationId)).rejects.toMatchObject({code:"AI_DISPLAY_RECEIPT_MISMATCH"});
  expect((await h.repository.find(h.source.userId,h.generationId))?.state).toBe("outcome_unknown");
  expect(h.transport.fetcher.mock.calls.filter(([,o])=>o?.method==="POST")).toHaveLength(1);
 });
 it("retains a committed binding when its database acknowledgement is lost",async()=>{
  const h=await fixture();
  const faulty={...h.repository,async bind(...args:Parameters<DisplaySubmissionRepository["bind"]>){await h.repository.bind(...args);throw Error("SYNTHETIC_BIND_ACK_LOST");}};
  await expect(h.service(faulty).submit(h.fence,h.intent)).rejects.toMatchObject({code:"AI_DISPLAY_SUBMISSION_OUTCOME_UNKNOWN"});
  expect((await h.repository.find(h.source.userId,h.generationId))?.state).toBe("bound");
  expect((await h.service().reconcile(h.source.userId,h.generationId)).task?.taskId).toBe(h.transport.taskId);
 });
 it.each(["lease","reservation","project","admission","revocation"])("rejects invalid %s before any upstream POST",async fault=>{
  const h=await fixture();
  if(fault==="lease")await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid",[h.generationId]);
  if(fault==="reservation")await database.query("delete from ai_credit_reservations where generation_id=$1::uuid",[h.generationId]);
  if(fault==="project")await database.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid",[h.generationId,randomUUID()]);
  if(fault==="admission")await database.query("update ai_generation_jobs set input='{}'::jsonb where id=$1::uuid",[h.generationId]);
  if(fault==="revocation")await createPostgresPrivateResultRepository(database).revoke(h.source.userId,h.source.generationId);
  await expect(h.service().submit(h.fence,h.intent)).rejects.toThrow();
  expect(h.transport.fetcher.mock.calls.filter(([,o])=>o?.method==="POST")).toHaveLength(0);
  expect(await h.repository.find(h.source.userId,h.generationId)).toBeNull();
 });
 it("rechecks source revocation between preparation and claim",async()=>{
  const h=await fixture();
  const revoked={...h.repository,async claim(...args:Parameters<DisplaySubmissionRepository["claim"]>){
   await createPostgresPrivateResultRepository(database).revoke(h.source.userId,h.source.generationId);return h.repository.claim(...args);
  }};
  await expect(h.service(revoked).submit(h.fence,h.intent)).rejects.toThrow("AI_DISPLAY_DISPATCH_AUTHORITY_INVALID");
  expect((await h.repository.find(h.source.userId,h.generationId))?.state).toBe("prepared");
  expect(h.transport.fetcher.mock.calls.filter(([,o])=>o?.method==="POST")).toHaveLength(0);
 });
 it("freezes intent, rejects altered SQL and blocks generic terminal settlement",async()=>{
  const h=await fixture();await h.service().submit(h.fence,h.intent);const before=await h.credit();
  await expect(h.service().submit(h.fence,{...h.intent,selection:{...h.intent.selection,scene:"changed"}})).rejects.toMatchObject({code:"AI_DISPLAY_INTENT_CONFLICT"});
  await expect(database.query("update ai_display_agent_submissions set request_body=request_body||' ' where generation_id=$1::uuid",[h.generationId])).rejects.toThrow("AI_DISPLAY_SUBMISSION_IMMUTABLE");
  await expect(h.generations.fail(h.fence,{code:"SYNTHETIC_FAILURE",message:"synthetic",retryable:false})).rejects.toThrow("AI_DISPLAY_RESULT_AUTHORITY_REQUIRED");
  expect(await h.credit()).toEqual(before);
  await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid",[h.generationId]);
  const isolated=createPostgresAiGenerationRepository(database,{excludePrivateOwnedJobs:true,excludeDisplayOwnedJobs:true});
  expect((await isolated.recoverStale(new Date().toISOString())).some(job=>job.id===h.generationId)).toBe(false);
  expect(await h.credit()).toEqual(before);
 });
 it("does not retry an expired committed design reference with refreshed bytes",async()=>{
  const h=await fixture();
  const prepare=vi.fn(h.prepare.prepare);
  const paused={...h.repository,async claim(){throw Error("SYNTHETIC_STOP_BEFORE_DISPATCH");}};
  await expect(createDisplayAgentSubmissionService(paused,{...h.prepare,prepare},h.transport.agent).submit(h.fence,h.intent)).rejects.toThrow();
  const original=(await h.repository.find(h.source.userId,h.generationId))!;
  const currentDate=Date.now();const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse(original.designReferenceExpiresAt)+1);
  try{await expect(h.service().submit(h.fence,h.intent)).rejects.toMatchObject({code:"AI_DISPLAY_DESIGN_REFERENCE_EXPIRED"});}
  finally{clock.mockRestore();expect(Date.now()).toBeGreaterThanOrEqual(currentDate);}
  expect((await h.repository.find(h.source.userId,h.generationId))?.requestBody).toBe(original.requestBody);
  expect((await h.repository.find(h.source.userId,h.generationId))?.state).toBe("prepared");
  expect((await h.generations.findJob(h.source.userId,h.generationId))?.provider_invoked).toBe(false);
  expect(prepare).toHaveBeenCalledOnce();expect(h.transport.fetcher.mock.calls.filter(([,o])=>o?.method==="POST")).toHaveLength(0);
 });
 it("rechecks access to the selected model before dispatching stored work",async()=>{
  const h=await fixture(),paused={...h.repository,async claim(){throw Error("SYNTHETIC_PAUSE");}};
  await expect(h.service(paused).submit(h.fence,h.intent)).rejects.toThrow();
  const denied=createDisplayAgentPreparationService({resolve:async()=>null},createPostgresPrivateResultRepository(database),{resolve:async()=>null});
  await expect(createDisplayAgentSubmissionService(h.repository,denied,h.transport.agent).submit(h.fence,h.intent)).rejects.toMatchObject({code:"AI_DISPLAY_DESIGN_UNAVAILABLE"});
  expect((await h.repository.find(h.source.userId,h.generationId))?.state).toBe("prepared");
  expect(h.transport.fetcher.mock.calls.filter(([,o])=>o?.method==="POST")).toHaveLength(0);
 });
 it.skipIf(!process.env.DISPLAY_AGENT_TEST_PYTHON)("passes platform bytes through the original Python API, durable queue, execution and receipt lookup",async()=>{
  const h=await fixture(),before=await h.credit(),bridge=await displayPythonTransport(process.env.DISPLAY_AGENT_TEST_PYTHON!);
  try{
   const fetcher=vi.fn(bridge.fetcher),agent=createDisplayAgentStagingAdapter(h.transport.environment,fetcher);
   const service=createDisplayAgentSubmissionService(h.repository,h.prepare,agent);
   const submitted=await service.submit(h.fence,h.intent);
   expect(submitted.submission.state).toBe("bound");
   expect((await service.reconcile(h.source.userId,h.generationId)).task?.status).toBe("queued");
   expect(await bridge.drain()).toEqual({scanned:1,provider_calls:2});
   const completed=await service.reconcile(h.source.userId,h.generationId);
   expect(completed.task).toMatchObject({taskId:submitted.submission.taskId,taskVersion:3,status:"completed"});
   expect((await service.submit(h.fence,h.intent)).dispatched).toBe(false);
   expect(await bridge.drain()).toEqual({scanned:0,provider_calls:2});
   expect(fetcher.mock.calls.filter(([,o])=>o?.method==="POST")).toHaveLength(1);
   expect(await h.credit()).toEqual(before);
  }finally{await bridge.close();}
 },60000);
});
