import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Animated } from "react-native";
import { nativeEvents } from "./native-test-boundary";
const preference = vi.hoisted(() => ({ reduced: false }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => preference.reduced }));
import { CanvasProgress } from "../src/shared/ui/CanvasProgress";
import { ThinkingText } from "../src/features/create/ThinkingText";
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); preference.reduced = false; });
it("stops the canvas sweep in background and on completion, without allowing animation to report success", () => {
  const start=vi.fn(),stop=vi.fn();
  vi.spyOn(Animated,"loop").mockReturnValue({start,stop,reset:vi.fn()});
  const view=render(<CanvasProgress active label="正在生成"/>);
  expect(start).toHaveBeenCalledOnce(); expect(view.getByText("正在生成").textContent).not.toMatch(/%|成功|完成/);
  act(()=>{ for(const listener of nativeEvents.activity) listener("background"); });
  expect(stop).toHaveBeenCalledOnce(); expect(view.queryByText("正在生成")).toBeNull();
  act(()=>{ for(const listener of nativeEvents.activity) listener("active"); });
  expect(start).toHaveBeenCalledTimes(2);
  view.rerender(<CanvasProgress active={false} label="正在生成"/>);
  expect(stop).toHaveBeenCalledTimes(2); expect(view.queryByText("正在生成")).toBeNull();
});
it("keeps feedback static with reduced motion and preserves a reachable cancel action", () => {
  preference.reduced=true;const loop=vi.spyOn(Animated,"loop"),cancel=vi.fn();
  const view=render(<CanvasProgress active label="正在生成" cancel={{label:"取消等待",disabled:false,onPress:cancel}}/>);
  act(()=>view.getByRole("button",{name:"取消等待"}).click());
  expect(cancel).toHaveBeenCalledOnce();expect(loop).not.toHaveBeenCalled();
});
it("animates only the thinking dots and releases its timer on background and unmount", () => {
  vi.useFakeTimers();
  const view=render(<ThinkingText/>);expect(vi.getTimerCount()).toBe(1);
  expect(view.getByTestId("creation-thinking").textContent).toBe("正在思考......");
  act(()=>vi.advanceTimersByTime(480*3));
  expect(view.getByTestId("creation-thinking").textContent).toBe("正在思考......");
  act(()=>{ for(const listener of nativeEvents.activity) listener("background"); });
  expect(vi.getTimerCount()).toBe(0);
  act(()=>{ for(const listener of nativeEvents.activity) listener("active"); });
  expect(vi.getTimerCount()).toBe(1);view.unmount();expect(vi.getTimerCount()).toBe(0);
});

it("shows cost only for a new request, expires after three seconds, and does not replay on foreground", async () => {
  vi.useFakeTimers();
  const { useGenerationCostNotice } = await import("../src/features/studio/useGenerationCostNotice");
  const view = renderHook(() => useGenerationCostNotice());
  expect(view.result.current.label).toBeUndefined();
  act(() => view.result.current.show(2)); expect(view.result.current.label).toBe("本次使用 2 创作额度");
  act(() => vi.advanceTimersByTime(3000)); expect(view.result.current.label).toBeUndefined();
  act(() => view.result.current.show(1));
  act(() => { for (const listener of nativeEvents.activity) listener("background"); });
  act(() => { for (const listener of nativeEvents.activity) listener("active"); });
  expect(view.result.current.label).toBeUndefined();
  view.unmount(); expect(vi.getTimerCount()).toBe(0);
});
