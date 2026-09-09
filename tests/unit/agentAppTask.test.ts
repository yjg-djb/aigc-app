import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { captureAgentAppCommand, captureAgentAppPolicy } from "../../server/context/agent-app-task.ts";
import { captureAgentAppCancellation } from "../../server/context/agent-app-termination.ts";
import { displayWire } from "../fixtures/display-agent-submission.ts";

describe("Agent App user intent boundary", () => {
  const base = () => ({ idempotencyKey: randomUUID(), expectedPriceVersion: "v1", input: { projectId: randomUUID(), requestText: "  blue coat  " } });
  it("normalizes creation to its independent workflow and captures caller data", () => {
    const input = { ...base(), input: { ...base().input, constraints: ["retain pockets"] } };
    const command = captureAgentAppCommand("creative", input); input.input.constraints[0] = "changed";
    expect(command.input.creative_agent).toMatchObject({ skip_presentation: true, idempotency_key: input.idempotencyKey, creative: { text: "blue coat", constraints: ["retain pockets"] } });
  });
  it("canonicalizes display output ordering without losing the selected design version", () => {
    const intent = displayWire().intent, command = { idempotencyKey: randomUUID(), expectedPriceVersion: "v1", input: intent };
    const first = captureAgentAppCommand("display", command), second = captureAgentAppCommand("display", { ...command, input: { ...intent, selection: { ...intent.selection, outputs: [...intent.selection.outputs].reverse() } } });
    expect(second.fingerprint).toBe(first.fingerprint); expect(first.projectId).toBe(intent.projectId);
  });
  it.each([null, [], {}, { userId: randomUUID() }, { credits: 0 }, { input: { requestText: "x" } }, { expectedPriceVersion: "" }, { idempotencyKey: "../escape" }, { input: { projectId: randomUUID(), requestText: "x", referenceUrl: "https://external.invalid" } }])("rejects malformed or privileged creation input %j", override => {
    expect(() => captureAgentAppCommand("creative", override === null || Array.isArray(override) ? override : { ...base(), ...override, ...(override && Object.keys(override).length === 0 ? { input: null } : {}) })).toThrow();
  });
  it("does not invoke a client accessor", () => {
    const getter = vi.fn(() => "v1"), body = base(); Object.defineProperty(body, "expectedPriceVersion", { get: getter, enumerable: true });
    expect(() => captureAgentAppCommand("creative", body)).toThrow(); expect(getter).not.toHaveBeenCalled();
  });
  it.each([null, {}, { projectId: randomUUID() }, { ...displayWire().intent, modelId: null }, { ...displayWire().intent, url: "https://external.invalid" }])("rejects malformed display selection %j", input => {
    expect(() => captureAgentAppCommand("display", { ...base(), input })).toThrow();
  });
  it.each([0, -1, 1.5, 10001, NaN])("rejects invalid server credits %s", credits => {
    expect(() => captureAgentAppPolicy({ credits, priceVersion: "v1", provider: "original", model: "test", scopeHash: "a".repeat(64), dispatchTtlSeconds: 300, undeliveredPolicy: "hold_for_review_v1" })).toThrow();
  });
  it.each([0, 59, 60.5, 86401, NaN])("rejects invalid dispatch TTL %s", dispatchTtlSeconds => {
    expect(() => captureAgentAppPolicy({ credits: 1, priceVersion: "v1", provider: "original", model: "test", scopeHash: "a".repeat(64), dispatchTtlSeconds, undeliveredPolicy: "hold_for_review_v1" })).toThrow();
  });
  it.each([null, {}, { idempotencyKey: "../escape" }, { idempotencyKey: randomUUID(), credits: 100 }, { idempotencyKey: randomUUID(), reason: "dispatch_expired" }])("rejects invalid cancellation %j", body => {
    expect(() => captureAgentAppCancellation(body)).toThrow();
  });
});
