import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import { randomUUID } from "node:crypto";
import { agentSubmissionError,captureAgentFence,requireAgentLeaseSeconds,requireAgentScope,type AgentSubmission,type AgentSubmissionRepository } from "../../context/creative-agent-submission.ts";
import type { GenerationAttemptFence } from "../../context/ai-generation.ts";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { findAgentObservation,recordAgentObservation } from "./creative-agent-observation-repository.ts";

interface Row {
  generation_id:string;user_id:string;project_id:string;scope_hash:string;idempotency_key:string;
  request_body:string;request_fingerprint:string;state:AgentSubmission["state"];dispatch_token:string|null;task_id:string|null;
  created_at:Date;updated_at:Date;
}
const map=(row:Row):AgentSubmission=>Object.freeze({generationId:row.generation_id,userId:row.user_id,projectId:row.project_id,
  scopeHash:row.scope_hash,idempotencyKey:row.idempotency_key,requestBody:row.request_body,requestFingerprint:row.request_fingerprint,
  state:row.state,dispatchToken:row.dispatch_token,taskId:row.task_id,createdAt:row.created_at.toISOString(),updatedAt:row.updated_at.toISOString()});

async function owned(tx:QueryExecutor,userId:string,generationId:string,lock=false):Promise<AgentSubmission|null> {
  const row=(await tx.query<Row>(`select * from ai_agent_submissions where generation_id=$1::uuid and user_id=$2::uuid${lock?" for update":""}`,[generationId,userId])).rows[0];
  return row?map(row):null;
}
async function lockJob(tx:QueryExecutor,fence:GenerationAttemptFence):Promise<string> {
  // Evaluate the lease after acquiring the row lock; time spent waiting cannot retain an earlier valid result.
  const job=(await tx.query<{project_id:string|null;valid:boolean}>(`with locked as materialized (
    select project_id,status,attempt_count,lease_owner,lease_until
    from ai_generation_jobs where id=$1::uuid and user_id=$2::uuid for update
    ) select project_id,status='processing' and attempt_count=$3 and lease_owner=$4 and lease_until>clock_timestamp() as valid from locked`,
    [fence.generationId,fence.userId,fence.attemptCount,fence.workerId])).rows[0];
  if(!job) throw agentSubmissionError("AI_AGENT_GENERATION_NOT_FOUND",404);
  if(!job.valid || !job.project_id) throw agentSubmissionError("AI_AGENT_LEASE_INVALID");
  return job.project_id;
}
async function uniqueConflict<T>(operation:()=>Promise<T>):Promise<T> {
  try{return await operation();}
  catch(error){
    if(error!==null && typeof error==="object" && "code" in error && error.code==="23505") throw agentSubmissionError("AI_AGENT_BINDING_CONFLICT");
    throw error;
  }
}

