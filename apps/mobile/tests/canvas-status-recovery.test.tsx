import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CanvasGenerationStatus } from "../src/features/agents/CanvasGenerationStatus";
import { designerTask } from "./designer-fixtures";
import { aiCanvasCopy as copy } from "../src/shared/messages/aiCanvas";

vi.mock("../src/shared/ui/OutlineIcon", () => ({ OutlineIcon: () => null }));
afterEach(cleanup);


it("keeps a settled content rejection dismissible without offering an ineffective reload", () => {
  const onReload = vi.fn(), onTaskReload = vi.fn();
  const props = { loading: false, busy: false, uncertain: false, error: copy.imageError,
    primaryError: "出图请求未通过内容检查，请修改描述后重试。", primaryErrorCanReload: false,
    onReload, onTaskReload };
  const view = render(<CanvasGenerationStatus {...props} task={null} />);
  expect(view.queryByRole("button", { name: copy.retryRead })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.dismissError }));
  expect(view.queryByText(props.primaryError)).toBeNull();
  expect(onReload).not.toHaveBeenCalled();
  const task = designerTask("80000000-0000-4000-8000-000000000001");
  view.rerender(<CanvasGenerationStatus {...props} task={{ ...task, state: "failed", reason: "AI_AGENT_UPSTREAM_FAILED", billing: { ...task.billing, state: "reserved" } }} />);
  expect(view.getByText(copy.failureHeld)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: copy.retryRead }));
  expect(onTaskReload).toHaveBeenCalledOnce();
});


it("does not report the previous settled failure while a new designer turn is waiting for its task", () => {
  const task = { ...designerTask("80000000-0000-4000-8000-000000000001"), state: "failed" as const,
    billing: { ...designerTask("80000000-0000-4000-8000-000000000001").billing, state: "released" as const } };
  const props = { loading: false, busy: true, uncertain: false, error: null, onReload: vi.fn(), task };
  const view = render(<CanvasGenerationStatus {...props} awaitingNewTask />);
  expect(view.queryByText(copy.failed)).toBeNull();
  view.rerender(<CanvasGenerationStatus {...props} awaitingNewTask primaryError="本次未受理" />);
  expect(view.getByText("本次未受理")).toBeDefined();
  view.rerender(<CanvasGenerationStatus {...props} awaitingNewTask task={{ ...task, reason: "AI_AGENT_UPSTREAM_FAILED", billing: { ...task.billing, state: "reserved" } }} />);
  expect(view.getByText(copy.failureHeld)).toBeDefined();
  view.rerender(<CanvasGenerationStatus {...props} awaitingNewTask={false} />);
  expect(view.getByText(copy.failed)).toBeDefined();
});

it.each(["reserved", "released", "charged"] as const)("reports unavailable reference without inventing a refund when billing is %s", billingState => {
  const task = designerTask("80000000-0000-4000-8000-000000000001");
  const view = render(<CanvasGenerationStatus loading={false} busy={false} uncertain={false} error={null}
    task={{ ...task, state: "failed", reason: "AI_DESIGNER_REFERENCE_UNAVAILABLE", billing: { ...task.billing, state: billingState } }}
    onReload={vi.fn()} />);
  expect(view.getByText(billingState === "released" ? copy.referenceUnavailableReleased : copy.referenceUnavailable)).toBeDefined();
  if (billingState !== "released") expect(view.queryByText(/本次未扣减额度/u)).toBeNull();
});

it.each(["reserved", "released", "charged"] as const)("reports output review resolution without inventing a refund when billing is %s", billingState => {
  const task = designerTask("80000000-0000-4000-8000-000000000001"), onReload = vi.fn();
  const view = render(<CanvasGenerationStatus loading={false} busy={false} uncertain={false} error={null}
    task={{ ...task, state: "failed", reason: "AI_AGENT_OUTPUT_REVIEW_UNAVAILABLE", billing: { ...task.billing, state: billingState } }}
    onReload={onReload} />);
  expect(view.getByText(billingState === "released" ? copy.outputReviewUnavailableReleased : copy.outputReviewUnavailable)).toBeDefined();
  if (billingState !== "released") expect(view.queryByText(/额度已退回/u)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.retryRead }));
  expect(onReload).toHaveBeenCalledOnce();
});

