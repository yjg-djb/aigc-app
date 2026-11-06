import { describe, expect, it, vi } from "vitest";
import { captureVehicleProductIntent } from "../../server/context/vehicle-product-display.ts";
import type { DisplaySubmission, DisplaySubmissionRepository } from "../../server/context/display-agent-submission.ts";
import { createVehicleProductSubmissionService } from "../../server/orchestration/vehicle-product-submission-service.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function setup() {
  const userId = id(1), generationId = id(2), projectId = id(3), scope = "a".repeat(64), token = id(4), taskId = id(5);
  const fence = { userId, generationId, workerId: "worker", attemptCount: 1 };
  const intent = captureVehicleProductIntent({ mode: "vehicle_product_v1", projectId, item: { source: "cart", id: id(6) },
    vehicle: { id: id(7), sha256: "b".repeat(64), revision: "v1" }, scene: "自然光" });
  const body = JSON.stringify({ user_id: userId, project_id: projectId,
    vehicle_catalog_film: { contract_version: "vehicle_catalog_film_v1", item_id: id(8), content_sha256: "c".repeat(64), image: { url: "https://assets.example/film", mime_type: "image/png" } },
    vehicle_transfer: { contract_version: "vehicle_transfer_v1", content_sha256: intent.vehicle.sha256, asset: { url: "https://assets.example/vehicle", mime_type: "image/png" } },
    options: { auto_select_outputs: false, generate_model_display: false, generate_scene: true, generate_poster: false, scene_description: intent.scene } });
  const expiresAt = new Date(Date.now() + 600000).toISOString(); let row: DisplaySubmission | null = null;
  const repository: DisplaySubmissionRepository = {
    async find() { return row; },
    async prepare(_fence, command) { row = { ...command, userId, generationId, projectId, state: "prepared", dispatchToken: null, taskId: null }; return row; },
    async claim() { if (!row) throw Error("missing"); if (row.state !== "prepared") return { submission: row, dispatchToken: null };
      row = { ...row, state: "dispatching", dispatchToken: token }; return { submission: row, dispatchToken: token }; },
    async bind(_user, _id, dispatchToken, upstream) { if (!row || row.dispatchToken !== dispatchToken) throw Error("missing");
      row = { ...row, state: "bound", taskId: upstream }; return row; },
    async markUnknown() { if (!row) throw Error("missing"); row = { ...row, state: "outcome_unknown" }; return row; },
  };
  const preparation = { prepare: vi.fn(async () => ({ body, designReferenceExpiresAt: expiresAt })), assertVehicleAccess: vi.fn(async () => {}) };
  const task = { taskId, taskVersion: 1, status: "queued" as const };
  const agent = { submissionScope: scope, preflightSubmission: vi.fn(async () => {}), preflightVehicleProduct: vi.fn(async () => {}),
    createTask: vi.fn(async () => task), findSubmission: vi.fn(async () => task) };
  return { fence, intent, repository, preparation, agent, service: createVehicleProductSubmissionService(repository, preparation, agent) };
}
describe("vehicle product dispatch", () => {
  it("checks capability and vehicle then dispatches only once", async () => {
    const x = setup(); expect((await x.service.submit(x.fence, x.intent)).dispatched).toBe(true);
    expect((await x.service.submit(x.fence, x.intent)).dispatched).toBe(false);
    expect(x.agent.createTask).toHaveBeenCalledOnce(); expect(x.preparation.assertVehicleAccess).toHaveBeenCalledOnce();
  });
  it("does not journal or invoke a provider if capability is absent", async () => {
    const x = setup(); x.agent.preflightVehicleProduct.mockRejectedValueOnce(Error("unavailable"));
    await expect(x.service.submit(x.fence, x.intent)).rejects.toThrow("unavailable");
    expect(await x.repository.find(x.fence.userId, x.fence.generationId)).toBeNull(); expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("reconciles an uncertain response without another invocation", async () => {
    const x = setup(); x.agent.createTask.mockRejectedValueOnce(Error("network"));
    await expect(x.service.submit(x.fence, x.intent)).rejects.toMatchObject({ code: "AI_DISPLAY_SUBMISSION_OUTCOME_UNKNOWN" });
    expect((await x.service.submit(x.fence, x.intent)).dispatched).toBe(false);
    expect((await x.service.reconcile(x.fence.userId, x.fence.generationId)).submission.state).toBe("bound");
    expect(x.agent.createTask).toHaveBeenCalledOnce();
  });
});
