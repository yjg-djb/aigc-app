import { requireCreativeAgentId } from "../context/creative-agent-task.ts";
import { captureAgentPrivateBinding,type AgentPrivateReceiptRepository } from "../context/creative-agent-private-result.ts";
import { captureReviewedDesignSource } from "../context/creative-agent-reviewed-design.ts";
import { agentSubmissionError,requireAgentScope,type AgentSubmissionRepository,type AgentSubmissionPort } from "../context/creative-agent-submission.ts";
import type { ReviewedDesignSourceRepository } from "../context/confirmed-design.ts";

/** Read-only upstream recovery of metadata after private image publication.
 * No create/resume calls and no invented task version or review identifier. */
export function createCreativeAgentDesignIngestionService(dependencies:{
  readonly submissions:Pick<AgentSubmissionRepository,"find">;
  readonly receipts:Pick<AgentPrivateReceiptRepository,"find">;
  readonly agent:Pick<AgentSubmissionPort,"task"|"submissionScope">;
  readonly designs:ReviewedDesignSourceRepository;
}){
  const scope=requireAgentScope(dependencies.agent.submissionScope);
  return {
    async ingest(user:string,generation:string,signal?:AbortSignal){
      const userId=requireCreativeAgentId(user,"用户"),generationId=requireCreativeAgentId(generation,"创作任务");
      signal?.throwIfAborted();
      const found=await dependencies.submissions.find(userId,generationId);signal?.throwIfAborted();
      if(!found||found.userId!==userId||found.generationId!==generationId)throw agentSubmissionError("AI_AGENT_SUBMISSION_NOT_FOUND",404);
      const submission=Object.freeze({...found}),binding=captureAgentPrivateBinding(submission);
      if(binding.scopeHash!==scope)throw agentSubmissionError("AI_AGENT_SCOPE_CONFLICT");
      const receipt=await dependencies.receipts.find(userId,generationId);signal?.throwIfAborted();
      if(!receipt)throw agentSubmissionError("AI_AGENT_PRIVATE_RECEIPT_REQUIRED");
      const task=await dependencies.agent.task(binding.taskId,signal);signal?.throwIfAborted();
      const source=captureReviewedDesignSource(submission,task,receipt);
      // The repository rechecks completed private publication and active owner
      // under the revocation lock. Once saving starts, await its actual receipt.
      return dependencies.designs.registerReviewedSource(source);
    },
  };
}
