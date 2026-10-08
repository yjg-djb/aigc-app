import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Animated } from "react-native";
import { CreationSaveButton } from "../src/features/create/CreationSaveButton";
const preference = vi.hoisted(() => ({ reduced: false }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => preference.reduced }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); preference.reduced = false; });
it("keeps a static check and only completes on the authoritative saved state", () => {
  vi.useFakeTimers();
  const complete = vi.fn(), loop = vi.spyOn(Animated, "loop");
  const props = { onPress: vi.fn(), onAnimationComplete: complete };
  const view = render(<CreationSaveButton {...props} state="saving" />);
  act(() => vi.advanceTimersByTime(5000));
  expect(complete).not.toHaveBeenCalled();
  view.rerender(<CreationSaveButton {...props} state="saved" />);
  expect(view.queryByTestId("creation-saved-ring")).toBeNull();
  expect(complete).toHaveBeenCalledOnce();
  expect(loop).not.toHaveBeenCalled();
  view.rerender(<CreationSaveButton {...props} state="saved" />);
  expect(complete).toHaveBeenCalledOnce();
});
it("shows a static confirmed state without animation when reduced motion is enabled", () => {
  preference.reduced = true;
  const complete = vi.fn(), timing = vi.spyOn(Animated, "timing");
  const view = render(<CreationSaveButton state="saving" onPress={() => {}} onAnimationComplete={complete} />);
  expect(complete).not.toHaveBeenCalled();
  view.rerender(<CreationSaveButton state="saved" onPress={() => {}} onAnimationComplete={complete} />);
  expect(complete).toHaveBeenCalledOnce(); expect(timing).not.toHaveBeenCalled();
});
