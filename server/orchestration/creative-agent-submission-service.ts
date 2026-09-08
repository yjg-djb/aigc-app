import { agentSubmissionError,agentSubmissionOutcomeUnknown,captureAgentFence,captureAgentRecoverySubmission,captureAgentSubmission,requireAgentLeaseSeconds,requireAgentScope,restoreAgentSubmissionInput,type AgentAttemptObservationOptions,type AgentRecoveryOptions,type AgentSubmission,type AgentSubmissionPort,type AgentSubmissionRepository } from "../context/creative-agent-submission.ts";
import { requireCreativeAgentId } from "../context/creative-agent-task.ts";
import { captureCreativeAgentDesignInput,type CreativeAgentDesignInput } from "../context/creative-agent-design.ts";
import { AI_GENERATION_DEFAULT_LEASE_SECONDS,type GenerationAttemptFence } from "../context/ai-generation.ts";
import { createCreativeAgentObserver } from "./creative-agent-observation.ts";
import { captureAgentAttemptWatchOptions,createCreativeAgentAttemptWatcher,type AgentAttemptWatchOptions } from "./creative-agent-attempt-watch.ts";
import { assertAgentObservedProgress,captureAgentCheckpoint,captureAgentCheckpointBinding } from "../context/creative-agent-checkpoint.ts";

