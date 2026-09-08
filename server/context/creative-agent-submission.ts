import { createHash } from "node:crypto";
import { AI_GENERATION_MAX_LEASE_SECONDS,aiGenerationError,requireAiWorkerId,type GenerationAttemptFence } from "./ai-generation.ts";
import { captureCreativeAgentCommand,requireCreativeAgentId,type CreativeAgentTask } from "./creative-agent-task.ts";

export type AgentSubmissionState="prepared"|"dispatching"|"outcome_unknown"|"bound";
export interface AgentSubmissionCommand {
  readonly scopeHash:string;readonly idempotencyKey:string;readonly requestBody:string;readonly requestFingerprint:string;
}
export interface AgentSubmission extends AgentSubmissionCommand {
  readonly generationId:string;readonly userId:string;readonly projectId:string;readonly state:AgentSubmissionState;
  readonly dispatchToken:string|null;readonly taskId:string|null;readonly createdAt:string;readonly updatedAt:string;
}
export interface AgentRecoveryOptions {
  readonly signal?:AbortSignal;
  readonly previousSubmission?:AgentSubmission;
}
export interface AgentAttemptObservationOptions {
  readonly signal?:AbortSignal;
}
export interface AgentTaskObservation {
  readonly generationId:string;readonly userId:string;readonly scopeHash:string;readonly taskId:string;
  readonly status:CreativeAgentTask["status"];readonly attemptCount:number;readonly workerId:string;
  readonly version:number;readonly createdAt:string;readonly observedAt:string;
}
export interface AgentAttemptLease extends GenerationAttemptFence {readonly leaseUntil:string}
export function requireAgentLeaseSeconds(value:number):number {
  if(!Number.isSafeInteger(value)||value<1||value>AI_GENERATION_MAX_LEASE_SECONDS)throw agentSubmissionError("AI_AGENT_LEASE_SECONDS_INVALID",400);
  return value;
}
export function captureAgentRecoverySubmission(value:AgentSubmission,owner:string,id:string,previous?:AgentSubmission):AgentSubmission {
  const submission=Object.freeze({...value});
  if(submission.userId!==owner||submission.generationId!==id)throw agentSubmissionError("AI_AGENT_OBSERVATION_IDENTITY_CONFLICT",502);
  const fields=["generationId","userId","projectId","scopeHash","idempotencyKey","requestBody","requestFingerprint","dispatchToken","taskId","createdAt"] as const;
  if(previous&&fields.some(field=>submission[field]!==previous[field]))throw agentSubmissionError("AI_AGENT_OBSERVATION_IDENTITY_CONFLICT",502);
  return submission;
}
export interface AgentSubmissionRepository {
  renewAttempt(fence:GenerationAttemptFence,scopeHash:string,leaseSeconds:number):Promise<AgentAttemptLease>;
  assertAttempt(fence:GenerationAttemptFence):Promise<void>;
  prepare(fence:GenerationAttemptFence,command:AgentSubmissionCommand):Promise<AgentSubmission>;
  claim(fence:GenerationAttemptFence,scopeHash:string):Promise<{readonly submission:AgentSubmission;readonly dispatchToken:string|null}>;
  find(userId:string,generationId:string):Promise<AgentSubmission|null>;
  bind(userId:string,generationId:string,dispatchToken:string,taskId:string):Promise<AgentSubmission>;
  markUnknown(userId:string,generationId:string,dispatchToken:string):Promise<AgentSubmission>;
  recordObservation(fence:GenerationAttemptFence,scopeHash:string,task:CreativeAgentTask):Promise<AgentTaskObservation>;
  findObservation(userId:string,generationId:string):Promise<AgentTaskObservation|null>;
}
export interface AgentSubmissionPort {
  readonly submissionScope:string|null;
  preflightSubmission():Promise<void>;
  createTask(userId:string,input:Record<string,unknown>):Promise<CreativeAgentTask>;
  task(taskId:string,signal?:AbortSignal):Promise<CreativeAgentTask>;
}
export interface AgentSubmissionLookupPort {
  readonly submissionScope:string|null;
  findSubmission(userId:string,projectId:string,idempotencyKey:string,signal?:AbortSignal):Promise<{
    readonly task:CreativeAgentTask;readonly requestFingerprint:string;
  }|null>;
}
export function agentSubmissionError(code:string,status=409):Error {
  return aiGenerationError("创作任务提交状态需要核对",status,code);
}
export function agentSubmissionOutcomeUnknown(cause:unknown,recoveryFailure?:{readonly cause:unknown}):Error {
  const error=Object.assign(agentSubmissionError("AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",503),{recoveryWriteFailed:recoveryFailure!==undefined});
  // Keep both diagnostics available internally without serializing provider/SQL details as public error fields.
  Object.defineProperty(error,"cause",{value:recoveryFailure?new AggregateError([cause,recoveryFailure.cause],"Agent submission and recovery write failed"):cause,configurable:true,writable:true});
  return error;
}
export function requireAgentScope(value:unknown):string {
  if(typeof value!=="string" || !/^[a-f0-9]{64}$/u.test(value)) throw agentSubmissionError("AI_AGENT_SCOPE_INVALID",503);
  return value;
}
export function captureAgentFence(fence:GenerationAttemptFence):GenerationAttemptFence {
  if(!Number.isSafeInteger(fence.attemptCount) || fence.attemptCount<1) throw agentSubmissionError("AI_AGENT_LEASE_INVALID",400);
  return Object.freeze({generationId:requireCreativeAgentId(fence.generationId,"生成任务"),userId:requireCreativeAgentId(fence.userId,"用户"),
    workerId:requireAiWorkerId(fence.workerId),attemptCount:fence.attemptCount});
}
export function captureAgentSubmission(scopeHash:string,userId:string,input:Record<string,unknown>):AgentSubmissionCommand {
  const command=captureCreativeAgentCommand(userId,input);
  return Object.freeze({scopeHash:requireAgentScope(scopeHash),idempotencyKey:command.idempotencyKey,requestBody:command.body,
    requestFingerprint:createHash("sha256").update(command.body).digest("hex")});
}
export function restoreAgentSubmissionInput(submission:AgentSubmission):Readonly<Record<string,unknown>> {
  try{
    if(typeof submission.requestBody!=="string"||Buffer.byteLength(submission.requestBody,"utf8")>256*1024)throw new Error("invalid stored body");
    const body:unknown=JSON.parse(submission.requestBody);
    if(!body||typeof body!=="object"||Array.isArray(body))throw new Error("invalid stored command");
    const input:Record<string,unknown>={...body,idempotency_key:submission.idempotencyKey};
    const command=captureAgentSubmission(submission.scopeHash,submission.userId,input);
    if(command.requestBody!==submission.requestBody||command.requestFingerprint!==submission.requestFingerprint
      ||command.idempotencyKey!==submission.idempotencyKey||input.project_id!==submission.projectId)throw new Error("stored command mismatch");
    return Object.freeze(input);
  }catch{
    // A corrupt persisted command is never repaired or dispatched from partially decoded data.
    throw agentSubmissionError("AI_AGENT_COMMAND_CONFLICT");
  }
}
