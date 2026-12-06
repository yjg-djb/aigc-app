import {AsyncLocalStorage} from "node:async_hooks";
import type {AgentAppClaim} from "../context/agent-app-task.ts";

const executing = new AsyncLocalStorage<AgentAppClaim>();

export function withAgentExecutionLease<T>(claim:AgentAppClaim, work:()=>Promise<T>):Promise<T> {
  return executing.run(claim,work);
}

export function agentExecutionLease(userId:string,generationId?:string):readonly [string,string,string,string,string,number] {
  const claim=executing.getStore();
  if(!claim || claim.fence.userId!==userId || generationId!==undefined && claim.fence.generationId!==generationId)
    throw Error("AGENT_EXECUTION_LEASE_REQUIRED");
  return [claim.fence.generationId,userId,claim.agent,claim.scopeHash,claim.fence.workerId,claim.fence.attemptCount];
}
