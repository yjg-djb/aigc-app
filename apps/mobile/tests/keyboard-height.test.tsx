import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { emitKeyboard, Platform } from "./native-test-boundary.tsx";
import { useKeyboardLift } from "../src/shared/layout/useKeyboardHeight.ts";

type Lift = { lift: { current: number }; inset: number; onRootLayout: (event: { nativeEvent: { layout: { height: number } } }) => void };
const lift = (hook: { result: { current: unknown } }) => hook.result.current as unknown as Lift;
const layout = (height: number) => ({ nativeEvent: { layout: { height } } });
afterEach(() => { Platform.OS = "ios"; });

it("iOS: the composer rises from the keyboard event itself, by the keyboard height less the sheet's own padding (iOS 31, 2026-11-09)", () => {
  const hook = renderHook(() => useKeyboardLift(16));
  expect(lift(hook).lift.current).toBe(0);
  act(() => emitKeyboard(true, 336));
  expect(lift(hook).lift.current).toBe(-320);  // A native-driven translate: no layout pass trails the keyboard.
  expect(lift(hook).inset).toBe(320);          // The list content gains the same padding.
  act(() => emitKeyboard(false));
  expect(lift(hook).lift.current).toBe(0);
  expect(lift(hook).inset).toBe(0);
  hook.unmount();
  act(() => emitKeyboard(true, 336));  // No listener survives the unmount.
});

it("Android: without a window resize the composer rises by the keyboard; with one it does not rise twice (build 23)", () => {
  Platform.OS = "android";
  const hook = renderHook(() => useKeyboardLift(16));
  act(() => lift(hook).onRootLayout(layout(800)));
  act(() => emitKeyboard(true, 300));
  expect(lift(hook).lift.current).toBe(-284);  // Edge-to-edge window: nothing was given back, so the composer rises.
  act(() => lift(hook).onRootLayout(layout(500)));
  expect(lift(hook).lift.current).toBe(0);      // The window shrank by the keyboard: the layout already avoids it.
  expect(lift(hook).inset).toBe(0);
  act(() => emitKeyboard(false));
  act(() => lift(hook).onRootLayout(layout(800)));
  expect(lift(hook).lift.current).toBe(0);
  act(() => emitKeyboard(true, 300));
  act(() => lift(hook).onRootLayout(layout(700)));
  expect(lift(hook).lift.current).toBe(-184);  // A partial resize: only the still-covered part is lifted.
  hook.unmount();
});
