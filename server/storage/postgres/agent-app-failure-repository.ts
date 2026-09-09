import type { Database } from "../../core/database.ts";
import { agentAppError } from "../../context/agent-app-task.ts";
import { captureAgentFailure, type AgentFailureSink } from "../../context/agent-app-failure.ts";
import { captureAgentFence } from "../../context/creative-agent-submission.ts";

export function createPostgresAgentAppFailureRepository(database: Database): { record: AgentFailureSink } {
  return { async record(value, input) {
    const fence = captureAgentFence(value), evidence = captureAgentFailure(input);
    await database.run(async tx => {
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${fence.generationId}`]);
      const prior = (await tx.query<{ task_id: string; task_version: number; scope_hash: string; request_fingerprint: string; reason: string; proof_json: string; attempt_count: number; user_id: string }>(
        "select * from ai_agent_app_failures where generation_id=$1::uuid", [fence.generationId])).rows[0];
      if (prior) {
        if (prior.user_id !== fence.userId || prior.attempt_count !== fence.attemptCount || prior.task_id !== evidence.taskId || prior.task_version !== evidence.taskVersion
          || prior.scope_hash !== evidence.scopeHash || prior.request_fingerprint !== evidence.requestFingerprint || prior.reason !== evidence.reason || prior.proof_json !== evidence.proofJson)
          throw agentAppError("AI_AGENT_FAILURE_EVIDENCE_CONFLICT", 409);
        return;
      }
      await tx.query(`insert into ai_agent_app_failures(generation_id,user_id,attempt_count,worker_id,task_id,task_version,scope_hash,request_fingerprint,reason,proof_json)
       values($1::uuid,$2::uuid,$3,$4,$5::uuid,$6,$7,$8,$9,$10)`, [fence.generationId, fence.userId, fence.attemptCount, fence.workerId,
        evidence.taskId, evidence.taskVersion, evidence.scopeHash, evidence.requestFingerprint, evidence.reason, evidence.proofJson]);
    });
  } };
}
