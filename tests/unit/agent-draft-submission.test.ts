import { describe, expect, it, vi } from "vitest";
import { isDefiniteDraftRejection, submitRecoverableDraft } from "../../server/orchestration/agent-draft-submission.ts";

describe("rejected display draft recovery", () => {
  it.each([
    ["AI_TRY_ON_SOURCE_UNAVAILABLE", 404], ["AI_TRY_ON_SOURCE_CHANGED", 409],
    ["AI_TRY_ON_SOURCE_CHECK_TIMEOUT", 503], ["AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE", 503],
    ["AI_WEARABLE_ANCHOR_CHANGED", 409], ["AI_DISPLAY_DESIGN_UNAVAILABLE", 404],
  ])("retires the confirmed rejection %s/%s before returning it", async (code, statusCode) => {
    const error = Object.assign(Error("rejected before admission"), { code, statusCode });
    const drafts = { retireUnadmitted: vi.fn(async () => "retired" as const) };
    await expect(submitRecoverableDraft(drafts, "owner", "task", async () => { throw error; }, vi.fn())).rejects.toBe(error);
    expect(drafts.retireUnadmitted).toHaveBeenCalledExactlyOnceWith("owner", "task");
  });
  it.each([
    Error("connection lost"),
    { code: "AI_DISPLAY_SUBMISSION_OUTCOME_UNKNOWN", statusCode: 503 },
    { code: "OTHER_UNAVAILABLE", statusCode: 503 },
    { code: "AI_TRY_ON_SOURCE_UNAVAILABLE", statusCode: 500 },
    { code: "AI_TRY_ON_SOURCE_CHECK_TIMEOUT" },
  ])("preserves an unconfirmed or unrecognized failure %#", async error => {
    const drafts = { retireUnadmitted: vi.fn(async () => "retired" as const) };
    expect(isDefiniteDraftRejection(error)).toBe(false);
    await expect(submitRecoverableDraft(drafts, "owner", "task", async () => { throw error; }, vi.fn())).rejects.toBe(error);
    expect(drafts.retireUnadmitted).not.toHaveBeenCalled();
  });
  it("replays the accepted task when a concurrent admission wins the retirement lock", async () => {
    const drafts = { retireUnadmitted: vi.fn(async () => "admitted" as const) };
    const accepted = { item: { id: "task" }, replayed: true };
    const submit = vi.fn().mockRejectedValueOnce({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE", statusCode: 404 }).mockResolvedValueOnce(accepted);
    expect(await submitRecoverableDraft(drafts, "owner", "task", submit, submit)).toBe(accepted);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(drafts.retireUnadmitted).toHaveBeenCalledTimes(1);
  });
  it("replays an accepted task independently of a newer policy rejection", async () => {
    const drafts = { retireUnadmitted: vi.fn(async () => "admitted" as const) };
    const attempt = vi.fn(async () => { throw { code: "AI_AGENT_APP_PRICE_CHANGED", statusCode: 409 }; });
    const replay = vi.fn(async () => ({ replayed: true, priceVersion: "original-v1" }));
    expect(await submitRecoverableDraft(drafts, "owner", "task", attempt, replay)).toEqual({ replayed: true, priceVersion: "original-v1" });
    expect(attempt).toHaveBeenCalledTimes(1); expect(replay).toHaveBeenCalledTimes(1);
  });
  it("does not retire a successful admission", async () => {
    const drafts = { retireUnadmitted: vi.fn() };
    expect(await submitRecoverableDraft(drafts, "owner", "task", async () => "accepted", vi.fn())).toBe("accepted");
    expect(drafts.retireUnadmitted).not.toHaveBeenCalled();
  });
});
