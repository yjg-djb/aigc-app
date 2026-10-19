import { expect, it } from "vitest";
import { decodeProgress } from "../src/shared/ai/agentClient/progress";

const id = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
// The server's AgentAppProgressView (server/context/agent-app-progress.ts) for a running composition.
const view = (progress: unknown) => ({
  version: 1, id, agent: "creative", projectId: "7f9619ff-8b86-4011-b42d-00c04fc964ff",
  admittedAt: "2026-10-19T14:00:00.000Z", observedAt: "2026-10-19T14:00:45.000Z",
  task: { state: "processing", reason: null, submissionState: "bound", updatedAt: "2026-10-19T14:00:01.000Z" },
  billingState: "reserved", delivery: { state: "pending", authorizedAssetCount: 0 },
  runtime: { availability: progress ? "available" : "not_bound", code: null, progress },
});
const runtime = {
  taskId: "8f9619ff-8b86-4011-b42d-00c04fc964ff", taskVersion: 2, state: "running",
  observedAt: "2026-10-19T14:00:45.000Z", createdAt: "2026-10-19T14:00:01.000Z", finishedAt: null, elapsedMs: 44_000, lastSequence: 6,
  modelStages: [
    { id: "9f9619ff-8b86-4011-b42d-00c04fc964ff", state: "completed", capability: "image", assetKind: "design", generationVariant: "initial",
      assetIndex: 0, durationMs: 38_000, startedAt: "2026-10-19T14:00:02.000Z", finishedAt: "2026-10-19T14:00:40.000Z" },
    { id: "af9619ff-8b86-4011-b42d-00c04fc964ff", state: "open", capability: "vision", assetKind: "design", generationVariant: "initial",
      assetIndex: 0, durationMs: null, startedAt: "2026-10-19T14:00:41.000Z", finishedAt: null },
  ],
};

it("reads the running task's model steps from the server's progress view", () => {
  expect(decodeProgress(view(runtime), id)).toEqual({ id, runtimeState: "running", elapsedMs: 44_000, stages: [
    { capability: "image", assetKind: "design", generationVariant: "initial", assetIndex: 0, state: "completed" },
    { capability: "vision", assetKind: "design", generationVariant: "initial", assetIndex: 0, state: "open" },
  ] });
  expect(decodeProgress(view(null), id)).toEqual({ id, runtimeState: null, elapsedMs: null, stages: [] });
});

it("refuses another task's view and unexpected fields", () => {
  expect(() => decodeProgress(view(runtime), "bf9619ff-8b86-4011-b42d-00c04fc964ff")).toThrow();
  expect(() => decodeProgress({ ...view(runtime), extra: true }, id)).toThrow();
  expect(() => decodeProgress(view({ ...runtime, modelStages: [{ ...runtime.modelStages[0], prompt: "x" }] }), id)).toThrow();
});
