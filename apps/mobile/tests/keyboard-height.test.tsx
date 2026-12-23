import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Dimensions, emitKeyboard, keyboardListeners, Platform, Animated } from "./native-test-boundary.tsx";
import { useAndroidKeyboardGap, useKeyboardLift } from "../src/shared/layout/useKeyboardHeight.ts";
import { registerNativeKeyboardSync } from "../src/shared/layout/keyboardSyncBridge.ts";

type Measured = { current: unknown };
type Lift = { lift: { current: number }; inset: number; rootRef: Measured; onRootLayout: (event: { nativeEvent: { layout: { height: number } } }) => void; nativeSyncId: string | null };
const lift = (hook: { result: { current: unknown } }) => hook.result.current as unknown as Lift;
const layout = (height: number) => ({ nativeEvent: { layout: { height } } });
/** A native view whose window frame is (0, y, 390, height). */
const view = (y: number, height: number) => ({ measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(0, y, 390, height) });
afterEach(() => { Platform.OS = "ios"; Dimensions.metrics.window = { width: 390, height: 844 }; registerNativeKeyboardSync(null); });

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
  expect(lift(hook).lift.current).toBe(16); // Uses only the existing 16 bottom padding; no second upward lift.
  expect(lift(hook).inset).toBe(0);
  expect(504 - 16 + lift(hook).lift.current).toBe(504);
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


// Compare the visible field bottom with the keyboard edge, not just an internal lift constant.
const sheetPadding = 16, creationGap = 10;
it.each([0, 21, 34])("iOS comments match the creation gap with %i bottom safe-area inset", safeBottom => {
  const hook = renderHook(() => useKeyboardLift(sheetPadding - creationGap));
  const bottom = 844 - safeBottom;
  lift(hook).rootRef.current = view(47, bottom - 47);
  act(() => lift(hook).onRootLayout(layout(bottom - 47)));
  act(() => emitKeyboard(true, 336, 508));
  expect(bottom - sheetPadding + lift(hook).lift.current).toBe(508 - creationGap);
  const tallerKeyboard = { endCoordinates: { height: 380, screenY: 464 }, duration: 200 };
  act(() => { for (const listener of keyboardListeners.get("keyboardWillChangeFrame") ?? []) listener(tallerKeyboard); });
  expect(bottom - sheetPadding + lift(hook).lift.current).toBe(464 - creationGap);
  act(() => emitKeyboard(false));
  expect(lift(hook).lift.current).toBe(0);
  expect(lift(hook).inset).toBe(0);
  hook.unmount();
});

it("Android comments keep the same gap before and after the modal is fully resized", () => {
  Platform.OS = "android";
  const hook = renderHook(() => useKeyboardLift(sheetPadding - creationGap));
  lift(hook).rootRef.current = view(0, 844);
  act(() => lift(hook).onRootLayout(layout(844)));
  act(() => emitKeyboard(true, 300, 504));
  expect(844 - sheetPadding + lift(hook).lift.current).toBe(504 - creationGap);
  lift(hook).rootRef.current = view(0, 504);
  act(() => lift(hook).onRootLayout(layout(504)));
  expect(504 - sheetPadding + lift(hook).lift.current).toBe(504 - creationGap);
  expect(lift(hook).inset).toBe(0); // Downward movement consumes padding, not list space.
  act(() => emitKeyboard(false));
  expect(lift(hook).lift.current).toBe(0);
  hook.unmount();
});

it("late iOS root measurement corrects the safe-area gap and an older callback cannot replace it", () => {
  const hook = renderHook(() => useKeyboardLift(sheetPadding - creationGap));
  type Measure = (x: number, y: number, width: number, height: number) => void;
  const callbacks: Measure[] = [];
  lift(hook).rootRef.current = { measureInWindow: (callback: Measure) => callbacks.push(callback) };
  act(() => lift(hook).onRootLayout(layout(750)));
  act(() => emitKeyboard(true, 336, 508));
  act(() => lift(hook).onRootLayout(layout(763)));
  act(() => callbacks[1]!(0, 47, 390, 763));
  expect(810 - sheetPadding + lift(hook).lift.current).toBe(508 - creationGap);
  act(() => callbacks[0]!(0, 0, 390, 844));
  expect(810 - sheetPadding + lift(hook).lift.current).toBe(508 - creationGap);
  act(() => emitKeyboard(false));
  act(() => callbacks[1]!(0, 47, 390, 763));
  expect(lift(hook).lift.current).toBe(0);
  hook.unmount();
  act(() => callbacks[1]!(0, 0, 390, 844));
});


