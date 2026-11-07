// @vitest-environment node
import { describe, expect, it } from "vitest";
import { experienceWindow } from "../../server/storage/postgres/ai-experience-runtime.ts";
import { experienceLimitMessage } from "../../apps/mobile/src/shared/messages/experienceLimits.ts";
import { validateExperiencePolicy, type ExperiencePolicy } from "../../shared/ai-experience-policy.ts";
const policy: ExperiencePolicy = { creation: { daily: 3 }, display: { daily: 6 }, reset: { hour: 0, timezone: "Asia/Shanghai" }, protection: { concurrent: 1, requestsPerMinute: 6, cooldownSeconds: 10 }, purchase: { enabled: false, minimumPaidFen: 10000, creation: 5, display: 10, monthlyOrderCap: 3, expiresDays: 30 } };
describe("experience boundaries and consumer recovery copy", () => {
  it.each([
    ["2026-11-07T15:59:59.999Z", "2026-11-06T16:00:00.000Z", "2026-11-07T16:00:00.000Z"],
    ["2026-11-07T16:00:00.000Z", "2026-11-07T16:00:00.000Z", "2026-11-08T16:00:00.000Z"],
  ])("recovers exactly at Shanghai midnight: %s", (at, starts, ends) => {
    const window=experienceWindow(new Date(at),policy);expect(window.starts.toISOString()).toBe(starts);expect(window.ends.toISOString()).toBe(ends);
  });
  it("supports configurable UTC reset hours",()=>{ const window=experienceWindow(new Date("2026-11-07T05:59:59Z"),{...policy,reset:{hour:6,timezone:"UTC"}});expect(window.ends.toISOString()).toBe("2026-11-07T06:00:00.000Z"); });
  it("does not turn arbitrary backend details or unknown errors into a recovery instruction",()=>{
    expect(experienceLimitMessage({code:"OTHER",details:{retryAt:"2026-11-07T16:00:00Z"}})).toBeNull();
    expect(experienceLimitMessage({code:"AI_EXPERIENCE_LIMIT",details:{retryAt:"not a date"}})).not.toContain("Invalid Date");
    expect(experienceLimitMessage({code:"AI_EXPERIENCE_RATE_LIMIT"})).toContain("操作较频繁");
    expect(experienceLimitMessage({code:"AI_EXPERIENCE_LIMIT",details:{retryAt:"2026-11-07T16:00:00Z"}})).toContain("恢复");
  });
  it("rejects attempts to enable reserved role or level rules",()=>{
    expect(validateExperiencePolicy({...policy,roles:{creator:{daily:100}}})).not.toHaveLength(0);
    expect(validateExperiencePolicy({...policy,levels:[1,2]})).not.toHaveLength(0);
  });
});
