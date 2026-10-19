import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { creationProgressLabel, taskProgressLabel } from "../src/features/agents/generationProgress";
import { CanvasGenerationStatus } from "../src/features/agents/CanvasGenerationStatus";
import type { DesignerSnapshot } from "../src/features/create/designerSessionController";
import type { AgentTask } from "../src/shared/ai/agentClient/types";
import { aiCanvasCopy as copy } from "../src/shared/messages/aiCanvas";
import { designerSession, designerTask, designerUuid } from "./designer-fixtures";

const task = designerTask(designerUuid(1));
const snapshot = (overrides: Partial<DesignerSnapshot> = {}): DesignerSnapshot => ({
  session: designerSession(), loading: false, busy: false, uncertain: false, error: null,
  generationTaskId: task.id, outgoingMessage: null, draft: "", attributes: {}, ...overrides,
});
afterEach(cleanup);

it.each([
  ["queued", copy.queued], ["processing", copy.processing], ["delivering", copy.delivering],
  ["needs_review", copy.needs_review],
] as const)("uses the server %s state without a simulated progress clock", (state, label) => {
  expect(taskProgressLabel({ ...task, state })).toBe(label);
  expect(creationProgressLabel(snapshot(), { ...task, state }, null)).toBe(label);
});

it.each(["failed", "cancelled", "unavailable", "completed"] as const)("does not turn %s into active generation", state => {
  expect(taskProgressLabel({ ...task, state })).toBeNull();
});

it("does not describe a held upstream failure as generation or pending review", () => {
  expect(taskProgressLabel({ ...task, state: "needs_review", reason: "AI_AGENT_UPSTREAM_FAILED" })).toBeNull();
});

it("uses the current designer turn instead of the previous visible image task", () => {
  const previous = { ...task, state: "processing" as const };
  expect(creationProgressLabel(snapshot({ outgoingMessage: { id: "new", content: "gray", delivery: "sending" } }), previous, null)).toBe(copy.submittingDesign);
  expect(creationProgressLabel(snapshot({ session: designerSession({ status: "queued" }) }), previous, null)).toBe(copy.designerQueued);
  expect(creationProgressLabel(snapshot({ session: designerSession({ status: "running" }) }), previous, null)).toBe(copy.organizingDesign);
  expect(creationProgressLabel(snapshot({ session: designerSession({ generationIntent: { id: "intent", state: "pending", failureCode: null, taskId: null } }) }), previous, null)).toBe(copy.admittingGeneration);
  expect(creationProgressLabel(snapshot({ generationTaskId: designerUuid(2) }), previous, null)).toBe(copy.refreshingStatus);
});

it("keeps lost receipts and failed observation distinct from processing", () => {
  expect(creationProgressLabel(snapshot({ uncertain: true, busy: true }), task, null)).toBe(copy.confirmingSubmission);
  expect(creationProgressLabel(snapshot({ session: designerSession({ status: "outcome_unknown" }) }), task, null)).toBe(copy.confirmingSubmission);
  expect(creationProgressLabel(snapshot(), task, "offline")).toBe(copy.progressPaused);
});

function status(taskValue: AgentTask, extra = {}) {
  return <CanvasGenerationStatus task={taskValue} loading={false} busy={false} error={null} uncertain={false} onReload={vi.fn()} showProgress {...extra} />;
}

it("does not show an old task's progress while awaiting its replacement", () => {
  const view = render(status(task, { awaitingNewTask: true }));
  expect(view.queryByText(copy.queued)).toBeNull();
});

it("shows receipt reconciliation during a read instead of claiming generation is active", () => {
  const view = render(status(task, { uncertain: true, busy: true }));
  expect(view.getByText(copy.confirmingSubmission)).toBeDefined();
  expect(view.queryByText(copy.queued)).toBeNull();
});

it("separates collapsing status from dismissing errors and restores changed stages", () => {
  const view = render(status(task));
  fireEvent.click(view.getByRole("button", { name: copy.dismissStatus }));
  expect(view.queryByText(copy.queued)).toBeNull();
  view.rerender(status({ ...task, state: "delivering" }));
  expect(view.getByText(copy.delivering)).toBeDefined();
  expect(view.queryByRole("button", { name: copy.dismissError })).toBeNull();
});

const stage = (capability: "image" | "vision", assetIndex: number, state: "open" | "completed", generationVariant: "initial" | "refine-1" = "initial") =>
  ({ capability, assetKind: "design" as const, generationVariant, assetIndex, state });
const running = (stages: ReturnType<typeof stage>[], elapsedMs = 41_600, runtimeState: "running" | "completed" = "running") =>
  ({ id: task.id, runtimeState, elapsedMs, stages });

it.each([
  [[], copy.stageArtwork],
  [[stage("image", 0, "open")], copy.stageArtwork],
  [[stage("image", 0, "completed")], copy.stagePlace],
  [[stage("image", 0, "completed"), stage("vision", 0, "open")], copy.stageCheck],
  [[stage("image", 0, "completed"), stage("vision", 0, "completed"), stage("image", 0, "open", "refine-1")], copy.stageRedraw],
  [[stage("image", 0, "completed"), stage("vision", 0, "completed"), stage("image", 1, "open")], copy.stageRender],
  [[stage("image", 0, "completed"), stage("vision", 0, "completed"), stage("image", 1, "completed"), stage("vision", 1, "open")], copy.stageCheck],
  [[stage("image", 0, "completed"), stage("vision", 0, "completed"), stage("image", 1, "completed"), stage("vision", 1, "completed")], copy.stageFinishing],
] as const)("names the model step a running design is on (%#)", (stages, label) => {
  const processing = { ...task, state: "processing" as const };
  expect(taskProgressLabel(processing, running([...stages]))).toBe(`${label} · ${copy.elapsed(42)}`);
  expect(creationProgressLabel(snapshot(), processing, null, running([...stages]))).toBe(`${label} · ${copy.elapsed(42)}`);
});

it("keeps the generic text without a step view, or with another task's", () => {
  const processing = { ...task, state: "processing" as const };
  expect(taskProgressLabel(processing, null)).toBe(copy.processing);
  expect(taskProgressLabel(processing, { ...running([]), id: designerUuid(9) })).toBe(copy.processing);
  expect(taskProgressLabel(processing, { id: task.id, runtimeState: null, elapsedMs: null, stages: [] })).toBe(copy.processing);
  expect(taskProgressLabel(processing, running([], 5_000, "completed"))).toBe(`${copy.stageFinishing} · ${copy.elapsed(5)}`);
});
