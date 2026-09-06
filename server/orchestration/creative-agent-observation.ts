import { agentSubmissionError,captureAgentRecoverySubmission,type AgentRecoveryOptions,type AgentSubmission } from "../context/creative-agent-submission.ts";
import { requireCreativeAgentId,type CreativeAgentTask } from "../context/creative-agent-task.ts";

interface Observation {readonly submission:AgentSubmission;readonly task:CreativeAgentTask|null}
export interface AgentObservationOptions {
  readonly maxReads?:number;
  readonly intervalMs?:number;
  readonly timeoutMs?:number;
  readonly signal?:AbortSignal;
}
export interface AgentObservationResult {
  readonly reason:"terminal_observed"|"not_dispatched"|"submission_unknown"|"read_limit"|"deadline"|"aborted";
  readonly observation:Observation|null;
  // Counts repository recovery calls, not HTTP requests (a recovery may need no HTTP or a manifest plus GET).
  readonly readCount:number;
}
type Recover=(userId:string,generationId:string,options?:AgentRecoveryOptions)=>Promise<Observation>;
type StopReason="deadline"|"aborted";

function limit(value:number|undefined,fallback:number,maximum:number):number {
  const result=value===undefined?fallback:value;
  if(!Number.isSafeInteger(result)||result<1||result>maximum)throw agentSubmissionError("AI_AGENT_OBSERVATION_OPTIONS_INVALID",400);
  return result;
}
function capture(value:Observation,owner:string,id:string,previous:Observation|null):Observation {
  const submission=captureAgentRecoverySubmission(value.submission,owner,id,previous?.submission),task=value.task?Object.freeze({...value.task}):null;
  if(submission.state==="bound"){
    if(!task||!submission.taskId||task.taskId!==submission.taskId)throw agentSubmissionError("AI_AGENT_TASK_CONFLICT",502);
    const rank=new Map<CreativeAgentTask["status"],number>([["queued",0],["processing",1],["completed",2],["failed",2]]);
    const current=rank.get(task.status),last=previous?.task?rank.get(previous.task.status):undefined;
    if(current===undefined||last!==undefined&&current<last)throw agentSubmissionError("AI_AGENT_OBSERVATION_STATE_CONFLICT",502);
  }else if(!["prepared","dispatching","outcome_unknown"].includes(submission.state)||submission.taskId!==null||task!==null||previous?.task){
    throw agentSubmissionError("AI_AGENT_OBSERVATION_STATE_CONFLICT",502);
  }
  // Artifact fields stay opaque. This snapshot is never an owned-result or billing receipt.
  return Object.freeze({submission,task});
}

export function createCreativeAgentObserver(recover:Recover) {
  return async function observe(userId:string,generationId:string,options:AgentObservationOptions={}):Promise<AgentObservationResult> {
    const owner=requireCreativeAgentId(userId,"用户"),id=requireCreativeAgentId(generationId,"生成任务");
    const maxReads=limit(options.maxReads,10,30),intervalMs=limit(options.intervalMs,1000,10_000),timeoutMs=limit(options.timeoutMs,15_000,60_000),signal=options.signal;
    let observation:Observation|null=null,readCount=0,stopReason:StopReason|undefined;
    const result=(reason:AgentObservationResult["reason"]):AgentObservationResult=>Object.freeze({reason,observation,readCount});
    if(signal?.aborted)return result("aborted");
    const deadlineAt=Date.now()+timeoutMs;
    const controller=new AbortController();
    let wakeStop!:(value:{readonly stopped:StopReason})=>void;
    const stopped=new Promise<{readonly stopped:StopReason}>(resolve=>{wakeStop=resolve;});
    function stop(reason:StopReason):void {if(!stopReason){stopReason=reason;wakeStop({stopped:reason});controller.abort();}}
    const onAbort=()=>stop("aborted");
    const deadlineTimer=setTimeout(()=>stop("deadline"),timeoutMs);
    let delayTimer:ReturnType<typeof setTimeout>|undefined;
    signal?.addEventListener("abort",onAbort,{once:true});
    try {
      while(readCount<maxReads){
        if(signal?.aborted)stop("aborted");
        if(Date.now()>=deadlineAt)stop("deadline");
        if(stopReason)return result(stopReason);
        readCount++;
        const next=await Promise.race([recover(owner,id,{signal:controller.signal,previousSubmission:observation?.submission}).then(value=>({value})),stopped]);
        if(signal?.aborted)stop("aborted");
        if(Date.now()>=deadlineAt)stop("deadline");
        if(stopReason)return result(stopReason);
        if("stopped" in next)return result(next.stopped);
        observation=capture(next.value,owner,id,observation);
        if(!observation.task)return result(observation.submission.state==="prepared"?"not_dispatched":"submission_unknown");
        if(observation.task.status==="completed"||observation.task.status==="failed")return result("terminal_observed");
        if(readCount===maxReads)return result("read_limit");
        await Promise.race([new Promise<void>(resolve=>{delayTimer=setTimeout(resolve,intervalMs);}),stopped]);
        if(delayTimer!==undefined){clearTimeout(delayTimer);delayTimer=undefined;}
      }
      return result("read_limit");
    }finally{
      clearTimeout(deadlineTimer);if(delayTimer!==undefined)clearTimeout(delayTimer);
      signal?.removeEventListener("abort",onAbort);
    }
  };
}
