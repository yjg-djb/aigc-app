import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import type { PanResponderCallbacks, PressableProps } from "react-native";
import { DisplayProductRow } from "../src/features/studio/DisplayProductRow";
import { studioProductCopy as copy } from "../src/shared/messages/studioProducts";

const native = vi.hoisted(() => ({ pan: null as PanResponderCallbacks | null }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("react-native", async original => ({ ...await original<Record<string, unknown>>(),
  PanResponder: { create: (callbacks: PanResponderCallbacks) => { native.pan = callbacks; return { panHandlers: {} }; } },
  Pressable: ({ children, onPress, accessibilityLabel, disabled }: PressableProps) => <button aria-label={accessibilityLabel} disabled={disabled ?? false} onClick={() => onPress?.({} as Parameters<NonNullable<PressableProps["onPress"]>>[0])}>{typeof children === "function" ? children({ pressed: false }) : children}</button>,
}));
afterEach(cleanup);
const event = {} as Parameters<NonNullable<PanResponderCallbacks["onPanResponderRelease"]>>[0];
function gesture(dx: number, dy: number) { return { dx, dy, stateID: 1, moveX: dx, moveY: dy, x0: 0, y0: 0, vx: 0, vy: 0, numberActiveTouches: 1 }; }
it("lets vertical scrolling pass, reveals on left swipe, and removes only on the explicit button", () => {
  const remove = vi.fn(), open = vi.fn();
  function Row() { const [revealed, reveal] = useState(false); return <DisplayProductRow product={{ id: "one", title: "商品", price: "" }} open={revealed} disabled={false} onReveal={reveal} onOpen={open} onRemove={remove} />; }
  const view = render(<Row />);
  expect(native.pan!.onMoveShouldSetPanResponder!(event, gesture(8, 40))).toBe(false);
  expect(native.pan!.onMoveShouldSetPanResponder!(event, gesture(-45, 4))).toBe(true);
  act(() => native.pan!.onPanResponderRelease!(event, gesture(-45, 4)));
  expect(remove).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: copy.view("商品") }));
  expect(open).not.toHaveBeenCalled(); expect(view.queryByRole("button", { name: copy.removeItem("商品") })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.view("商品") })); expect(open).toHaveBeenCalledOnce();
  act(() => native.pan!.onPanResponderRelease!(event, gesture(-45, 4)));
  fireEvent.click(view.getByRole("button", { name: copy.removeItem("商品") })); expect(remove).toHaveBeenCalledOnce();
});
it("does not offer a swipe or removal during generation", () => {
  const view = render(<DisplayProductRow product={{ id: "one", title: "商品", price: "" }} open disabled onReveal={vi.fn()} onOpen={vi.fn()} onRemove={vi.fn()} />);
  expect(native.pan!.onMoveShouldSetPanResponder!(event, gesture(-45, 4))).toBe(false);
  expect(view.queryByRole("button", { name: copy.removeItem("商品") })).toBeNull();
});
