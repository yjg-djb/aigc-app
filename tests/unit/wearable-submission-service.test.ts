import { describe, expect, it, vi } from "vitest";
import { captureWearableIntent } from "../../server/context/wearable-display.ts";
import type { DisplaySubmission, DisplaySubmissionRepository } from "../../server/context/display-agent-submission.ts";
import { createWearableSubmissionService } from "../../server/orchestration/wearable-submission-service.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function setup() {
  const userId = id(1), generationId = id(2), projectId = id(3), scope = "a".repeat(64), token = id(4), taskId = id(5);
  const fence = { userId, generationId, workerId: "worker", attemptCount: 1 };
  const intent = captureWearableIntent({ mode: "wearable_v1", projectId, modelId: id(6),
    items: [{ source: "favorite", id: id(7), slot: "hand" }], scene: "自然光", view: "hand", overallGenerationId: null });
  const image = { url: "https://assets.example/photo", mime_type: "image/png", content_sha256: "b".repeat(64) };
  const body = JSON.stringify({ user_id: userId, project_id: projectId, wearable: { contract_version: "wearable_display_v1",
    person: image, items: [{ item_id: id(8), slot: "hand", image }], scene: intent.scene, view: "hand" } });
  const expiresAt = new Date(Date.now() + 600000).toISOString();
  let row: DisplaySubmission | null = null;
  const repository: DisplaySubmissionRepository = {
    async find() { return row; },
    async prepare(_fence, command) { row = { ...command, userId, generationId, projectId, state: "prepared", dispatchToken: null, taskId: null }; return row; },
    async claim() { if (!row) throw Error("missing"); if (row.state !== "prepared") return { submission: row, dispatchToken: null };
      row = { ...row, state: "dispatching", dispatchToken: token }; return { submission: row, dispatchToken: token }; },
    async bind(_user, _id, dispatchToken, upstream) { if (!row || row.dispatchToken !== dispatchToken) throw Error("missing");
      row = { ...row, state: "bound", taskId: upstream }; return row; },
    async markUnknown() { if (!row) throw Error("missing"); row = { ...row, state: "outcome_unknown" }; return row; },
  };
  const preparation = { prepare: vi.fn(async () => ({ body, designReferenceExpiresAt: expiresAt, sourceSnapshotSha256: "c".repeat(64) })),
    assertModelAccess: vi.fn(async () => {}) };
  const task = { taskId, taskVersion: 1, status: "queued" as const };
  const agent = { submissionScope: scope, preflightSubmission: vi.fn(async () => {}), preflightWearableDisplay: vi.fn(async () => {}),
    createTask: vi.fn(async () => task), findSubmission: vi.fn(async () => task) };
  return { fence, intent, repository, preparation, agent, service: createWearableSubmissionService(repository, preparation, agent) };
}

describe("wearable submission orchestration", () => {
  it("preflights, dispatches once and reuses the durable task", async () => {
    const x = setup();
    expect((await x.service.submit(x.fence, x.intent)).dispatched).toBe(true);
    expect((await x.service.submit(x.fence, x.intent)).dispatched).toBe(false);
    expect(x.agent.createTask).toHaveBeenCalledTimes(1);
    expect(x.preparation.prepare).toHaveBeenCalledTimes(1);
    expect(x.preparation.assertModelAccess).toHaveBeenCalledTimes(1);
  });
  it("does not dispatch or create a journal if wearable capability is unavailable", async () => {
    const x = setup(); x.agent.preflightWearableDisplay.mockRejectedValueOnce(Error("unavailable"));
    await expect(x.service.submit(x.fence, x.intent)).rejects.toThrow("unavailable");
    expect(await x.repository.find(x.fence.userId, x.fence.generationId)).toBeNull();
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("records uncertain outcomes and reconciles without submitting again", async () => {
    const x = setup(); x.agent.createTask.mockRejectedValueOnce(Error("network"));
    await expect(x.service.submit(x.fence, x.intent)).rejects.toMatchObject({ code: "AI_DISPLAY_SUBMISSION_OUTCOME_UNKNOWN" });
    expect((await x.service.submit(x.fence, x.intent)).dispatched).toBe(false);
    expect((await x.service.reconcile(x.fence.userId, x.fence.generationId)).submission.state).toBe("bound");
    expect(x.agent.createTask).toHaveBeenCalledTimes(1);
  });
});