it.each(["failed", "cancelled", "unavailable"] as const)("prioritizes authoritative %s over a broken image and reloads the task", state => {
  const onReload = vi.fn(), onTaskReload = vi.fn();
  const view = render(<CanvasGenerationStatus loading={false} busy={false} uncertain={false}
    error={copy.imageError} task={{ ...designerTask("80000000-0000-4000-8000-000000000001"), state }}
    onReload={onReload} onTaskReload={onTaskReload} />);
  expect(view.getByText(copy[state])).toBeDefined(); expect(view.queryByText(copy.imageError)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.retryRead }));
  expect(onTaskReload).toHaveBeenCalledOnce(); expect(onReload).not.toHaveBeenCalled();
});

it("retries only the image issue when no task failure overrides it", () => {
  const onReload = vi.fn(), onTaskReload = vi.fn();
  const view = render(<CanvasGenerationStatus loading={false} busy={false} uncertain={false}
    error={copy.imageError} task={null} onReload={onReload} onTaskReload={onTaskReload} />);
  fireEvent.click(view.getByRole("button", { name: copy.retryRead }));
  expect(onReload).toHaveBeenCalledOnce(); expect(onTaskReload).not.toHaveBeenCalled();
});

it("does not hide a new command's explicit rejection behind the previous failed task", () => {
  const onReload = vi.fn(), onTaskReload = vi.fn();
  const view = render(<CanvasGenerationStatus loading={false} busy={false} uncertain={false}
    primaryError="本次出图未受理" error={copy.imageError} task={{ ...designerTask("80000000-0000-4000-8000-000000000001"), state: "failed" }}
    onReload={onReload} onTaskReload={onTaskReload} />);
  expect(view.getByText("本次出图未受理")).toBeDefined(); expect(view.queryByText(copy.failed)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.retryRead }));
  expect(onReload).toHaveBeenCalledOnce(); expect(onTaskReload).not.toHaveBeenCalled();
});


it("does not ask users to change their design for a settled upstream failure or automatically regenerate", () => {
  const task = designerTask("80000000-0000-4000-8000-000000000001"), onReload = vi.fn();
  const view = render(<CanvasGenerationStatus loading={false} busy={false} uncertain={false} error={null}
    task={{ ...task, state: "failed", reason: "AI_AGENT_UPSTREAM_FAILED", billing: { ...task.billing, state: "released" } }} onReload={onReload} />);
  expect(view.getByText(copy.upstreamFailed)).toBeDefined(); expect(view.queryByText(/调整/)).toBeNull(); expect(onReload).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: copy.retryRead })); expect(onReload).toHaveBeenCalledOnce();
});

it.each([
  ["AI_AGENT_CONTENT_REVIEW_REQUIRED", copy.contentReviewFailed],
  ["AI_DISPLAY_CONTENT_REVIEW_REQUIRED", copy.contentReviewFailed],
  ["AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW", copy.partialDisplayFailed],
])("provides an actionable terminal message for %s and only reads when reloading", (reason, message) => {
  const task = designerTask("80000000-0000-4000-8000-000000000001"), onTaskReload = vi.fn(), onReload = vi.fn();
  const view = render(<CanvasGenerationStatus loading={false} busy={false} uncertain={false} error={null}
    task={{ ...task, state: "failed", reason, billing: { ...task.billing, state: "reserved" } }}
    onReload={onReload} onTaskReload={onTaskReload} />);
  expect(view.getByText(message)).toBeDefined();
  expect(view.queryByText(/额度已退回|本次未扣减额度/u)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.retryRead }));
  expect(onTaskReload).toHaveBeenCalledOnce(); expect(onReload).not.toHaveBeenCalled();
});

it("never displays arbitrary provider diagnostics as task guidance", () => {
  const task = designerTask("80000000-0000-4000-8000-000000000001");
  const view = render(<CanvasGenerationStatus loading={false} busy={false} uncertain={false} error={null}
    task={{ ...task, state: "failed", reason: "provider-secret-or-free-text-diagnostic" }} onReload={vi.fn()} />);
  expect(view.getByText(copy.failed)).toBeDefined();
  expect(view.queryByText("provider-secret-or-free-text-diagnostic")).toBeNull();
});
