import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Dimensions, emitKeyboard, Platform } from "./native-test-boundary.tsx";
import { useAndroidKeyboardGap, useKeyboardLift } from "../src/shared/layout/useKeyboardHeight.ts";

type Measured = { current: unknown };
type Lift = { lift: { current: number }; inset: number; rootRef: Measured; onRootLayout: (event: { nativeEvent: { layout: { height: number } } }) => void };
const lift = (hook: { result: { current: unknown } }) => hook.result.current as unknown as Lift;
const layout = (height: number) => ({ nativeEvent: { layout: { height } } });
/** A native view whose window frame is (0, y, 390, height). */
const view = (y: number, height: number) => ({ measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(0, y, 390, height) });
afterEach(() => { Platform.OS = "ios"; Dimensions.metrics.window = { width: 390, height: 844 }; });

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

it("Android modal: the composer clears the keyboard's top edge, including the navigation bar the height leaves out (build 24)", () => {
  Platform.OS = "android";
  const hook = renderHook(() => useKeyboardLift(16));
  lift(hook).rootRef.current = view(0, 844);  // Edge to edge: the modal reaches the bottom of the screen.
  act(() => lift(hook).onRootLayout(layout(844)));
  act(() => emitKeyboard(true, 300, 504));     // Reported 300 = keyboard 340 less a 40 navigation bar; top edge at 504.
  expect(lift(hook).lift.current).toBe(-324); // 844 - 504 - 16: not the 284 that left the input half covered.
  act(() => emitKeyboard(false));
  expect(lift(hook).lift.current).toBe(0);
  hook.unmount();
});

it("Android modal without a usable top edge: the window metrics supply the navigation bar", () => {
  Platform.OS = "android";
  Dimensions.metrics.window = { width: 390, height: 804 };  // screen 844 - window 804 - status bar 0 = 40.
  const hook = renderHook(() => useKeyboardLift(16));
  lift(hook).rootRef.current = view(0, 844);
  act(() => lift(hook).onRootLayout(layout(844)));
  act(() => emitKeyboard(true, 300));
  expect(lift(hook).lift.current).toBe(-324);
  hook.unmount();
});

it("Android modal resized by the system: no second lift", () => {
  Platform.OS = "android";
  const hook = renderHook(() => useKeyboardLift(16));
  lift(hook).rootRef.current = view(0, 844);
  act(() => lift(hook).onRootLayout(layout(844)));
  act(() => emitKeyboard(true, 300, 504));
  lift(hook).rootRef.current = view(0, 504);  // The window now ends at the keyboard.
  act(() => lift(hook).onRootLayout(layout(504)));
  expect(lift(hook).lift.current).toBe(0);
  expect(lift(hook).inset).toBe(0);
  hook.unmount();
});

it("Android main window: a screen whose bottom still reaches under the keyboard gets exactly that bottom padding (create, build 24)", () => {
  Platform.OS = "android";
  const hook = renderHook(() => useAndroidKeyboardGap());
  const gap = () => (hook.result.current as unknown as { gap: number }).gap;
  (hook.result.current.ref as Measured).current = view(24, 504);  // Root avoidance stopped 24 short: bottom 528.
  act(() => emitKeyboard(true, 300, 504));
  expect(gap()).toBe(24);
  act(() => emitKeyboard(false));
  expect(gap()).toBe(0);
  hook.unmount();
});

it("iOS main window: no extra padding (its avoidance is exact)", () => {
  const hook = renderHook(() => useAndroidKeyboardGap());
  (hook.result.current.ref as Measured).current = view(24, 504);
  act(() => emitKeyboard(true, 300, 504));
  expect((hook.result.current as unknown as { gap: number }).gap).toBe(0);
  hook.unmount();
});
