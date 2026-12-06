import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import { agentSubmissionError,captureAgentFence,requireAgentScope,type AgentTaskObservation } from "../../context/creative-agent-submission.ts";
import { requireCreativeAgentId,type CreativeAgentTask } from "../../context/creative-agent-task.ts";
import type { GenerationAttemptFence } from "../../context/ai-generation.ts";
import type { Database,QueryExecutor } from "../../core/database.ts";

interface Row {
  generation_id:string;user_id:string;scope_hash:string;task_id:string;status:CreativeAgentTask["status"];
  attempt_count:number;worker_id:string;version:number;created_at:Date;observed_at:Date;
}
const map=(row:Row):AgentTaskObservation=>Object.freeze({generationId:row.generation_id,userId:row.user_id,scopeHash:row.scope_hash,taskId:row.task_id,
  status:row.status,attemptCount:row.attempt_count,workerId:row.worker_id,version:row.version,createdAt:row.created_at.toISOString(),observedAt:row.observed_at.toISOString()});

export async function findAgentObservation(database:QueryExecutor,userId:string,generationId:string):Promise<AgentTaskObservation|null> {
  const owner=requireCreativeAgentId(userId,"用户"),id=requireCreativeAgentId(generationId,"生成任务");
  if("run" in database && isAgentSchedulerDatabase(database as Database)){
    const row=(await database.query<Row>("select * from ido_agent_execution.creative_observation($1,$2,$3,$4,$5,$6)",agentExecutionLease(owner,id))).rows[0];
    return row?map(row):null;
  }
  const row=(await database.query<Row>("select * from ai_agent_observations where generation_id=$1::uuid and user_id=$2::uuid",[id,owner])).rows[0];
  return row?map(row):null;
}

export function recordAgentObservation(database:Database,value:GenerationAttemptFence,scopeValue:string,task:CreativeAgentTask):Promise<AgentTaskObservation> {
  const fence=captureAgentFence(value),scope=requireAgentScope(scopeValue),taskId=requireCreativeAgentId(task.taskId,"Agent 任务"),status=task.status;
  if(!["queued","processing","completed","failed"].includes(status))throw agentSubmissionError("AI_AGENT_OBSERVATION_STATE_CONFLICT",502);
  if(isAgentSchedulerDatabase(database)){
    const lease=agentExecutionLease(fence.userId,fence.generationId);
    if(lease[3]!==scope || lease[4]!==fence.workerId || lease[5]!==fence.attemptCount)throw agentSubmissionError("AI_AGENT_LEASE_INVALID");
    return database.query<Row>("select * from ido_agent_execution.observe_creative($1,$2,$3,$4,$5,$6,$7,$8)",[...lease,taskId,status]).then(result=>{
      if(!result.rows[0])throw agentSubmissionError("AI_AGENT_OBSERVATION_WRITE_FAILED");return map(result.rows[0]);
    });
  }
  return database.run(async tx=>{
    const job=(await tx.query<{valid:boolean}>(`with locked as materialized (
      select status,attempt_count,lease_owner,lease_until from ai_generation_jobs where id=$1::uuid and user_id=$2::uuid for update
      ) select status='processing' and attempt_count=$3 and lease_owner=$4 and lease_until>clock_timestamp() as valid from locked`,
      [fence.generationId,fence.userId,fence.attemptCount,fence.workerId])).rows[0];
    if(!job)throw agentSubmissionError("AI_AGENT_GENERATION_NOT_FOUND",404);
    if(!job.valid)throw agentSubmissionError("AI_AGENT_LEASE_INVALID");
    const bound=(await tx.query<{task_id:string;scope_hash:string;state:string}>("select task_id,scope_hash,state from ai_agent_submissions where generation_id=$1::uuid and user_id=$2::uuid",[fence.generationId,fence.userId])).rows[0];
    if(!bound||bound.state!=="bound"||bound.task_id!==taskId||bound.scope_hash!==scope)throw agentSubmissionError("AI_AGENT_OBSERVATION_IDENTITY_CONFLICT",502);
    const previous=await findAgentObservation(tx,fence.userId,fence.generationId);
    if(previous){
      if(previous.status==="processing"&&status==="queued"||["completed","failed"].includes(previous.status)&&status!==previous.status)
        throw agentSubmissionError("AI_AGENT_OBSERVATION_STATE_CONFLICT",502);
      if(previous.status===status&&previous.attemptCount===fence.attemptCount&&previous.workerId===fence.workerId)return previous;
    }
    const row=(await tx.query<Row>(`insert into ai_agent_observations(generation_id,user_id,scope_hash,task_id,status,attempt_count,worker_id)
      values($1::uuid,$2::uuid,$3,$4::uuid,$5,$6,$7)
      on conflict(generation_id) do update set status=excluded.status,attempt_count=excluded.attempt_count,worker_id=excluded.worker_id,version=ai_agent_observations.version+1
      returning *`,[fence.generationId,fence.userId,scope,taskId,status,fence.attemptCount,fence.workerId])).rows[0];
    if(!row)throw agentSubmissionError("AI_AGENT_OBSERVATION_WRITE_FAILED",503);
    return map(row);
  });
}