export function createCreativeAgentSubmissionService(repository:AgentSubmissionRepository,port:AgentSubmissionPort) {
  const scopeHash=requireAgentScope(port.submissionScope);
  async function readCheckpoint(owner:string,id:string,signal?:AbortSignal,previous?:AgentSubmission){
    signal?.throwIfAborted();
    const found=await repository.find(owner,id);
    signal?.throwIfAborted();
    if(!found)throw agentSubmissionError("AI_AGENT_SUBMISSION_NOT_FOUND",404);
    let submission=captureAgentRecoverySubmission(found,owner,id,previous);
    if(submission.scopeHash!==scopeHash)throw agentSubmissionError("AI_AGENT_SCOPE_CONFLICT");
    const record=await repository.findObservation(owner,id),recorded=record?Object.freeze({...record}):null;
    signal?.throwIfAborted();
    if(recorded&&submission.state!=="bound"){
      // A concurrent bind and observation can commit between the two reads. Reconcile once, without retrying HTTP or writes.
      const latest=await repository.find(owner,id);
      signal?.throwIfAborted();
      submission=captureAgentCheckpointBinding(latest,submission);
    }
    return captureAgentCheckpoint(submission,recorded);
  }
  const service={
    async submitDesign(value:GenerationAttemptFence,input:CreativeAgentDesignInput) {
      // Capture before the first await; retain the existing durable dispatch fence,
      // unknown-receipt handling and authoritative identity from the claimed job.
      const command=captureCreativeAgentDesignInput(input);
      return service.submit(value,command);
    },
    async submit(value:GenerationAttemptFence,input:Record<string,unknown>) {
      const fence=captureAgentFence(value),command=captureAgentSubmission(scopeHash,fence.userId,input);
      const prepared=await repository.prepare(fence,command);
      if(prepared.state!=="prepared")return {submission:prepared,dispatched:false};
      // A manifest failure proves no create was dispatched by this call. Preserve the prepared command for an explicit retry.
      await port.preflightSubmission();
      const claimed=await repository.claim(fence,scopeHash);
      if(!claimed.dispatchToken) return {submission:claimed.submission,dispatched:false};
      // Dispatch always uses the committed bytes, never the caller's still-mutable object.
      try {
        const body:Record<string,unknown>=JSON.parse(claimed.submission.requestBody);
        const task=await port.createTask(fence.userId,{...body,idempotency_key:claimed.submission.idempotencyKey});
        const submission=await repository.bind(fence.userId,fence.generationId,claimed.dispatchToken,requireCreativeAgentId(task.taskId,"Agent 任务"));
        return {submission,dispatched:true};
      } catch(cause) {
        // Transport or receipt-write failure cannot prove that an external task was not created.
        try{await repository.markUnknown(fence.userId,fence.generationId,claimed.dispatchToken);}
        catch(recoveryCause){throw agentSubmissionOutcomeUnknown(cause,{cause:recoveryCause});}
        throw agentSubmissionOutcomeUnknown(cause);
      }
    },
    async recover(userId:string,generationId:string,options:AgentRecoveryOptions={}) {
      const owner=requireCreativeAgentId(userId,"用户"),id=requireCreativeAgentId(generationId,"生成任务");
      const signal=options.signal,previous=options.previousSubmission?Object.freeze({...options.previousSubmission}):undefined;
      const before=await readCheckpoint(owner,id,signal,previous),submission=before.submission;
      signal?.throwIfAborted();
      if(!submission.taskId) return {submission,task:null};
      const task=Object.freeze({...await port.task(submission.taskId,signal)});
      signal?.throwIfAborted();
      if(requireCreativeAgentId(task.taskId,"Agent 任务")!==submission.taskId) throw agentSubmissionError("AI_AGENT_TASK_CONFLICT",502);
      const latestRecord=await repository.findObservation(owner,id);
      signal?.throwIfAborted();
      const after=captureAgentCheckpoint(submission,latestRecord,before);
      assertAgentObservedProgress(after.recorded?.status,task.status);
      // Observation only: no local completion, credit settlement or artifact import.
      return {submission,task};
    },
    async checkpoint(userId:string,generationId:string){
      return readCheckpoint(requireCreativeAgentId(userId,"用户"),requireCreativeAgentId(generationId,"生成任务"));
    },
  };
  async function observeAttempt(value:GenerationAttemptFence,options:AgentAttemptObservationOptions={}){
      const fence=captureAgentFence(value),signal=options.signal;
      signal?.throwIfAborted();
      await repository.assertAttempt(fence);
      signal?.throwIfAborted();
      const observation=await service.recover(fence.userId,fence.generationId,{signal});
      signal?.throwIfAborted();
      if(!observation.task)return {observation,recorded:null};
      // Once recording starts, await its authoritative acknowledgement or failure; a late local stop cannot undo a commit.
      const recorded=await repository.recordObservation(fence,scopeHash,observation.task);
      // External progress evidence only; local completion and credit settlement still require their own authority.
      return {observation,recorded};
  }
  const watchAttempt=createCreativeAgentAttemptWatcher(observeAttempt);
  async function submitAndWatchAttempt(value:GenerationAttemptFence,input:Record<string,unknown>,options:AgentAttemptWatchOptions={}){
    const fence=captureAgentFence(value),watchOptions=captureAgentAttemptWatchOptions(options);
    watchOptions.signal?.throwIfAborted();
    // Once submission starts, preserve its actual receipt or unknown-outcome error. Never race or cancel the create command.
    const submitted=await service.submit(fence,input);
    const submission=captureAgentRecoverySubmission(submitted.submission,fence.userId,fence.generationId);
    // The observation budget starts here; a stop during submission prevents observing without discarding its receipt.
    const watch=await watchAttempt(fence,watchOptions);
    return Object.freeze({submission,dispatched:submitted.dispatched,watch});
  }
  async function resumeStoredAttempt(value:GenerationAttemptFence,options:AgentAttemptWatchOptions={}){
    const fence=captureAgentFence(value),watchOptions=captureAgentAttemptWatchOptions(options),signal=watchOptions.signal;
    signal?.throwIfAborted();
    await repository.assertAttempt(fence);
    const checkpoint=await readCheckpoint(fence.userId,fence.generationId,signal);
    const input=restoreAgentSubmissionInput(checkpoint.submission);
    // Reuse the exact persisted command. Submission rechecks the current fence and command under the job lock.
    return submitAndWatchAttempt(fence,input,watchOptions);
  }
  function renewAttempt(value:GenerationAttemptFence,leaseSeconds=AI_GENERATION_DEFAULT_LEASE_SECONDS){
    return repository.renewAttempt(captureAgentFence(value),scopeHash,requireAgentLeaseSeconds(leaseSeconds));
  }
  return {...service,observe:createCreativeAgentObserver(service.recover),observeAttempt,watchAttempt,submitAndWatchAttempt,resumeStoredAttempt,renewAttempt};
}
