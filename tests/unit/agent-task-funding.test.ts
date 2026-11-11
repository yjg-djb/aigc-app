// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decodeTask } from "../../apps/mobile/src/shared/ai/agentClient/decoder.ts";
import { creationTaskCredits } from "../../apps/mobile/src/features/create/creationTaskCredits.ts";
import { projectAgentBilling } from "../../server/api/routes/agent-billing-response.ts";
const task = () => ({ id: randomUUID(), agent: "creative", projectId: randomUUID(), state: "queued", canCancel: true,
  dispatchExpiresAt: null, reason: null, submissionState: null, taskVersion: null, updatedAt: new Date().toISOString(), assets: [], design: null,
  billing: { credits: 2, priceVersion: "test-v1", state: "reserved", undeliveredPolicy: "release_undelivered_v1" } });
describe("authority-bound task funding", () => {
  it.each(["daily", "purchase"])("keeps %s tasks at zero paid credits without changing the quote", source => {
    const raw = task(); const result = decodeTask({ ...raw, billing: { ...raw.billing, funding: { source, reservedCredits: 0, chargedCredits: 0 } } });
    expect(result.billing.credits).toBe(2); expect(creationTaskCredits(result)).toBe(0);
  });
  it.each(["reserved", "charged", "released"])("distinguishes paid %s from consumed credits", state => {
    const raw = task(), chargedCredits = state === "charged" ? 2 : 0;
    const result = decodeTask({ ...raw, billing: { ...raw.billing, state, funding: { source: "credits", reservedCredits: state === "reserved" ? 2 : 0, chargedCredits } } });
    expect(creationTaskCredits(result)).toBe(chargedCredits);
  });
  it("preserves historical price contracts when no funding evidence exists", () => {
    const result = decodeTask(task()); expect(result.billing.funding).toBeUndefined(); expect(creationTaskCredits(result)).toBe(2);
    expect(creationTaskCredits(null)).toBeUndefined();
  });
  it.each([
    { source: "daily", reservedCredits: 1, chargedCredits: 0 },
    { source: "credits", reservedCredits: 0, chargedCredits: 2 },
    { source: "credits", reservedCredits: 3, chargedCredits: 0 },
    { source: "unknown", reservedCredits: 0, chargedCredits: 0 },
    { source: "daily", reservedCredits: 0, chargedCredits: 0, invented: true },
  ])("rejects invalid funding without weakening strict decoding (%j)", funding => {
    const raw = task(); expect(() => decodeTask({ ...raw, billing: { ...raw.billing, funding } })).toThrow();
  });
  it("projects all task envelopes for old clients without mutating facts or arbitrary commands", () => {
    const raw = task(), current = { ...raw, billing: { ...raw.billing, funding: { source: "daily", reservedCredits: 0, chargedCredits: 0 } } };
    const payload = { item: current, task: current, items: [current], command: { item: current } };
    expect(projectAgentBilling(payload, false)).toEqual({ item: raw, task: raw, items: [raw], command: { item: current } });
    expect(projectAgentBilling(payload, true)).toBe(payload); expect(current.billing.funding.source).toBe("daily");
  });
});
