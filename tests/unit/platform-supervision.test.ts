import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { supervisionMutation, supervisionQuery } from "../../server/context/platform-supervision.ts";
import { publicationPolicyDecision } from "../../server/context/publication-policy.ts";
describe("supervision validation", () => {
  it("rejects forged quota inputs and invalid cursors", () => {
    const body = { action: "quota", expected_version: 1, reason: "Valid reason", idempotency_key: randomUUID(), daily_limit: 20, active_limit: 3, credit_delta: 0, expires_at: new Date(Date.now() + 86400000).toISOString() };
    expect(supervisionMutation(body).dailyLimit).toBe(20);
    for (const override of [{ daily_limit: "20" }, { daily_limit: -1 }, { active_limit: 11 }, { credit_delta: 1.5 }, { expires_at: "2020-01-01" }, { reason: "" }]) expect(() => supervisionMutation({ ...body, ...override })).toThrow();
    for (const query of ["cursor=bad", "limit=100", "status=draft"]) expect(() => supervisionQuery(new URLSearchParams(query))).toThrow();
  });
  it("never lowers a static or configured publication restriction", () => {
    expect(publicationPolicyDecision("Original", "allow", true, [])).toBe("review");
    expect(publicationPolicyDecision("Original", "review", false, [])).toBe("review");
    expect(publicationPolicyDecision("ＡＢＣ", "allow", false, [{ term: "abc", match_mode: "exact", decision: "block" }])).toBe("block");
    expect(publicationPolicyDecision("Original", "block", false, [{ term: "Original", match_mode: "contains", decision: "allow" }])).toBe("block");
  });
});
