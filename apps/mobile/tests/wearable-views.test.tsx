import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StudioWearableViews } from "../src/features/studio/StudioWearableViews.tsx";

afterEach(cleanup);
it("shows only the requested views and returns the explicit choice", () => {
  const select = vi.fn();
  render(<StudioWearableViews details={["hand", "ear"]} selected="overall" disabled={false} onSelect={select} />);
  expect(screen.getByText("整体")).toBeTruthy(); expect(screen.getByText("手部")).toBeTruthy();
  expect(screen.getByText("耳部")).toBeTruthy(); expect(screen.queryByText("颈部")).toBeNull();
  fireEvent.click(screen.getByText("手部")); expect(select).toHaveBeenCalledWith("hand");
});
it("does not show controls for a single local-wearing view", () => {
  const view = render(<StudioWearableViews details={[]} selected="hand" disabled={false} onSelect={vi.fn()} />);
  expect(view.container.textContent).toBe("");
});
