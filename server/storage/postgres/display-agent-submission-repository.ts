import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import { randomUUID } from "node:crypto";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { captureAgentFence,requireAgentScope } from "../../context/creative-agent-submission.ts";
import { requireCreativeAgentId } from "../../context/creative-agent-task.ts";
import type { GenerationAttemptFence } from "../../context/ai-generation.ts";
import { displaySubmissionError,validateDisplaySubmission,type DisplaySubmission,type DisplaySubmissionCommand,type DisplaySubmissionRepository } from "../../context/display-agent-submission.ts";
import { isTryOnIntent } from "../../context/display-try-on.ts";
import { assertTryOnAdmission } from "./display-try-on-repository.ts";

interface Row {
 generation_id:string;user_id:string;project_id:string;scope_hash:string;idempotency_key:string;intent_json:string;
 request_body:string;request_fingerprint:string;design_reference_expires_at:Date;state:DisplaySubmission["state"];dispatch_token:string|null;task_id:string|null;
}
const map=(r:Row):DisplaySubmission=>Object.freeze({generationId:r.generation_id,userId:r.user_id,projectId:r.project_id,
 scopeHash:r.scope_hash,idempotencyKey:r.idempotency_key,intentJson:r.intent_json,requestBody:r.request_body,requestFingerprint:r.request_fingerprint,
 designReferenceExpiresAt:r.design_reference_expires_at.toISOString(),state:r.state,dispatchToken:r.dispatch_token,taskId:r.task_id});
