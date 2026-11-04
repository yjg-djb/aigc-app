import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { emitKeyboard } from "./native-test-boundary.tsx";
import { useKeyboardHeight } from "../src/shared/layout/useKeyboardHeight.ts";

it("follows the iOS keyboard frame, so the comment sheet can sit on the keyboard's top edge (iOS 29, 2026-11-04)", () => {
  const hook = renderHook(() => useKeyboardHeight());
  expect(hook.result.current).toBe(0);
  act(() => emitKeyboard(true, 336));
  expect(hook.result.current).toBe(336);
  act(() => emitKeyboard(false));
  expect(hook.result.current).toBe(0);
  hook.unmount();
  act(() => emitKeyboard(true, 336));  // No listener survives the unmount.
});
