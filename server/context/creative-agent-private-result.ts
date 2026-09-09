import type { GenerationAttemptFence } from "./ai-generation.ts";
import { privateResultError, privateResultId, validatePrivateResult, type PrivateResultDescriptor } from "./ai-private-result.ts";
import { requireAgentScope, type AgentSubmission } from "./creative-agent-submission.ts";
import type { CreativeAgentTask } from "./creative-agent-task.ts";

export interface AgentPrivateBinding {
  readonly userId: string; readonly generationId: string; readonly projectId: string; readonly taskId: string;
  readonly scopeHash: string; readonly idempotencyKey: string; readonly requestFingerprint: string;
}
export interface AgentPrivateArtifact extends AgentPrivateBinding, PrivateResultDescriptor {
  readonly artifactId: string; readonly providerRequestId: string; readonly bytes: Uint8Array;
}
export interface AgentPrivateReceipt extends AgentPrivateBinding, PrivateResultDescriptor {
  readonly artifactId: string; readonly providerRequestId: string; readonly reviewId: string; readonly reviewPolicy: string;
}
/** Application-side candidate ports, not an assertion that the existing Agent HTTP API supports them. */
export interface AgentPrivateArtifactPort {
  readonly scopeHash: string;
  read(submission: AgentSubmission, task: CreativeAgentTask, signal: AbortSignal): Promise<AgentPrivateArtifact>;
}
export interface AgentPrivateReviewPort {
  review(artifact: Omit<AgentPrivateArtifact, "bytes">, bytes: Uint8Array, signal: AbortSignal): Promise<{
    readonly decision: "allow" | "review" | "block"; readonly sha256: string; readonly reviewId: string; readonly policyVersion: string;
  }>;
}
export interface AgentPrivateReceiptRepository {
  prepare(fence: GenerationAttemptFence, receipt: AgentPrivateReceipt, storageIdentity?: string): Promise<AgentPrivateReceipt>;
  find(userId: string, generationId: string): Promise<AgentPrivateReceipt | null>;
}
export const agentPrivateResultError = () => privateResultError("AI_AGENT_PRIVATE_RESULT_INVALID", 502);
function reference(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value)) throw agentPrivateResultError();
  return value;
}
export function captureAgentPrivateBinding(submission: Pick<AgentSubmission, keyof AgentPrivateBinding | "state">): AgentPrivateBinding {
  if (submission.state !== "bound" || !submission.taskId) throw privateResultError("AI_AGENT_PRIVATE_TASK_BINDING_REQUIRED", 409);
  return Object.freeze({ userId: privateResultId(submission.userId), generationId: privateResultId(submission.generationId), projectId: privateResultId(submission.projectId),
    taskId: privateResultId(submission.taskId), scopeHash: requireAgentScope(submission.scopeHash), idempotencyKey: privateResultId(submission.idempotencyKey), requestFingerprint: requireAgentScope(submission.requestFingerprint) });
}
export function captureAgentPrivateReceipt(input: unknown): AgentPrivateReceipt {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw agentPrivateResultError();
  const v = input as Record<string, unknown>;
  const descriptor = validatePrivateResult({ userId: privateResultId(v.userId), generationId: privateResultId(v.generationId), sha256: requireAgentScope(v.sha256),
    byteLength: typeof v.byteLength === "number" ? v.byteLength : NaN, contentType: v.contentType as PrivateResultDescriptor["contentType"], expiresAt: typeof v.expiresAt === "string" ? v.expiresAt : "" });
  return Object.freeze({ ...descriptor, projectId: privateResultId(v.projectId), taskId: privateResultId(v.taskId), scopeHash: requireAgentScope(v.scopeHash),
    idempotencyKey: privateResultId(v.idempotencyKey), requestFingerprint: requireAgentScope(v.requestFingerprint), artifactId: reference(v.artifactId),
    providerRequestId: reference(v.providerRequestId), reviewId: reference(v.reviewId), reviewPolicy: reference(v.reviewPolicy) });
}
export function assertAgentPrivateBinding(actual: AgentPrivateBinding, expected: AgentPrivateBinding): void {
  for (const key of ["userId", "generationId", "projectId", "taskId", "scopeHash", "idempotencyKey", "requestFingerprint"] as const) {
    if (actual[key] !== expected[key]) throw agentPrivateResultError();
  }
}