async function owned(tx:QueryExecutor,user:string,generation:string,lock=false){
 const userId=requireCreativeAgentId(user,"用户"),generationId=requireCreativeAgentId(generation,"展示任务");
 const row=(await tx.query<Row>(`select * from ai_display_agent_submissions where generation_id=$1::uuid and user_id=$2::uuid${lock?" for update":""}`,[generationId,userId])).rows[0];
 return row?map(row):null;
}
async function authority(tx:QueryExecutor,fence:GenerationAttemptFence,record:DisplaySubmission){
 const intent=validateDisplaySubmission(record,fence.userId);
 // Serialize against source revocation/account changes before locking the target job.
 await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share",[fence.userId]);
 if(isTryOnIntent(intent)){
   const sources=await assertTryOnAdmission(tx,fence.userId,fence.generationId);
   const body=JSON.parse(record.requestBody) as {try_on:{garments:{item_id:string;slot:string;content_sha256:string}[]}};
   if(sources.length!==body.try_on.garments.length||sources.some((source,index)=>source.garmentKey!==body.try_on.garments[index]!.item_id||source.slot!==body.try_on.garments[index]!.slot
     ||source.asset.kind==="private_result"&&source.asset.record.sha256!==body.try_on.garments[index]!.content_sha256))throw displaySubmissionError("AI_TRY_ON_SOURCE_CHANGED");
 }else{
 const source=(await tx.query<{generation_id:string}>("select generation_id from ai_design_confirmations where id=$1::uuid and user_id=$2::uuid",[intent.selection.confirmationId,fence.userId])).rows[0];
 if(!source)throw displaySubmissionError("AI_DISPLAY_DESIGN_UNAVAILABLE",404);
 await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`ai-private-result:${source.generation_id}`]);
 await tx.query("select id from ai_generation_jobs where id=$1::uuid for share",[source.generation_id]);
 await tx.query("select generation_id from ai_private_results where generation_id=$1::uuid for share",[source.generation_id]);
 }
 const job=(await tx.query<{valid:boolean}>(`with locked as materialized (select * from ai_generation_jobs where id=$1::uuid and user_id=$2::uuid for update)
 select status='processing' and attempt_count=$3 and lease_owner=$4 and lease_until>clock_timestamp() as valid from locked`,
 [fence.generationId,fence.userId,fence.attemptCount,fence.workerId])).rows[0];
 if(!job?.valid)throw displaySubmissionError("AI_DISPLAY_LEASE_INVALID");
 await tx.query("select generation_id from ai_credit_reservations where generation_id=$1::uuid and attempt_count=$2 for update",[fence.generationId,fence.attemptCount]);
 // The insert/claim trigger checks source, intent, project, reservation and clock again.
}
async function unique<T>(fn:()=>Promise<T>):Promise<T>{
 try{return await fn();}catch(error){if(error&&typeof error==="object"&&"code" in error&&error.code==="23505")throw displaySubmissionError("AI_DISPLAY_BINDING_CONFLICT");throw error;}
}
// The scheduler binding is selected at call time because Web and worker share these factories.
export function routeDisplaySubmission(
 database:Database, legacy:DisplaySubmissionRepository,
 validate:(command:DisplaySubmissionCommand,actor:string)=>unknown,
):DisplaySubmissionRepository {
 function checkedLease(value:GenerationAttemptFence,scope:string) {
  const fence=captureAgentFence(value);
  const lease=agentExecutionLease(fence.userId,fence.generationId);
  if(lease[2]!=="display" || lease[3]!==requireAgentScope(scope) || lease[4]!==fence.workerId || lease[5]!==fence.attemptCount)
   throw displaySubmissionError("AI_DISPLAY_LEASE_INVALID");
  return lease;
 }
 async function transition(lease:ReturnType<typeof agentExecutionLease>,operation:"dispatch"|"bind"|"unknown",token:string,taskId:string|null) {
  const result=await database.query<Row>("select * from ido_agent_execution.display_transition($1,$2,$3,$4,$5,$6,$7,$8,$9)",
   [...lease,operation,requireCreativeAgentId(token,"派发凭据"),taskId]);
  if(!result.rows[0])throw displaySubmissionError();
  return map(result.rows[0]);
 }
 return {
  async prepare(fence,command) {
   if(!isAgentSchedulerDatabase(database))return legacy.prepare(fence,command);
   const lease=checkedLease(fence,command.scopeHash);
   validate(command,lease[1]);
   const result=await database.query<Row>("select * from ido_agent_execution.display_prepare($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [...lease,command.idempotencyKey,command.intentJson,command.requestBody,command.requestFingerprint,command.designReferenceExpiresAt]);
   if(!result.rows[0])throw displaySubmissionError();
   return map(result.rows[0]);
  },
  async claim(fence,scope) {
   if(!isAgentSchedulerDatabase(database))return legacy.claim(fence,scope);
   const lease=checkedLease(fence,scope),token=randomUUID();
   const submission=await transition(lease,"dispatch",token,null);
   return {submission,dispatchToken:submission.dispatchToken===token?token:null};
  },
  async find(user,id) {
   if(!isAgentSchedulerDatabase(database))return legacy.find(user,id);
   const result=await database.query<Row>("select * from ido_agent_execution.display_submission($1,$2,$3,$4,$5,$6)",agentExecutionLease(user,id));
   return result.rows[0]?map(result.rows[0]):null;
  },
  bind(user,id,token,taskId) {
   if(!isAgentSchedulerDatabase(database))return legacy.bind(user,id,token,taskId);
   return transition(agentExecutionLease(user,id),"bind",token,requireCreativeAgentId(taskId,"展示任务"));
  },
  markUnknown(user,id,token) {
   if(!isAgentSchedulerDatabase(database))return legacy.markUnknown(user,id,token);
   return transition(agentExecutionLease(user,id),"unknown",token,null);
  },
 };
}

export function createPostgresDisplaySubmissionRepository(database:Database):DisplaySubmissionRepository {
 return routeDisplaySubmission(database,{
  prepare(value,command){
   const fence=captureAgentFence(value),captured=Object.freeze({...command});
   const intent=validateDisplaySubmission(captured,fence.userId);
   const draft:DisplaySubmission={...captured,generationId:fence.generationId,userId:fence.userId,projectId:intent.projectId,state:"prepared",taskId:null,dispatchToken:null};
   return unique(()=>database.run(async tx=>{
    await authority(tx,fence,draft);
    const prior=await owned(tx,fence.userId,fence.generationId,true);
    if(prior){
     if(prior.intentJson!==captured.intentJson||prior.scopeHash!==captured.scopeHash||prior.idempotencyKey!==captured.idempotencyKey)throw displaySubmissionError("AI_DISPLAY_INTENT_CONFLICT");
     return prior; // Keep the first authorized bytes if concurrent preparation rotated media URLs.
    }
    const row=(await tx.query<Row>(`insert into ai_display_agent_submissions(generation_id,user_id,project_id,confirmation_id,scope_hash,idempotency_key,intent_json,request_body,request_fingerprint,design_reference_expires_at,state)
     values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6::uuid,$7,$8,$9,$10::timestamptz,'prepared') returning *`,
    [fence.generationId,fence.userId,intent.projectId,isTryOnIntent(intent)?null:intent.selection.confirmationId,captured.scopeHash,captured.idempotencyKey,captured.intentJson,captured.requestBody,captured.requestFingerprint,captured.designReferenceExpiresAt])).rows[0];
    if(!row)throw displaySubmissionError();return map(row);
   }));
  },
  claim(value,scope){
   const fence=captureAgentFence(value),scopeHash=requireAgentScope(scope);
   return database.run(async tx=>{
    const original=await owned(tx,fence.userId,fence.generationId);
    if(!original||original.scopeHash!==scopeHash)throw displaySubmissionError();
    await authority(tx,fence,original);
    const current=await owned(tx,fence.userId,fence.generationId,true);
    if(!current)throw displaySubmissionError();
    if(current.state!=="prepared")return {submission:current,dispatchToken:null};
    const token=randomUUID();
    const row=(await tx.query<Row>(`update ai_display_agent_submissions set state='dispatching',dispatch_token=$3::uuid,dispatch_attempt=$4,dispatch_worker=$5
      where generation_id=$1::uuid and user_id=$2::uuid returning *`,[fence.generationId,fence.userId,token,fence.attemptCount,fence.workerId])).rows[0];
    if(!row)throw displaySubmissionError();
    // Conservative invocation evidence is committed before crossing the HTTP boundary.
    // This reserves existing credits; neither a receipt nor progress charges them here.
    await tx.query("update ai_generation_jobs set provider_invoked=true,updated_at=clock_timestamp() where id=$1::uuid",[fence.generationId]);
    await tx.query("update ai_generation_cost_events set provider_invoked=true where generation_id=$1::uuid and attempt_count=$2",[fence.generationId,fence.attemptCount]);
    return {submission:map(row),dispatchToken:token};
   });
  },
  find:(user,id)=>owned(database,user,id),
  bind(user,id,dispatchToken,upstream){
   const token=requireCreativeAgentId(dispatchToken,"派发凭据"),taskId=requireCreativeAgentId(upstream,"展示任务");
   return unique(()=>database.run(async tx=>{
    const prior=await owned(tx,user,id,true);
    if(!prior||prior.dispatchToken!==token||prior.state==="prepared")throw displaySubmissionError();
    if(prior.state==="bound"){if(prior.taskId!==taskId)throw displaySubmissionError("AI_DISPLAY_BINDING_CONFLICT");return prior;}
    const row=(await tx.query<Row>("update ai_display_agent_submissions set state='bound',task_id=$3::uuid where generation_id=$1::uuid and user_id=$2::uuid returning *",[id,user,taskId])).rows[0];
    if(!row)throw displaySubmissionError();return map(row);
   }));
  },
  markUnknown(user,id,token){
   return database.run(async tx=>{
   const prior=await owned(tx,user,id,true);
   if(!prior||prior.dispatchToken!==token||prior.state==="prepared")throw displaySubmissionError();
   if(prior.state!=="dispatching")return prior;
   const row=(await tx.query<Row>("update ai_display_agent_submissions set state='outcome_unknown' where generation_id=$1::uuid and user_id=$2::uuid returning *",[id,user])).rows[0];
   if(!row)throw displaySubmissionError();return map(row);
  });},
 },validateDisplaySubmission);
}
