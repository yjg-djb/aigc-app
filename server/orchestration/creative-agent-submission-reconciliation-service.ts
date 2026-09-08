import { agentSubmissionError,captureAgentRecoverySubmission,requireAgentScope,restoreAgentSubmissionInput,type AgentSubmissionLookupPort,type AgentSubmissionRepository } from "../context/creative-agent-submission.ts";
import { requireCreativeAgentId } from "../context/creative-agent-task.ts";

/** Recover a lost creation receipt by the original key. Never creates or executes an upstream task. */
export function createCreativeAgentSubmissionReconciliationService(
  repository:Pick<AgentSubmissionRepository,"find"|"bind">,agent:AgentSubmissionLookupPort,
){
  const scope=requireAgentScope(agent.submissionScope);
  return {async reconcile(user:string,generation:string,signal?:AbortSignal){
    const owner=requireCreativeAgentId(user,"用户"),id=requireCreativeAgentId(generation,"生成任务");
    signal?.throwIfAborted();const row=await repository.find(owner,id);signal?.throwIfAborted();
    if(!row)throw agentSubmissionError("AI_AGENT_SUBMISSION_NOT_FOUND",404);
    const original=captureAgentRecoverySubmission(row,owner,id);
    if(original.scopeHash!==scope)throw agentSubmissionError("AI_AGENT_SCOPE_CONFLICT");
    restoreAgentSubmissionInput(original);
    if(original.state==="bound"){
      requireCreativeAgentId(original.taskId,"Agent 任务");requireCreativeAgentId(original.dispatchToken,"派发凭据");
      return {submission:original,matched:true};
    }
    if(original.taskId!==null)throw agentSubmissionError("AI_AGENT_BINDING_CONFLICT");
    if(original.state==="prepared"){
      if(original.dispatchToken!==null)throw agentSubmissionError("AI_AGENT_BINDING_CONFLICT");
      return {submission:original,matched:false};
    }
    if(original.state!=="dispatching"&&original.state!=="outcome_unknown")throw agentSubmissionError("AI_AGENT_BINDING_CONFLICT");
    const token=requireCreativeAgentId(original.dispatchToken,"派发凭据");
    const found=await agent.findSubmission(owner,original.projectId,original.idempotencyKey,signal);
    signal?.throwIfAborted();
    if(!found)return {submission:original,matched:false};
    if(found.requestFingerprint!==original.requestFingerprint)throw agentSubmissionError("AI_AGENT_COMMAND_CONFLICT");
    const taskId=requireCreativeAgentId(found.task.taskId,"Agent 任务");
    // A concurrent recovery may already have bound the same receipt. Verify the
    // immutable command again; bind itself serializes and enforces the original token.
    const latestRow=await repository.find(owner,id);signal?.throwIfAborted();
    if(!latestRow)throw agentSubmissionError("AI_AGENT_SUBMISSION_NOT_FOUND",404);
    const latest=captureAgentRecoverySubmission(latestRow,owner,id);
    const immutable=["scopeHash","projectId","idempotencyKey","requestBody","requestFingerprint","dispatchToken","createdAt"] as const;
    if(immutable.some(field=>latest[field]!==original[field])||latest.state==="prepared"
      ||(latest.state==="bound"&&latest.taskId!==taskId))throw agentSubmissionError("AI_AGENT_BINDING_CONFLICT");
    // Once the write begins, preserve its actual acknowledgement even if the caller stops.
    return {submission:await repository.bind(owner,id,token,taskId),matched:true};
  }};
}
