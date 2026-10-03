import { createHash } from "node:crypto";
import type { GenerationAttemptFence } from "./ai-generation.ts";
import { agentAppError } from "./agent-app-task.ts";
import { privateResultId } from "./ai-private-result.ts";
import { requireJsonTree } from "./creative-agent-task.ts";
import { captureAgentPrivateBinding, type AgentPrivateBinding } from "./creative-agent-private-result.ts";
import { requireAgentScope, type AgentSubmission } from "./creative-agent-submission.ts";
import { displayIntentOutputs, validateDisplaySubmission, type DisplaySubmission } from "./display-agent-submission.ts";
import type { DisplayResultSnapshot } from "./display-agent-result.ts";

export type AgentFailureReason = "upstream_failed" | "partial_result" | "content_rejected" | "review_unavailable";
export interface AgentFailureEvidence {
  readonly taskId: string; readonly taskVersion: number; readonly scopeHash: string; readonly requestFingerprint: string;
  readonly reason: AgentFailureReason; readonly proofJson: string;
}
export type AgentFailureSink = (fence: GenerationAttemptFence, evidence: AgentFailureEvidence) => Promise<void>;
export function captureAgentFailure(value: AgentFailureEvidence): AgentFailureEvidence {
  requireJsonTree(value);
  if (!value || !Number.isSafeInteger(value.taskVersion) || value.taskVersion < 1 || !["upstream_failed", "partial_result", "content_rejected", "review_unavailable"].includes(value.reason)
    || typeof value.proofJson !== "string" || Buffer.byteLength(value.proofJson) > 16384) throw agentAppError("AI_AGENT_FAILURE_EVIDENCE_INVALID", 502);
  const proof: unknown = JSON.parse(value.proofJson); requireJsonTree(proof);
  return Object.freeze({ taskId: privateResultId(value.taskId), taskVersion: value.taskVersion, scopeHash: requireAgentScope(value.scopeHash),
    requestFingerprint: requireAgentScope(value.requestFingerprint), reason: value.reason, proofJson: value.proofJson });
}
export function agentFailure(binding: AgentPrivateBinding, version: number | undefined, reason: AgentFailureReason, proof: Readonly<Record<string, unknown>>): AgentFailureEvidence {
  if (typeof version !== "number") throw agentAppError("AI_AGENT_FAILURE_EVIDENCE_INVALID", 502);
  return captureAgentFailure({ taskId: binding.taskId, taskVersion: version, scopeHash: binding.scopeHash, requestFingerprint: binding.requestFingerprint, reason, proofJson: JSON.stringify(proof) });
}
export function failedAgentTask(submission: AgentSubmission | DisplaySubmission, task: { taskId: string; taskVersion?: number; status: string }): AgentFailureEvidence {
  if (task.status !== "failed" || task.taskId !== submission.taskId) throw agentAppError("AI_AGENT_FAILURE_EVIDENCE_INVALID", 502);
  return agentFailure(captureAgentPrivateBinding(submission), task.taskVersion, "upstream_failed", { status: "failed" });
}
/** Only a complete partition of selected output kinds proves a terminal partial result. */
export function partialDisplayFailure(submission: DisplaySubmission, snapshot: DisplayResultSnapshot): AgentFailureEvidence | null {
  const intent = validateDisplaySubmission(submission, submission.userId), binding = captureAgentPrivateBinding(submission);
  requireJsonTree(snapshot.result);
  if (snapshot.taskId !== binding.taskId || !snapshot.result || typeof snapshot.result !== "object" || Array.isArray(snapshot.result)) throw agentAppError("AI_AGENT_FAILURE_EVIDENCE_INVALID", 502);
  const result = snapshot.result as Record<string, unknown>;
  if (result.completion_state !== "partial") return null;
  const serialized = JSON.stringify(snapshot.result);
  if (!Number.isSafeInteger(snapshot.taskVersion) || snapshot.taskVersion < 3 || Buffer.byteLength(serialized) > 1048576) throw agentAppError("AI_AGENT_FAILURE_EVIDENCE_INVALID", 502);
  const kinds = (value: unknown): string[] => {
    if (!Array.isArray(value)) throw agentAppError("AI_AGENT_FAILURE_EVIDENCE_INVALID", 502);
    return value.map(item => { if (!item || typeof item !== "object" || typeof item.kind !== "string") throw agentAppError("AI_AGENT_FAILURE_EVIDENCE_INVALID", 502); return item.kind as string; });
  };
  const generated = kinds(result.generated_assets), failed = kinds(result.failed_assets), all = [...generated, ...failed];
  const outputs = displayIntentOutputs(intent);
  if (!generated.length || !failed.length || all.length !== outputs.length || new Set(all).size !== all.length || all.some(kind => !outputs.includes(kind as typeof outputs[number]))) return null;
  const assets = result.generated_assets as Record<string, unknown>[], failures = result.failed_assets as Record<string, unknown>[];
  const assetIds = assets.map(asset => privateResultId(asset.asset_id));
  if (new Set(assetIds).size !== assetIds.length || assets.some(asset => typeof asset.content_sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(asset.content_sha256)
    || !Number.isSafeInteger(asset.byte_length) || Number(asset.byte_length) < 1 || !["image/png", "image/jpeg", "image/webp"].includes(String(asset.mime_type)))
    || failures.some(item => !["generation", "review"].includes(String(item.stage)) || !Number.isSafeInteger(item.attempts) || Number(item.attempts) < 1 || Number(item.attempts) > 3
      || typeof item.reason !== "string" || !item.reason.trim() || Array.from(item.reason).length > 500)) return null;
  return agentFailure(binding, snapshot.taskVersion, "partial_result", { status: "completed", generated: generated.sort(), failed: failed.sort(), snapshotSha256: createHash("sha256").update(serialized).digest("hex") });
}
export function rejectedAgentContent(binding: AgentPrivateBinding, taskVersion: number | undefined, artifactId: string, sha256: string,
  review: { decision: string; sha256: string; reviewId: string; policyVersion: string }): AgentFailureEvidence | null {
  if (review.decision !== "block" || review.sha256 !== sha256) return null;
  for (const value of [artifactId, review.reviewId, review.policyVersion]) if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value)) throw agentAppError("AI_AGENT_FAILURE_EVIDENCE_INVALID", 502);
  return agentFailure(binding, taskVersion, "content_rejected", { status: "completed", artifactId, sha256: requireAgentScope(sha256), decision: "block", reviewId: review.reviewId, reviewPolicy: review.policyVersion });
}