it("iOS hide stays at rest when a trailing frame change arrives before keyboardDidHide", () => {
  const hook = renderHook(() => useKeyboardLift(sheetPadding - creationGap));
  lift(hook).rootRef.current = view(47, 763);
  act(() => lift(hook).onRootLayout(layout(763)));
  act(() => emitKeyboard(true, 336, 508));
  const hiding = { endCoordinates: { height: 336, screenY: 844 }, duration: 200 };
  act(() => { for (const listener of keyboardListeners.get("keyboardWillHide") ?? []) listener(hiding); });
  act(() => { for (const listener of keyboardListeners.get("keyboardWillChangeFrame") ?? []) listener(hiding); });
  lift(hook).rootRef.current = view(0, 844);
  act(() => lift(hook).onRootLayout(layout(844)));
  expect(lift(hook).lift.current).toBe(0);
  expect(lift(hook).inset).toBe(0);
  act(() => emitKeyboard(false));
  hook.unmount();
});

it("iOS deduplicates identical keyboardWillChangeFrame targets without restarting lift animation", () => {
  const timingSpy = vi.spyOn(Animated, "timing");
  const hook = renderHook(() => useKeyboardLift(0));
  lift(hook).rootRef.current = view(59, 691);
  act(() => lift(hook).onRootLayout(layout(691)));
  act(() => emitKeyboard(true, 336, 508));
  expect(lift(hook).lift.current).toBe(-242);
  expect(timingSpy).toHaveBeenCalledTimes(1);
  const sameFrame = { endCoordinates: { height: 336, screenY: 508 }, duration: 250 };
  act(() => { for (const listener of keyboardListeners.get("keyboardWillChangeFrame") ?? []) listener(sameFrame); });
  expect(timingSpy).toHaveBeenCalledTimes(1);
  const tallerFrame = { endCoordinates: { height: 380, screenY: 464 }, duration: 250 };
  act(() => { for (const listener of keyboardListeners.get("keyboardWillChangeFrame") ?? []) listener(tallerFrame); });
  expect(timingSpy).toHaveBeenCalledTimes(2);
  expect(lift(hook).lift.current).toBe(-286);
  act(() => emitKeyboard(false));
  timingSpy.mockRestore();
  hook.unmount();
});

it("disabling useKeyboardLift resets lift and inset and ignores keyboard events until re-enabled", () => {
  const hook = renderHook(({ enabled }) => useKeyboardLift(0, enabled), { initialProps: { enabled: true } });
  lift(hook).rootRef.current = view(59, 691);
  act(() => lift(hook).onRootLayout(layout(691)));
  act(() => emitKeyboard(true, 336, 508));
  expect(lift(hook).lift.current).toBe(-242);
  expect(lift(hook).inset).toBe(242);
  hook.rerender({ enabled: false });
  expect(lift(hook).lift.current).toBe(0);
  expect(lift(hook).inset).toBe(0);
  act(() => emitKeyboard(true, 336, 508));
  expect(lift(hook).lift.current).toBe(0);
  hook.unmount();
});

it("iOS delegates transform animation to the native IdoKeyboardSync bridge when registered and still tracks inset", () => {
  const register = vi.fn();
  const unregister = vi.fn();
  const timingSpy = vi.spyOn(Animated, "timing");
  registerNativeKeyboardSync({ register, unregister });

  const hook = renderHook(({ enabled }) => useKeyboardLift(6, enabled, 10), { initialProps: { enabled: true } });
  const syncId = lift(hook).nativeSyncId;
  expect(syncId).toMatch(/^ido-kb-sync-\d+$/);
  expect(register).toHaveBeenCalledExactlyOnceWith(syncId, 10);

  lift(hook).rootRef.current = view(47, 763);
  act(() => lift(hook).onRootLayout(layout(763)));
  act(() => emitKeyboard(true, 336, 508));
  expect(timingSpy).not.toHaveBeenCalled();
  expect(lift(hook).inset).toBe(296);

  hook.rerender({ enabled: false });
  expect(unregister).toHaveBeenCalledExactlyOnceWith(syncId);
  expect(lift(hook).nativeSyncId).toBeNull();
  expect(lift(hook).inset).toBe(0);

  timingSpy.mockRestore();
  hook.unmount();
});
