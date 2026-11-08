import { describe, expect, it } from "vitest";
import { captureExperienceCommand } from "../../server/context/ai-experience-policy.ts";
import { normalizeExperiencePolicy, validateExperiencePolicy, type ExperiencePolicy } from "../../shared/ai-experience-policy.ts";
import { permissionsFor } from "../../server/context/platform-governance.ts";
const policy: ExperiencePolicy = { daily: { total: 30 }, reset: { hour: 0, timezone: "Asia/Shanghai" }, protection: { concurrent: 1, requestsPerMinute: 6, cooldownSeconds: 10 }, purchase: { enabled: false, minimumPaidFen: 10000, creation: 5, display: 10, monthlyOrderCap: 3, expiresDays: 30 } };
const id = "396cbbde-7026-4d67-a105-2fae0f99ac55";
describe("experience policy input boundaries", () => {
  it("accepts zero daily allowance without coercing it to a fallback", () => {
    const value = { ...policy, daily: { total: 0 } };
    expect(validateExperiencePolicy(value)).toEqual([]);
    expect(captureExperienceCommand({ action: "save_draft", expectedRevision: 0, reason: "后台规则验证", idempotencyKey: id, policy: value }, id)).toMatchObject({ policy: { daily: { total: 0 } } });
  });
  it.each([-1, 1.5, NaN, Infinity, "3", null, 1001])("rejects invalid daily allowance %s", daily => {
    expect(validateExperiencePolicy({ ...policy, daily: { total: daily } })).toContainEqual(expect.objectContaining({ field: "daily.total" }));
  });
  it("rejects unknown settings and unimplemented refund fields", () => {
    expect(validateExperiencePolicy({ ...policy, refundAbuse: true }).length).toBeGreaterThan(0);
    expect(validateExperiencePolicy({ ...policy, purchase: { ...policy.purchase, clawback: true } }).length).toBeGreaterThan(0);
  });
  it("does not allow enabled rewards with zero gifts", () => {
    expect(validateExperiencePolicy({ ...policy, purchase: { ...policy.purchase, enabled: true, creation: 0, display: 0 } })).toContainEqual(expect.objectContaining({ field: "purchase.creation" }));
  });
  it("requires matching idempotency header, reason and revision", () => {
    const body = { action: "save_draft", expectedRevision: 0, reason: "后台规则验证", idempotencyKey: id, policy };
    expect(() => captureExperienceCommand(body, "different")).toThrow();
    expect(() => captureExperienceCommand({ ...body, reason: "" }, id)).toThrow();
    expect(() => captureExperienceCommand({ ...body, expectedRevision: -1 }, id)).toThrow();
    expect(() => captureExperienceCommand({ ...body, role: "super_admin" }, id)).toThrow();
  });
  it("requires an explicit UTC schedule or immediate publication", () => {
    const body = { action: "publish", expectedRevision: 1, reason: "发布规则验证", idempotencyKey: id };
    expect(() => captureExperienceCommand(body, id)).toThrow();
    expect(() => captureExperienceCommand({ ...body, effectiveAt: "tomorrow" }, id)).toThrow();
    expect(captureExperienceCommand({ ...body, effectiveAt: null }, id)).toMatchObject({ effectiveAt: null });
  });
  it("separates editing, publishing and auditing permissions", () => {
    expect(permissionsFor(["ai_operator"])).toContain("platform.ai.policy.edit");
    expect(permissionsFor(["ai_operator"])).not.toContain("platform.ai.policy.publish");
    expect(permissionsFor(["auditor"])).toContain("platform.ai.read");
    expect(permissionsFor(["auditor"])).not.toContain("platform.ai.policy.edit");
  });
  // User decision 2026-11-08: one daily allowance shared by creation and display.
  it("reads a policy saved before the shared allowance as one total and rejects the old fields in new writes", () => {
    const { daily: _daily, ...rest } = policy; void _daily;
    const legacy = { ...rest, creation: { daily: 3 }, display: { daily: 6 } };
    expect(normalizeExperiencePolicy(legacy)).toEqual({ ...policy, daily: { total: 9 } });
    expect(validateExperiencePolicy(normalizeExperiencePolicy(legacy))).toEqual([]);
    expect(validateExperiencePolicy(legacy)).not.toHaveLength(0);
    expect(validateExperiencePolicy({ ...policy, creation: { daily: 3 } })).toContainEqual(expect.objectContaining({ field: "policy" }));
    expect(normalizeExperiencePolicy(policy)).toBe(policy);
    expect(validateExperiencePolicy(normalizeExperiencePolicy({ ...rest, creation: { daily: "3" }, display: { daily: 6 } }))).not.toHaveLength(0);
  });
});
