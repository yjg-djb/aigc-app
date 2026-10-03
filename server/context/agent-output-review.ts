import type { GenerationAttemptFence } from "./ai-generation.ts";
import type { AgentPrivateArtifact, AgentPrivateReviewPort } from "./creative-agent-private-result.ts";
import { captureAgentPrivateReceipt } from "./creative-agent-private-result.ts";
import { safetyHash } from "./agent-safety-review.ts";

export type OutputReviewMetadata = Omit<AgentPrivateArtifact, "bytes">;
export type OutputReviewDecision = Awaited<ReturnType<AgentPrivateReviewPort["review"]>>;
export type OutputReviewSink = (fence: GenerationAttemptFence, metadata: OutputReviewMetadata, decision: OutputReviewDecision, taskVersion: number) => Promise<void>;

/** Same exact identity used by the durable supplier journal; expiry is deliberately excluded. */
export function outputReviewBinding(metadata: OutputReviewMetadata) {
  const m = captureAgentPrivateReceipt({ ...metadata, reviewId: "pending", reviewPolicy: "pending" });
  return { userId: m.userId, generationId: m.generationId, projectId: m.projectId, taskId: m.taskId,
    scopeHash: m.scopeHash, idempotencyKey: m.idempotencyKey, requestFingerprint: m.requestFingerprint,
    artifactId: m.artifactId, providerRequestId: m.providerRequestId, sha256: m.sha256, byteLength: m.byteLength, contentType: m.contentType };
}
export function outputReviewIdentity(metadata: OutputReviewMetadata, reviewScope: string) {
  const binding = outputReviewBinding(metadata), bindingJson = JSON.stringify(binding);
  return { binding, bindingJson, inputSha256: safetyHash(bindingJson),
    dataId: safetyHash(JSON.stringify({ scopeHash: reviewScope, generationId: binding.generationId, artifactId: binding.artifactId })) };
}