export function createPostgresAgentSubmissionRepository(database:Database,options:{readonly markInvocationOnClaim?:boolean}={}):AgentSubmissionRepository {
  const isolated=()=>isAgentSchedulerDatabase(database);
  async function fixedRead(name:"creative_submission"|"creative_transition"|"creative_prepare",user:string,id:string,extra:readonly unknown[]=[]){
    const args=[...agentExecutionLease(user,id),...extra];
    const rows=(await database.query<Row>(`select * from ido_agent_execution.${name}(${args.map((_,i)=>"$"+(i+1)).join(",")})`,args)).rows;
    return rows[0]?map(rows[0]):null;
  }
  return {
    renewAttempt(value,scope,seconds){
      const fence=captureAgentFence(value),scopeHash=requireAgentScope(scope),leaseSeconds=requireAgentLeaseSeconds(seconds);
      if(isolated()){
        const lease=agentExecutionLease(fence.userId,fence.generationId);
        if(lease[3]!==scopeHash || lease[4]!==fence.workerId || lease[5]!==fence.attemptCount)throw agentSubmissionError("AI_AGENT_LEASE_INVALID");
        return database.query<{until:Date}>("select ido_agent_execution.renew_creative($1,$2,$3,$4,$5,$6,$7) as until",[...lease,leaseSeconds])
          .then(({rows})=>{if(!rows[0]?.until)throw agentSubmissionError("AI_AGENT_LEASE_INVALID");return Object.freeze({...fence,leaseUntil:rows[0].until.toISOString()});});
      }
      return database.run(async tx=>{
        await lockJob(tx,fence);
        const submission=await owned(tx,fence.userId,fence.generationId);
        if(!submission)throw agentSubmissionError("AI_AGENT_SUBMISSION_NOT_FOUND",404);
        if(submission.scopeHash!==scopeHash)throw agentSubmissionError("AI_AGENT_SCOPE_CONFLICT");
        // Check again at the update after any intervening database wait; never revive or shorten a lease.
        const row=(await tx.query<{lease_until:Date}>(`update ai_generation_jobs
          set lease_until=greatest(lease_until,clock_timestamp()+$5*interval '1 second'),updated_at=clock_timestamp()
          where id=$1::uuid and user_id=$2::uuid and status='processing' and attempt_count=$3
            and lease_owner=$4 and lease_until>clock_timestamp() returning lease_until`,
          [fence.generationId,fence.userId,fence.attemptCount,fence.workerId,leaseSeconds])).rows[0];
        if(!row)throw agentSubmissionError("AI_AGENT_LEASE_INVALID");
        return Object.freeze({...fence,leaseUntil:row.lease_until.toISOString()});
      });
    },
    assertAttempt(value){
      const fence=captureAgentFence(value);
      if(isolated())return database.query("select (ido_agent_execution.assert_lease($1,$2,$3,$4,$5,$6)).id",
        agentExecutionLease(fence.userId,fence.generationId)).then(()=>{});
      // Release this short authority check before any upstream call; recording still validates the fence again.
      return database.run(async tx=>{await lockJob(tx,fence);});
    },
    recordObservation:(fence,scope,task)=>recordAgentObservation(database,fence,scope,task),
    findObservation:(userId,generationId)=>findAgentObservation(database,userId,generationId),
    prepare(value,command) {
      const fence=captureAgentFence(value),captured=Object.freeze({...command,scopeHash:requireAgentScope(command.scopeHash)});
      if(isolated())return fixedRead("creative_prepare",fence.userId,fence.generationId,[captured.idempotencyKey,captured.requestBody,captured.requestFingerprint]).then(row=>{
        if(!row || row.scopeHash!==captured.scopeHash)throw agentSubmissionError("AI_AGENT_COMMAND_CONFLICT");return row;
      });
      return uniqueConflict(()=>database.run(async tx=>{
        const projectId=await lockJob(tx,fence);
        await tx.query(`insert into ai_agent_submissions(generation_id,user_id,project_id,scope_hash,idempotency_key,request_body,request_fingerprint,state)
          values($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,'prepared') on conflict(generation_id) do nothing`,
          [fence.generationId,fence.userId,projectId,captured.scopeHash,captured.idempotencyKey,captured.requestBody,captured.requestFingerprint]);
        const record=await owned(tx,fence.userId,fence.generationId,true);
        if(!record || record.scopeHash!==captured.scopeHash || record.idempotencyKey!==captured.idempotencyKey
          || record.requestFingerprint!==captured.requestFingerprint || record.requestBody!==captured.requestBody)
          throw agentSubmissionError("AI_AGENT_COMMAND_CONFLICT");
        return record;
      }));
    },
    claim(value,scope) {
      const fence=captureAgentFence(value),scopeHash=requireAgentScope(scope);
      if(isolated()){
        const token=randomUUID();
        return fixedRead("creative_transition",fence.userId,fence.generationId,["dispatch",token,null]).then(row=>{
          if(!row || row.scopeHash!==scopeHash)throw agentSubmissionError("AI_AGENT_SCOPE_CONFLICT");
          return {submission:row,dispatchToken:row.dispatchToken===token?token:null};
        });
      }
      return database.run(async tx=>{
        if(options.markInvocationOnClaim && !(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share",[fence.userId])).rows.length)
          throw agentSubmissionError("AI_AGENT_GENERATION_NOT_FOUND",404);
        await lockJob(tx,fence);
        const record=await owned(tx,fence.userId,fence.generationId,true);
        if(!record) throw agentSubmissionError("AI_AGENT_SUBMISSION_NOT_FOUND",404);
        if(record.scopeHash!==scopeHash) throw agentSubmissionError("AI_AGENT_SCOPE_CONFLICT");
        if(record.state!=="prepared") return {submission:record,dispatchToken:null};
        const token=randomUUID();
        const row=(await tx.query<Row>(`update ai_agent_submissions set state='dispatching',dispatch_token=$3::uuid,dispatch_attempt=$4,dispatch_worker=$5
          where generation_id=$1::uuid and user_id=$2::uuid and state='prepared' returning *`,[fence.generationId,fence.userId,token,fence.attemptCount,fence.workerId])).rows[0];
        if(!row) throw agentSubmissionError("AI_AGENT_DISPATCH_CONFLICT");
        if(options.markInvocationOnClaim){
          await tx.query("update ai_generation_jobs set provider_invoked=true,updated_at=clock_timestamp() where id=$1::uuid",[fence.generationId]);
          const marked=await tx.query(`update ai_generation_cost_events set provider_invoked=true where generation_id=$1::uuid
            and user_id=$2::uuid and attempt_count=$3 and status='started' returning id`,[fence.generationId,fence.userId,fence.attemptCount]);
          if(marked.rows.length!==1)throw agentSubmissionError("AI_AGENT_DISPATCH_INVOCATION_REQUIRED");
        }
        return {submission:map(row),dispatchToken:token};
      });
    },
    find(userId,generationId){return isolated()?fixedRead("creative_submission",userId,generationId):owned(database,userId,generationId);},
    bind(userId,generationId,token,taskId) {
      if(isolated())return fixedRead("creative_transition",userId,generationId,["bind",token,taskId]).then(row=>{
        if(!row)throw agentSubmissionError("AI_AGENT_BINDING_CONFLICT");return row;
      });
      return uniqueConflict(()=>database.run(async tx=>{
        const record=await owned(tx,userId,generationId,true);
        if(!record) throw agentSubmissionError("AI_AGENT_SUBMISSION_NOT_FOUND",404);
        if(record.dispatchToken!==token || record.state==="prepared") throw agentSubmissionError("AI_AGENT_DISPATCH_CONFLICT");
        if(record.state==="bound") {
          if(record.taskId!==taskId) throw agentSubmissionError("AI_AGENT_TASK_CONFLICT");
          return record;
        }
        const row=(await tx.query<Row>("update ai_agent_submissions set state='bound',task_id=$3::uuid where generation_id=$1::uuid and user_id=$2::uuid returning *",[generationId,userId,taskId])).rows[0];
        if(!row) throw agentSubmissionError("AI_AGENT_BINDING_CONFLICT");
        return map(row);
      }));
    },
    markUnknown(userId,generationId,token) {
      if(isolated())return fixedRead("creative_transition",userId,generationId,["unknown",token,null]).then(row=>{
        if(!row)throw agentSubmissionError("AI_AGENT_DISPATCH_CONFLICT");return row;
      });
      return database.run(async tx=>{
        const record=await owned(tx,userId,generationId,true);
        if(!record) throw agentSubmissionError("AI_AGENT_SUBMISSION_NOT_FOUND",404);
        if(record.dispatchToken!==token || record.state==="prepared") throw agentSubmissionError("AI_AGENT_DISPATCH_CONFLICT");
        if(record.state==="bound" || record.state==="outcome_unknown") return record;
        const row=(await tx.query<Row>("update ai_agent_submissions set state='outcome_unknown' where generation_id=$1::uuid and user_id=$2::uuid returning *",[generationId,userId])).rows[0];
        if(!row) throw agentSubmissionError("AI_AGENT_BINDING_CONFLICT");
        return map(row);
      });
    },
  };
}
