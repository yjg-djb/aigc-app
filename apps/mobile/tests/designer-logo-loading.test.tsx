import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Animated } from "react-native";

const preferences = vi.hoisted(() => { vi.stubGlobal("require", () => 1); return { reduced: false }; });
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => preferences.reduced }));
import { DesignerLogoLoading } from "../src/features/create/DesignerLogoLoading";
afterEach(() => { cleanup(); vi.restoreAllMocks(); preferences.reduced = false; });

it("runs a non-blocking native animation and stops it on unmount", () => {
  const start = vi.fn(), stop = vi.fn();
  const timing = vi.spyOn(Animated, "timing");
  vi.spyOn(Animated, "loop").mockReturnValue({ start, stop, reset: vi.fn() });
  const view = render(<DesignerLogoLoading label="正在生成" />);
  expect(start).toHaveBeenCalledOnce();
  expect(timing.mock.calls[0]?.[1]).toMatchObject({ useNativeDriver: true, isInteraction: false });
  view.unmount(); expect(stop).toHaveBeenCalledOnce();
});

it("does not animate with reduced motion and stops when that preference changes", () => {
  preferences.reduced = true;
  const stop = vi.fn(), loop = vi.spyOn(Animated, "loop").mockReturnValue({ start: vi.fn(), stop, reset: vi.fn() });
  const view = render(<DesignerLogoLoading label="正在生成" />);
  expect(loop).not.toHaveBeenCalled();
  preferences.reduced = false; view.rerender(<DesignerLogoLoading label="正在生成" />);
  expect(loop).toHaveBeenCalledOnce();
  preferences.reduced = true; view.rerender(<DesignerLogoLoading label="正在生成" />);
  expect(stop).toHaveBeenCalledOnce();
});
