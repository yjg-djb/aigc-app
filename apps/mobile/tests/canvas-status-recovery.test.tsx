import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CanvasGenerationStatus } from "../src/features/agents/CanvasGenerationStatus";
import { designerTask } from "./designer-fixtures";
import { aiCanvasCopy as copy } from "../src/shared/messages/aiCanvas";

vi.mock("../src/shared/ui/OutlineIcon", () => ({ OutlineIcon: () => null }));
afterEach(cleanup);

it.each(["reserved", "released", "charged"] as const)("reports unavailable reference without inventing a refund when billing is %s", billingState => {
  const task = designerTask("80000000-0000-4000-8000-000000000001");
  const view = render(<CanvasGenerationStatus loading={false} busy={false} uncertain={false} error={null}
    task={{ ...task, state: "failed", reason: "AI_DESIGNER_REFERENCE_UNAVAILABLE", billing: { ...task.billing, state: billingState } }}
    onReload={vi.fn()} />);
  expect(view.getByText(billingState === "released" ? copy.referenceUnavailableReleased : copy.referenceUnavailable)).toBeDefined();
  if (billingState !== "released") expect(view.queryByText(/本次未扣积分/u)).toBeNull();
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
