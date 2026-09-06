import { agentSubmissionError,captureAgentFence,captureAgentRecoverySubmission,type AgentAttemptObservationOptions,type AgentSubmission,type AgentTaskObservation } from "../context/creative-agent-submission.ts";
import { assertAgentObservedProgress,captureAgentCheckpoint } from "../context/creative-agent-checkpoint.ts";
import type { GenerationAttemptFence } from "../context/ai-generation.ts";
import type { CreativeAgentTask } from "../context/creative-agent-task.ts";

interface AttemptObservation {readonly observation:{readonly submission:AgentSubmission;readonly task:CreativeAgentTask|null};readonly recorded:AgentTaskObservation|null}
type ObserveAttempt=(fence:GenerationAttemptFence,options?:AgentAttemptObservationOptions)=>Promise<AttemptObservation>;
export interface AgentAttemptWatchOptions extends AgentAttemptObservationOptions {readonly maxReads?:number;readonly intervalMs?:number;readonly timeoutMs?:number}
export interface AgentAttemptWatchResult {
  readonly reason:"terminal_observed"|"not_dispatched"|"submission_unknown"|"read_limit"|"aborted"|"deadline";
  readonly readCount:number;
  readonly latest:AttemptObservation|null;
}
function limit(value:number|undefined,fallback:number,maximum:number):number{
  const result=value===undefined?fallback:value;if(!Number.isSafeInteger(result)||result<1||result>maximum)throw agentSubmissionError("AI_AGENT_OBSERVATION_OPTIONS_INVALID",400);return result;
}
async function backoff(ms:number,signal?:AbortSignal):Promise<void>{
  if(signal?.aborted)return;
  let timer:ReturnType<typeof setTimeout>|undefined,onAbort!:()=>void;
  try{await new Promise<void>(resolve=>{onAbort=resolve;signal?.addEventListener("abort",onAbort,{once:true});timer=setTimeout(resolve,ms);});}
  finally{if(timer!==undefined)clearTimeout(timer);signal?.removeEventListener("abort",onAbort);}
}
export function captureAgentAttemptWatchOptions(options:AgentAttemptWatchOptions={}){
  return Object.freeze({maxReads:limit(options.maxReads,10,30),intervalMs:limit(options.intervalMs,1000,10_000),timeoutMs:limit(options.timeoutMs,15_000,60_000),signal:options.signal});
}
export function createCreativeAgentAttemptWatcher(observeAttempt:ObserveAttempt){
  return async function watchAttempt(value:GenerationAttemptFence,options:AgentAttemptWatchOptions={}):Promise<AgentAttemptWatchResult>{
    const fence=captureAgentFence(value),{maxReads,intervalMs,timeoutMs,signal:callerSignal}=captureAgentAttemptWatchOptions(options);
    let latest:AttemptObservation|null=null,readCount=0;
    const result=(reason:AgentAttemptWatchResult["reason"]):AgentAttemptWatchResult=>Object.freeze({reason,readCount,latest});
    if(callerSignal?.aborted)return result("aborted");
    const controller=new AbortController(),signal=controller.signal,deadlineAt=performance.now()+timeoutMs;
    let stopReason:"aborted"|"deadline"|undefined;
    function stop(reason:"aborted"|"deadline"):void{
      if(stopReason)return;
      stopReason=reason;
      controller.abort(reason==="aborted"?callerSignal?.reason:agentSubmissionError("AI_AGENT_OBSERVATION_DEADLINE",504));
    }
    const onAbort=()=>stop("aborted"),timer=setTimeout(()=>stop("deadline"),timeoutMs);
    callerSignal?.addEventListener("abort",onAbort,{once:true});
    function checkStop():void{
      if(callerSignal?.aborted)stop("aborted");
      if(performance.now()>=deadlineAt)stop("deadline");
    }
    try{
    while(readCount<maxReads){
      checkStop();if(stopReason)return result(stopReason);
      readCount++;
      // Preserve every in-flight failure, including a stop reason: it cannot prove that a write was rolled back.
      const next=await observeAttempt(fence,{signal});
      const submission=captureAgentRecoverySubmission(next.observation.submission,fence.userId,fence.generationId,latest?.observation.submission);
      const task=next.observation.task?Object.freeze({...next.observation.task}):null;
      const previous=latest?captureAgentCheckpoint(latest.observation.submission,latest.recorded):undefined;
      const checkpoint=captureAgentCheckpoint(submission,next.recorded,previous);
      if(task){
        if(!checkpoint.recorded||checkpoint.recorded.taskId!==task.taskId||checkpoint.recorded.status!==task.status
          ||checkpoint.recorded.attemptCount!==fence.attemptCount||checkpoint.recorded.workerId!==fence.workerId)throw agentSubmissionError("AI_AGENT_CHECKPOINT_CONFLICT",502);
        assertAgentObservedProgress(latest?.observation.task?.status,task.status);
      }else if(submission.state==="bound"||submission.taskId!==null||checkpoint.recorded||!["prepared","dispatching","outcome_unknown"].includes(submission.state))throw agentSubmissionError("AI_AGENT_CHECKPOINT_CONFLICT",502);
      latest=Object.freeze({observation:Object.freeze({submission,task}),recorded:checkpoint.recorded});
      // A stop after recording began retains its real acknowledgement; it does not race or discard database completion.
      checkStop();if(stopReason)return result(stopReason);
      if(!task)return result(submission.state==="prepared"?"not_dispatched":"submission_unknown");
      if(task.status==="completed"||task.status==="failed")return result("terminal_observed");
      if(readCount<maxReads)await backoff(intervalMs,signal);
    }
    return result("read_limit");
    }finally{clearTimeout(timer);callerSignal?.removeEventListener("abort",onAbort);}
  };
}
