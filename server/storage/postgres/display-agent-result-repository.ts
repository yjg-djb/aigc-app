import {finishPublication,originalPublication,publicationLease,registerManifest} from "../../candidates/agent-publication-db.ts";
import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import {readConsumerManifest} from "./consumer-private-result.ts";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { captureDisplayManifest,assertDisplayResultBinding,displayPrimary,displayResultError,type DisplayResultManifest,type DisplayResultRepository,type DisplayResultReviewReason } from "../../context/display-agent-result.ts";
import { privatePublicationFence } from "../../context/ai-private-publication.ts";
import { privateResultId,privateResultKey,validatePrivateResult } from "../../context/ai-private-result.ts";
import { assertPrivateStorageIdentity } from "../../context/ai-private-storage-identity.ts";
import { createPostgresPrivatePublicationRepository } from "./ai-private-publication-repository.ts";
import { createPostgresPrivateResultRepository } from "./ai-private-result-repository.ts";
import { createPostgresDisplaySubmissionRepository } from "./display-agent-submission-repository.ts";

export function createPostgresDisplayResultRepository(database:Database):DisplayResultRepository {
 const scoped=(tx:QueryExecutor):Database=>({query:(sql,p)=>tx.query(sql,p),run:fn=>fn(tx),health:()=>database.health(),close:async()=>{}});
 async function review(tx:QueryExecutor,user:string,id:string){
  if(tx===database && isAgentSchedulerDatabase(database))return (await database.query<{reason:DisplayResultReviewReason;state:"needs_review"}>("select reason,state from ido_agent_output.review_hold($1,$2,$3,$4,$5,$6)",agentExecutionLease(user,id))).rows[0]??null;
  return (await tx.query<{reason:DisplayResultReviewReason;state:"needs_review"}>("select reason,state from ai_display_result_reviews where generation_id=$1::uuid and user_id=$2::uuid",[privateResultId(id),privateResultId(user)])).rows[0]??null;
 }
 async function assertNoReview(tx:QueryExecutor,user:string,id:string){const pending=await review(tx,user,id);if(pending)throw displayResultError(pending.reason,409);}
 async function find(tx:QueryExecutor,user:string,id:string){
  const row=(await tx.query<{manifest_json:string;state:string}>("select manifest_json,state from ai_display_publications where generation_id=$1::uuid and user_id=$2::uuid",[privateResultId(id),privateResultId(user)])).rows[0];
  return row?{manifest:captureDisplayManifest(JSON.parse(row.manifest_json) as DisplayResultManifest),state:row.state}:null;
 }
 return {
  async assertAttempt(fence){if(isAgentSchedulerDatabase(database)){
    await database.query("select (ido_agent_execution.assert_lease($1,$2,$3,$4,$5,$6)).id",publicationLease(fence));await assertNoReview(database,fence.userId,fence.generationId);return;
  }await database.run(async tx=>{await createPostgresPrivatePublicationRepository(scoped(tx)).assertAttempt(fence);await assertNoReview(tx,fence.userId,fence.generationId);});},
  async assertManifest(fence){if(isAgentSchedulerDatabase(database)){await originalPublication(database,fence);await assertNoReview(database,fence.userId,fence.generationId);return;}await database.run(async tx=>{await createPostgresPrivatePublicationRepository(scoped(tx)).find(fence);await assertNoReview(tx,fence.userId,fence.generationId);});},
  findReview:(user,id)=>review(database,user,id),
  async markNeedsReview(value,reason){
   const fence=privatePublicationFence(value);
   if(reason!=="AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW"&&reason!=="AI_DISPLAY_CONTENT_REVIEW_REQUIRED")throw displayResultError();
   await database.run(async tx=>{
    await createPostgresPrivatePublicationRepository(scoped(tx)).assertAttempt(fence);
    const submission=await createPostgresDisplaySubmissionRepository(scoped(tx)).find(fence.userId,fence.generationId);
    if(!submission||submission.state!=="bound")throw displayResultError();
    await tx.query(`insert into ai_display_result_reviews(generation_id,user_id,task_id,attempt_count,worker_id,reason)
     values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) on conflict(generation_id) do nothing`,
    [fence.generationId,fence.userId,submission.taskId,fence.attemptCount,fence.workerId,reason]);
    const saved=(await tx.query<{user_id:string;task_id:string;reason:string}>("select user_id,task_id,reason from ai_display_result_reviews where generation_id=$1::uuid",[fence.generationId])).rows[0];
    if(!saved||saved.user_id!==fence.userId||saved.task_id!==submission.taskId||saved.reason!==reason)throw displayResultError("AI_DISPLAY_REVIEW_CONFLICT",409);
   });
  },
  async prepare(value,input){
   const fence=privatePublicationFence(value),manifest=captureDisplayManifest(input);
   if(manifest.userId!==fence.userId||manifest.generationId!==fence.generationId)throw displayResultError();
   if(isAgentSchedulerDatabase(database))return registerManifest(database,fence,manifest);
   return database.run(async tx=>{
    const primary=displayPrimary(manifest);
    await createPostgresPrivatePublicationRepository(scoped(tx)).prepare(fence,primary);
    await assertNoReview(tx,fence.userId,fence.generationId);
    const submission=await createPostgresDisplaySubmissionRepository(scoped(tx)).find(fence.userId,fence.generationId);
    if(!submission)throw displayResultError();assertDisplayResultBinding(manifest,submission);
    const prior=await find(tx,fence.userId,fence.generationId);
    if(prior){if(JSON.stringify(prior.manifest)!==JSON.stringify(manifest))throw displayResultError("AI_DISPLAY_RESULT_CONFLICT",409);return prior.manifest;}
    await tx.query("insert into ai_display_publications(generation_id,user_id,manifest_json,state) values($1::uuid,$2::uuid,$3,'prepared')",[fence.generationId,fence.userId,JSON.stringify(manifest)]);
    return manifest;
   });
  },
  async find(user,id){
   if(!isAgentSchedulerDatabase(database))return (await find(database,user,id))?.manifest??null;
   const row=(await database.query<{manifest_json:string}>("select * from ido_agent_execution.display_result($1,$2,$3,$4,$5,$6)",
     agentExecutionLease(user,id))).rows[0];return row?captureDisplayManifest(JSON.parse(row.manifest_json)):null;
  },
  async complete(value){
   const fence=privatePublicationFence(value);
   if(isAgentSchedulerDatabase(database))return finishPublication(database,fence);
   return database.run(async tx=>{
    const publication=createPostgresPrivatePublicationRepository(scoped(tx));
    await publication.find(fence); // Same account/revocation/job lock and original lifetime.
    await assertNoReview(tx,fence.userId,fence.generationId);
    const found=await find(tx,fence.userId,fence.generationId);if(!found)throw displayResultError();
    if(found.state==="published")return publication.complete(fence);
    if(found.state!=="prepared")throw displayResultError();
    await tx.query("update ai_display_publications set state='publishing' where generation_id=$1::uuid",[fence.generationId]);
    const completed=await publication.complete(fence);
    await tx.query("update ai_display_publications set state='published' where generation_id=$1::uuid",[fence.generationId]);
    return completed;
   });
  },
  async acquire(user,id,worker,seconds){
   if(isAgentSchedulerDatabase(database)){const lease=agentExecutionLease(user,id),fence={userId:user,generationId:id,workerId:worker,attemptCount:lease[5]};await originalPublication(database,fence);await assertNoReview(database,user,id);return fence;}
   return database.run(async tx=>{
    if(!await find(tx,user,id))throw displayResultError();
    const fence=await createPostgresPrivatePublicationRepository(scoped(tx)).acquire(user,id,worker,seconds);
    await assertNoReview(tx,user,id);return fence;
   });
  },
  async authorize(user,id,asset){
   const userId=privateResultId(user),generationId=privateResultId(id),assetId=privateResultId(asset);
   const primary=await createPostgresPrivateResultRepository(database).authorize(userId,generationId);
   let found;
   if(process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1"&&!isAgentSchedulerDatabase(database)){
     const raw=await readConsumerManifest(database,userId,generationId);
     found=raw?{manifest:captureDisplayManifest(JSON.parse(raw)),state:"published"}:null;
   }else found=await find(database,userId,generationId);
   if(!found||found.state!=="published")throw displayResultError("AI_PRIVATE_RESULT_UNAVAILABLE",404);
   const selected=found.manifest.assets.find(a=>a.assetId===assetId);if(!selected)throw displayResultError("AI_PRIVATE_RESULT_UNAVAILABLE",404);
   assertPrivateStorageIdentity(selected.storageIdentity,primary.storageIdentity);
   if(selected.expiresAt!==primary.expiresAt||privateResultKey(displayPrimary(found.manifest))!==primary.objectKey)throw displayResultError();
   return {...validatePrivateResult(selected),objectKey:privateResultKey(selected)};
  },
 };
}
