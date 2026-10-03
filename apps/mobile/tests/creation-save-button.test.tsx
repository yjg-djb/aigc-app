import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Animated } from "react-native";
import { CreationSaveButton } from "../src/features/create/CreationSaveButton";
const preference = vi.hoisted(() => ({ reduced: false }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => preference.reduced }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); preference.reduced = false; });
it("does not announce success while saving and completes one native circle only after server-confirmed state", () => {
  const complete = vi.fn(), stop = vi.fn();
  let finish: ((result: { finished: boolean }) => void) | undefined;
  vi.spyOn(Animated, "loop").mockReturnValue({ start: vi.fn(), stop, reset: vi.fn() });
  const timing = vi.spyOn(Animated, "timing").mockReturnValue({ start: callback => { finish = callback; }, stop, reset: vi.fn() });
  const props = { onPress: vi.fn(), onAnimationComplete: complete };
  const view = render(<CreationSaveButton {...props} state="saving" />);
  expect(view.queryByTestId("creation-saved-ring")).toBeNull(); expect(complete).not.toHaveBeenCalled();
  view.rerender(<CreationSaveButton {...props} state="saved" />);
  expect(view.getByTestId("creation-saved-ring")).toBeDefined();
  expect(complete).not.toHaveBeenCalled(); expect(timing.mock.calls.at(-1)?.[1]).toMatchObject({ toValue: 1, useNativeDriver: true, isInteraction: false });
  finish?.({ finished: false }); expect(complete).not.toHaveBeenCalled();
  finish?.({ finished: true }); expect(complete).toHaveBeenCalledOnce();
});
it("shows a static confirmed state without animation when reduced motion is enabled", () => {
  preference.reduced = true;
  const complete = vi.fn(), timing = vi.spyOn(Animated, "timing");
  const view = render(<CreationSaveButton state="saving" onPress={() => {}} onAnimationComplete={complete} />);
  expect(complete).not.toHaveBeenCalled();
  view.rerender(<CreationSaveButton state="saved" onPress={() => {}} onAnimationComplete={complete} />);
  expect(complete).toHaveBeenCalledOnce(); expect(timing).not.toHaveBeenCalled();
});
