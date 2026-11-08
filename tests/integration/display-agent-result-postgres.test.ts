// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll,beforeAll,describe,expect,it,vi } from "vitest";
import type { Database,QueryExecutor } from "../../server/core/database.ts";
import type { PrivateResultStore } from "../../server/context/ai-private-result.ts";
import { privateResultKey } from "../../server/context/ai-private-result.ts";
import type { DisplayResultRepository,DisplayOutputKind } from "../../server/context/display-agent-result.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { confirmedDesignCandidateMigration } from "../../server/storage/postgres/confirmed-design-candidate.ts";
import { displayAgentSubmissionCandidateMigration } from "../../server/storage/postgres/display-agent-submission-candidate.ts";
import { displayAgentResultCandidateMigration } from "../../server/storage/postgres/display-agent-result-candidate.ts";
import { displayAgentCleanupCandidateMigration } from "../../server/storage/postgres/display-agent-cleanup-candidate.ts";
import { displayAgentReviewCandidateMigration } from "../../server/storage/postgres/display-agent-review-candidate.ts";
import { createPostgresDisplayResultRepository } from "../../server/storage/postgres/display-agent-result-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresPrivateCleanupRepository } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { createPostgresDisplayCleanupRepository } from "../../server/storage/postgres/display-agent-cleanup-repository.ts";
import { createDisplayAgentResultService } from "../../server/orchestration/display-agent-result-service.ts";
import { createDisplayResultAccessService } from "../../server/orchestration/display-agent-result-access.ts";
import { createDisplayAgentSubmissionService } from "../../server/orchestration/display-agent-submission-service.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import { createDisplayAgentStagingAdapter } from "../../server/integrations/display-agent-staging-adapter.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { displayPlatform } from "../fixtures/display-agent-platform.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";
import { displayPythonTransport } from "../fixtures/display-agent-python-transport.ts";

