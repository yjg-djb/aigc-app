import { agentSubmissionError,captureAgentRecoverySubmission,type AgentSubmission,type AgentTaskObservation } from "./creative-agent-submission.ts";
import type { CreativeAgentTask } from "./creative-agent-task.ts";

export interface AgentObservationCheckpoint {
  readonly source:"persisted_observation";
  readonly submission:AgentSubmission;
  readonly recorded:AgentTaskObservation|null;
}

export function captureAgentCheckpointBinding(value:AgentSubmission|null,previous:AgentSubmission):AgentSubmission {
  if(!value||value.state!=="bound"||!value.taskId||!value.dispatchToken
    ||previous.taskId!==null||!["prepared","dispatching","outcome_unknown"].includes(previous.state)
    ||(previous.state==="prepared")!==(previous.dispatchToken===null))throw agentSubmissionError("AI_AGENT_CHECKPOINT_CONFLICT",502);
  // Only previously absent binding fields may advance. The owned command and any existing dispatch token remain immutable.
  return captureAgentRecoverySubmission(value,previous.userId,previous.generationId,
    {...previous,taskId:value.taskId,dispatchToken:previous.dispatchToken??value.dispatchToken});
}

export function assertAgentObservedProgress(previous:CreativeAgentTask["status"]|undefined,current:CreativeAgentTask["status"]):void {
  if(!["queued","processing","completed","failed"].includes(current)
    || previous==="processing"&&current==="queued"
    || (previous==="completed"||previous==="failed")&&current!==previous)
    throw agentSubmissionError("AI_AGENT_OBSERVATION_STATE_CONFLICT",502);
}

export function captureAgentCheckpoint(submission:AgentSubmission,value:AgentTaskObservation|null,previous?:AgentObservationCheckpoint):AgentObservationCheckpoint {
  const recorded=value?Object.freeze({...value}):null;
  const conflict=()=>agentSubmissionError("AI_AGENT_CHECKPOINT_CONFLICT",502);
  if(recorded){
    if(submission.state!=="bound"||recorded.generationId!==submission.generationId||recorded.userId!==submission.userId
      ||recorded.scopeHash!==submission.scopeHash||recorded.taskId!==submission.taskId
      ||!Number.isSafeInteger(recorded.version)||recorded.version<1||!Number.isSafeInteger(recorded.attemptCount)||recorded.attemptCount<1
      ||typeof recorded.workerId!=="string"||!recorded.workerId.trim()
      ||typeof recorded.createdAt!=="string"||!Number.isFinite(Date.parse(recorded.createdAt))
      ||typeof recorded.observedAt!=="string"||!Number.isFinite(Date.parse(recorded.observedAt)))throw conflict();
    assertAgentObservedProgress(undefined,recorded.status);
  }
  if(previous?.recorded){
    const old=previous.recorded;
    if(!recorded||recorded.version<old.version||recorded.attemptCount<old.attemptCount||recorded.createdAt!==old.createdAt)throw conflict();
    const fields=["generationId","userId","scopeHash","taskId","status","attemptCount","workerId","version","createdAt","observedAt"] as const;
    if(recorded.version===old.version&&fields.some(field=>recorded[field]!==old[field]))throw conflict();
    assertAgentObservedProgress(old.status,recorded.status);
  }
  return Object.freeze({source:"persisted_observation",submission,recorded});
}
