import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { failedAgentTask, partialDisplayFailure, rejectedAgentContent } from "../../server/context/agent-app-failure.ts";
import { captureAgentPrivateBinding } from "../../server/context/creative-agent-private-result.ts";
import { displayWire } from "../fixtures/display-agent-submission.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";

describe("Agent undelivered evidence boundary", () => {
  const bound = () => ({ ...displayWire().submission, state: "bound" as const, taskId: randomUUID(), dispatchToken: randomUUID() });
  it.each([undefined, 0, -1, 1.2, NaN])("rejects unversioned or invalid failure snapshots %s", taskVersion => {
    const submission = bound(); expect(() => failedAgentTask(submission, { taskId: submission.taskId, taskVersion, status: "failed" })).toThrow();
  });
  it.each(["queued", "processing", "completed"])("does not treat %s as failed", status => {
    const submission = bound(); expect(() => failedAgentTask(submission, { taskId: submission.taskId, taskVersion: 3, status })).toThrow();
  });
  it("rejects a failed receipt belonging to another task", () => {
    expect(() => failedAgentTask(bound(), { taskId: randomUUID(), taskVersion: 3, status: "failed" })).toThrow();
  });
  it("requires a real block tied to exactly the reviewed bytes", () => {
    const binding = captureAgentPrivateBinding(bound()), sha = "a".repeat(64), review = { decision: "review", sha256: sha, reviewId: randomUUID(), policyVersion: "v1" };
    expect(rejectedAgentContent(binding, 3, randomUUID(), sha, review)).toBeNull();
    expect(rejectedAgentContent(binding, 3, randomUUID(), sha, { ...review, decision: "block", sha256: "b".repeat(64) })).toBeNull();
    expect(() => rejectedAgentContent(binding, 3, randomUUID(), sha, { ...review, decision: "block", reviewId: "../secret" })).toThrow();
  });
  it("validates the partial output partition and original failed-asset contract", () => {
    const submission = bound(), wire = displayResultWire(submission), missing = wire.result.generated_assets.pop()!;
    const result = { ...wire.result, completion_state: "partial", failed_assets: [{ kind: missing.kind, stage: "generation", attempts: 1, reason: "generation failed" }] };
    const valid = partialDisplayFailure(submission, { ...wire.snapshot, result }); expect(valid?.reason).toBe("partial_result"); expect(valid?.proofJson).not.toContain("https:");
    expect(partialDisplayFailure(submission, { ...wire.snapshot, result: { ...result, failed_assets: [] } })).toBeNull();
    expect(partialDisplayFailure(submission, { ...wire.snapshot, result: { ...result, failed_assets: [{ ...result.failed_assets[0], stage: "unknown" }] } })).toBeNull();
    expect(() => partialDisplayFailure(submission, { ...wire.snapshot, taskId: randomUUID(), result })).toThrow();
  });
});