const url=process.env.DISPLAY_RESULT_TEST_DATABASE_URL;
if(url!==undefined&&url!=="postgresql://display_test:synthetic_only@127.0.0.1:56436/display_results")throw Error("ISOLATED_DISPLAY_RESULT_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("display private publication and credit authority",()=>{
 let database:Database;
 const cleanup:(()=>Promise<void>)[]=[];
 beforeAll(async()=>{
  database=createPostgresDatabase({connectionString:url!});
  await applyPostgresMigrations(database,[...privateStorageCandidateMigrations,confirmedDesignCandidateMigration,displayAgentSubmissionCandidateMigration,displayAgentResultCandidateMigration,displayAgentCleanupCandidateMigration,displayAgentReviewCandidateMigration]);
 },30000);
 afterAll(async()=>{for(const close of cleanup)await close();await database?.close();});
 async function fixture(outputs?:readonly DisplayOutputKind[]){
  const h=await displayPlatform(database,outputs);cleanup.push(h.source.close);
  const submitted=await h.service.submit(h.fence,h.intent),wire=displayResultWire(submitted.submission);
  const agent={submissionScope:h.transport.agent.submissionScope,completedResult:vi.fn(async()=>wire.snapshot)};
  const artifacts=createDisplayAgentArtifactAdapter({allowedOrigins:["https://assets.example"],retentionMs:3600000,fetcher:wire.fetcher});
  const review={review:vi.fn(async(meta:{sha256:string})=>({decision:"allow" as "allow"|"block",sha256:meta.sha256,reviewId:randomUUID(),policyVersion:"synthetic-display-review"}))};
  const repository=createPostgresDisplayResultRepository(database);
  const service=(repo:DisplayResultRepository=repository,storage:PrivateResultStore=h.source.storage)=>createDisplayAgentResultService({submissions:h.repository,agent,artifacts,review,repository:repo,storage});
  return {...h,wire,agent,review,resultRepository:repository,publisher:service};
 }
 it("publishes all selected images privately and settles one original reservation once",async()=>{
  const h=await fixture(),before=await h.credit();
  const result=await h.publisher().publish(h.fence);expect(result.status).toBe("completed");
  const saved=(await h.resultRepository.find(h.source.userId,h.generationId))!;
  expect(saved.assets).toHaveLength(2);
  for(const asset of saved.assets){
   const authorized=await h.resultRepository.authorize(h.source.userId,h.generationId,asset.assetId);
   expect(authorized.objectKey).toBe(privateResultKey(asset));
   const content=await createDisplayResultAccessService(h.resultRepository,h.source.storage).read(h.source.userId,h.generationId,asset.assetId);
   expect(content.bytes.byteLength).toBe(asset.byteLength);expect(content.contentType).toBe("image/png");
   await expect(h.resultRepository.authorize(h.source.foreignUserId,h.generationId,asset.assetId)).rejects.toThrow();
  }
  expect(result.image_url).toBe(`/api/ai/private-results/${h.generationId}/content`);
  expect(await h.credit()).toMatchObject({reserved_credits:Number(before.reserved_credits)-2,lifetime_charged_credits:Number(before.lifetime_charged_credits)+2});
  const after=await h.credit();await h.publisher().publish(h.fence);expect(await h.credit()).toEqual(after);
  expect(h.agent.completedResult).toHaveBeenCalledOnce();expect(h.review.review).toHaveBeenCalledTimes(2);expect(h.wire.fetcher).toHaveBeenCalledTimes(2);
  await expect(database.query("update ai_display_publications set manifest_json=manifest_json||' ' where generation_id=$1::uuid",[h.generationId])).rejects.toThrow("AI_DISPLAY_PUBLICATION_IMMUTABLE");
 });
 it("recovers committed settlement after acknowledgement loss without downloads, writes or another charge",async()=>{
  const h=await fixture(),faulty={...h.resultRepository,async complete(...args:Parameters<DisplayResultRepository["complete"]>){await h.resultRepository.complete(...args);throw Error("SYNTHETIC_COMMIT_ACK_LOST");}};
  await expect(h.publisher(faulty).publish(h.fence)).rejects.toThrow("SYNTHETIC_COMMIT_ACK_LOST");
  const after=await h.credit(),writes=h.source.object.calls.filter(c=>c.operation==="put").length;
  const reconnected=createPostgresDatabase({connectionString:url!});
  try{const restored=await h.publisher(createPostgresDisplayResultRepository(reconnected)).resume(h.source.userId,h.generationId,"display-recovery",300);
   expect(restored.status).toBe("completed");expect(await h.credit()).toEqual(after);
   expect(h.source.object.calls.filter(c=>c.operation==="put")).toHaveLength(writes);expect(h.wire.fetcher).toHaveBeenCalledTimes(2);
  }finally{await reconnected.close();}
 });
 it.each([["scene"],["model_display","scene","poster"]] as DisplayOutputKind[][])("publishes the complete selected package %j",async(...outputs)=>{
  const h=await fixture(outputs),before=await h.credit();
  await h.publisher().publish(h.fence);
  const saved=(await h.resultRepository.find(h.source.userId,h.generationId))!;
  expect(saved.assets.map(a=>a.kind).sort()).toEqual([...outputs].sort());
  expect(await h.credit()).toMatchObject({reserved_credits:0,lifetime_charged_credits:Number(before.lifetime_charged_credits)+2});
 });
 it("rolls back publication and credits together when final private registration fails",async()=>{
  const h=await fixture(),before=await h.credit();
  const wrapped=(tx:QueryExecutor):QueryExecutor=>({async query<Row extends object>(sql:string,params?:readonly unknown[]){
   const result=await tx.query<Row>(sql,params);
   if(sql.includes("insert into ai_private_results(")&&params?.includes(h.generationId))throw Error("SYNTHETIC_REGISTRATION_FAILURE");
   return result;
  }});
  const fault:Database={query:(sql,p)=>wrapped(database).query(sql,p),run:fn=>database.run(tx=>fn(wrapped(tx))),health:()=>database.health(),close:async()=>{}};
  await expect(h.publisher(createPostgresDisplayResultRepository(fault)).publish(h.fence)).rejects.toThrow("SYNTHETIC_REGISTRATION_FAILURE");
  expect(await h.credit()).toEqual(before);expect((await h.generations.findJob(h.source.userId,h.generationId))?.status).toBe("processing");
  expect((await database.query("select state from ai_display_publications where generation_id=$1::uuid",[h.generationId])).rows).toEqual([{state:"prepared"}]);
  expect((await h.publisher().resume(h.source.userId,h.generationId,h.fence.workerId,300)).status).toBe("completed");
  expect(h.wire.fetcher).toHaveBeenCalledTimes(2);
 });
 it("recovers fully written objects after restart and expired lease with concurrent recovery",async()=>{
  const h=await fixture(),before=await h.credit();
  await expect(h.publisher({...h.resultRepository,async complete(){throw Error("SYNTHETIC_STOP_BEFORE_COMMIT");}}).publish(h.fence)).rejects.toThrow();
  expect(await h.credit()).toEqual(before);
  await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid",[h.generationId]);
  const restored=await Promise.allSettled(["restore-a","restore-b"].map(worker=>h.publisher().resume(h.source.userId,h.generationId,worker,300)));
  expect(restored.some(r=>r.status==="fulfilled")).toBe(true);
  expect(await h.credit()).toMatchObject({reserved_credits:0,lifetime_charged_credits:Number(before.lifetime_charged_credits)+2});
  expect(h.agent.completedResult).toHaveBeenCalledOnce();expect(h.wire.fetcher).toHaveBeenCalledTimes(2);
 });
 it("never publishes or charges an incomplete object set, and does not generate replacements",async()=>{
  const h=await fixture(),before=await h.credit();let writes=0;
  const storage={...h.source.storage,async write(...args:Parameters<PrivateResultStore["write"]>){if(++writes===2)throw Error("SYNTHETIC_SECOND_WRITE_FAILED");return h.source.storage.write(...args);}};
  await expect(h.publisher(h.resultRepository,storage).publish(h.fence)).rejects.toThrow("SYNTHETIC_SECOND_WRITE_FAILED");
  const saved=(await h.resultRepository.find(h.source.userId,h.generationId))!;expect(saved.assets).toHaveLength(2);
  await expect(h.publisher().resume(h.source.userId,h.generationId,h.fence.workerId,300)).rejects.toThrow();
  expect(await h.credit()).toEqual(before);expect((await h.generations.findJob(h.source.userId,h.generationId))?.status).toBe("processing");
  expect(h.agent.completedResult).toHaveBeenCalledOnce();expect(h.review.review).toHaveBeenCalledTimes(2);expect(h.wire.fetcher).toHaveBeenCalledTimes(2);
  await expect(h.resultRepository.authorize(h.source.userId,h.generationId,saved.primaryAssetId)).rejects.toThrow();
 });
 it.each(["partial","moderation","changed-pixels"])("rejects %s before preparing private objects or settling",async fault=>{
  const h=await fixture(),before=await h.credit();
  if(fault==="partial")h.wire.result.completion_state="partial";
  if(fault==="moderation")h.review.review.mockImplementation(async meta=>({decision:"block",sha256:meta.sha256,reviewId:randomUUID(),policyVersion:"synthetic-block"}));
  if(fault==="changed-pixels")h.wire.fetcher.mockResolvedValue(new Response("changed",{headers:{"Content-Type":"image/png"}}));
  await expect(h.publisher().publish(h.fence)).rejects.toThrow();
  expect(await h.resultRepository.find(h.source.userId,h.generationId)).toBeNull();expect(await h.credit()).toEqual(before);
  expect((await database.query("select * from ai_private_publications where generation_id=$1::uuid",[h.generationId])).rows).toHaveLength(0);
  if(fault!=="changed-pixels"){
   h.wire.result.completion_state="complete";
   h.review.review.mockImplementation(async meta=>({decision:"allow",sha256:meta.sha256,reviewId:randomUUID(),policyVersion:"synthetic-allow"}));
   await expect(h.publisher().publish(h.fence)).rejects.toThrow();
   const tasks=(await database.query("select reason,state from ai_display_result_reviews where generation_id=$1::uuid",[h.generationId])).rows;
   expect(tasks).toEqual([{reason:fault==="partial"?"AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW":"AI_DISPLAY_CONTENT_REVIEW_REQUIRED",state:"needs_review"}]);
   expect(await h.resultRepository.findReview(h.source.foreignUserId,h.generationId)).toBeNull();
   expect(await h.resultRepository.findReview(h.source.userId,h.generationId)).toEqual(tasks[0]);
   expect(await h.resultRepository.find(h.source.userId,h.generationId)).toBeNull();
   expect(await h.credit()).toEqual(before);
  }
 });
 it("blocks generic completion and rolls back a publishing marker without atomic completion",async()=>{
  const h=await fixture();await expect(h.publisher({...h.resultRepository,async complete(){throw Error("SYNTHETIC_HOLD");}}).publish(h.fence)).rejects.toThrow();
  const saved=(await h.resultRepository.find(h.source.userId,h.generationId))!,primary=saved.assets.find(a=>a.assetId===saved.primaryAssetId)!;
  await expect(h.generations.complete(h.fence,{imageUrl:`/api/ai/private-results/${h.generationId}/content`,storagePath:privateResultKey(primary),provider:"presentation-agent",model:"synthetic",mode:"live"})).rejects.toThrow("AI_DISPLAY_RESULT_AUTHORITY_REQUIRED");
  await expect(database.query("update ai_display_publications set state='publishing' where generation_id=$1::uuid",[h.generationId])).rejects.toThrow("AI_DISPLAY_PUBLICATION_COMMIT_INCOMPLETE");
 });
 it("rechecks revocation before recovery reads and does not restore deleted access",async()=>{
  const h=await fixture();await h.publisher().publish(h.fence);
  await createPostgresPrivateResultRepository(database).revoke(h.source.userId,h.generationId);
  const read=vi.fn(h.source.storage.read),storage={...h.source.storage,read};
  await expect(h.publisher(h.resultRepository,storage).publish(h.fence)).rejects.toThrow();expect(read).not.toHaveBeenCalled();
  const saved=(await h.resultRepository.find(h.source.userId,h.generationId))!;
  for(const asset of saved.assets)await expect(h.resultRepository.authorize(h.source.userId,h.generationId,asset.assetId)).rejects.toThrow();
 });
 it("refuses publication if deletion races the final object write",async()=>{
  const h=await fixture(),before=await h.credit();let written=0;
  h.source.object.controls.before=async operation=>{
   if(operation==="put"&&++written===2)await createPostgresPrivateResultRepository(database).revoke(h.source.userId,h.generationId);
  };
  await expect(h.publisher().publish(h.fence)).rejects.toThrow();expect(await h.credit()).toEqual(before);
  const saved=(await h.resultRepository.find(h.source.userId,h.generationId))!;
  for(const asset of saved.assets)await expect(h.resultRepository.authorize(h.source.userId,h.generationId,asset.assetId)).rejects.toThrow();
 });
 it("does not expose a supplementary image when access is revoked during its read",async()=>{
  const h=await fixture();await h.publisher().publish(h.fence);
  const saved=(await h.resultRepository.find(h.source.userId,h.generationId))!,secondary=saved.assets.find(a=>a.assetId!==saved.primaryAssetId)!;
  const reader={...h.source.storage,async read(...args:Parameters<PrivateResultStore["read"]>){
   const bytes=await h.source.storage.read(...args);await createPostgresPrivateResultRepository(database).revoke(h.source.userId,h.generationId);return bytes;
  }};
  await expect(createDisplayResultAccessService(h.resultRepository,reader).read(h.source.userId,h.generationId,secondary.assetId)).rejects.toThrow();
 });
 it.skipIf(!process.env.DISPLAY_AGENT_TEST_PYTHON)("publishes byte-bound results produced by the original Python Agent and durable API",async()=>{
  const h=await displayPlatform(database);cleanup.push(h.source.close);
  const bridge=await displayPythonTransport(process.env.DISPLAY_AGENT_TEST_PYTHON!);
  try{
   const agent=createDisplayAgentStagingAdapter(h.transport.environment,bridge.fetcher);
   await createDisplayAgentSubmissionService(h.repository,h.prepare,agent).submit(h.fence,h.intent);
   expect(await bridge.drain()).toEqual({scanned:1,provider_calls:2});
   const repository=createPostgresDisplayResultRepository(database);
   const publisher=createDisplayAgentResultService({submissions:h.repository,agent,repository,storage:h.source.storage,
    artifacts:createDisplayAgentArtifactAdapter({allowedOrigins:["https://assets.example"],retentionMs:3600000,fetcher:bridge.download}),
    review:{async review(meta){return {decision:"allow",sha256:meta.sha256,reviewId:randomUUID(),policyVersion:"synthetic-safety"};}}});
   expect((await publisher.publish(h.fence)).status).toBe("completed");
   expect((await repository.find(h.source.userId,h.generationId))?.assets).toHaveLength(2);
   expect(await h.credit()).toMatchObject({reserved_credits:0,lifetime_charged_credits:3});
  }finally{await bridge.close();}
 },60000);
 it("revokes every asset immediately and cleans primary plus supplementary objects after the real grace period",async()=>{
  const h=await fixture();await h.publisher().publish(h.fence);
  const saved=(await h.resultRepository.find(h.source.userId,h.generationId))!;
  await createPostgresPrivateResultRepository(database).revoke(h.source.userId,h.generationId);
  for(const asset of saved.assets)await expect(h.resultRepository.authorize(h.source.userId,h.generationId,asset.assetId)).rejects.toThrow();
  const wrapped=(tx:QueryExecutor):QueryExecutor=>({query:<Row extends object>(sql:string,parameters?:readonly unknown[])=>
   tx.query<Row>(sql.replace("where s.eligible_at<=clock_timestamp()",`where s.eligible_at<=clock_timestamp() and s.generation_id='${h.generationId}'::uuid`),parameters)});
  const scoped:Database={query:(sql,p)=>wrapped(database).query(sql,p),run:fn=>database.run(tx=>fn(wrapped(tx))),health:()=>database.health(),close:async()=>{}};
  const extra=createPrivateCleanupService(createPostgresDisplayCleanupRepository(scoped),h.source.storage);
  expect(await extra.processNext("display-cleaner",300)).toBeNull();
  await database.query("select pg_sleep(greatest(0,extract(epoch from (eligible_at-clock_timestamp())))+0.05) from ai_display_cleanup_sources where generation_id=$1::uuid",[h.generationId]);
  const primary=createPrivateCleanupService(createPostgresPrivateCleanupRepository(scoped),h.source.storage);
  await extra.processNext("display-cleaner",300);await primary.processNext("display-primary-cleaner",300);
  for(const asset of saved.assets){
   await expect(h.source.storage.read(privateResultKey(asset),{signal:new AbortController().signal,maxBytes:8388608,storageIdentity:asset.storageIdentity})).rejects.toThrow();
  }
  expect((await database.query("select state from ai_display_cleanup_jobs where generation_id=$1::uuid",[h.generationId])).rows).toEqual([{state:"absence_observed"}]);
 },90000);
});
