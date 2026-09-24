import type { Database } from "../../core/database.ts";
import { agentAppError, type AgentAppClaim } from "../../context/agent-app-task.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { requireAiWorkerId } from "../../context/ai-generation.ts";
import { requireAgentScope } from "../../context/creative-agent-submission.ts";

/** Server-only receipt. No public cancellation route accepts this reason.
 * Returns false if dispatch won: that original invocation must keep recovering. */
export async function rejectUndispatchedDesignerInput(database: Database, claim: AgentAppClaim): Promise<boolean> {
  const id=privateResultId(claim.fence.generationId),owner=privateResultId(claim.fence.userId),worker=requireAiWorkerId(claim.fence.workerId);
  const scope=requireAgentScope(claim.scopeHash);
  if(claim.agent!=="creative"||claim.job.id!==id||claim.job.user_id!==owner||claim.fence.attemptCount!==1)throw agentAppError("AI_DESIGNER_INPUT_TERMINATION_AUTHORITY_INVALID",409);
  return database.run(async tx=>{
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`ai-private-result:${id}`]);
    const prior=(await tx.query<{user_id:string;reason:string}>("select user_id,reason from ai_agent_app_terminations where generation_id=$1::uuid",[id])).rows[0];
    if(prior)return prior.user_id===owner&&prior.reason==="input_unavailable";
    // Same row lock used by dispatch. The DB trigger repeats every no-invocation
    // check and settles only the original reserved amount in this transaction.
    const eligible=(await tx.query(`select j.id from ai_generation_jobs j join ai_agent_app_tasks a on a.generation_id=j.id
      where j.id=$1::uuid and j.user_id=$2::uuid and a.agent='creative' and a.scope_hash=$3
        and j.status='processing' and j.attempt_count=1 and j.lease_owner=$4 and j.lease_until>clock_timestamp()
        and a.claim_worker=$4 for update of j,a`,[id,owner,scope,worker])).rows.length;
    if(!eligible||!(await tx.query("select agent_app_can_cancel($1::uuid) allowed",[id])).rows[0]?.allowed)return false;
    await tx.query(`insert into ai_agent_app_terminations(generation_id,user_id,idempotency_key,reason,worker_id,failure_code)
      values($1::uuid,$2::uuid,$1::uuid,'input_unavailable',$3,'AI_DESIGNER_REFERENCE_UNAVAILABLE')`,[id,owner,worker]);
    return true;
  });
}
