import { StrictMode, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppState, nativeEvents } from "./native-test-boundary";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { useStudioEntryRetention, STUDIO_RETURN_WINDOW_MS } from "../src/features/studio/useStudioEntryRetention";

let focused = true;
function wrapper({ children }: { children: ReactNode }) {
  return <StrictMode><ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider></StrictMode>;
}
function mount() { return renderHook(({ scope }) => useStudioEntryRetention(scope), { initialProps: { scope: "account-A:work-A" }, wrapper }); }
function foreground(active: boolean) {
  act(() => { AppState.currentState = active ? "active" : "background"; nativeEvents.activity.forEach(callback => callback(AppState.currentState)); });
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-30T00:00:00Z")); focused = true; AppState.currentState = "active"; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("preserves the canvas for a short return and clears once at exactly 30 minutes away", () => {
  const h = mount(); const initial = h.result.current;
  focused = false; h.rerender({ scope: initial.scope });
  vi.setSystemTime(Date.now() + STUDIO_RETURN_WINDOW_MS - 1);
  focused = true; h.rerender({ scope: initial.scope }); expect(h.result.current).toEqual(initial);
  focused = false; h.rerender({ scope: initial.scope });
  vi.setSystemTime(Date.now() + STUDIO_RETURN_WINDOW_MS);
  focused = true; h.rerender({ scope: initial.scope });
  expect(h.result.current).toEqual({ scope: initial.scope, epoch: 1, clearSource: true });
  h.rerender({ scope: initial.scope }); expect(h.result.current.epoch).toBe(1);
});
it("does not erase work while the user stays on the page for longer than the return window", () => {
  const h = mount(); vi.setSystemTime(Date.now() + STUDIO_RETURN_WINDOW_MS * 3);
  h.rerender({ scope: "account-A:work-A" }); expect(h.result.current.clearSource).toBe(false);
});
it("counts background time without restarting the clock on additional hidden transitions", () => {
  const h = mount(); focused = false; h.rerender({ scope: "account-A:work-A" });
  vi.setSystemTime(Date.now() + STUDIO_RETURN_WINDOW_MS / 2); foreground(false);
  vi.setSystemTime(Date.now() + STUDIO_RETURN_WINDOW_MS / 2); focused = true; h.rerender({ scope: "account-A:work-A" });
  expect(h.result.current.clearSource).toBe(false); foreground(true);
  expect(h.result.current.clearSource).toBe(true);
});
it("accepts a newly opened source/account as a fresh scope without leaking the prior clear flag", () => {
  const h = mount(); foreground(false); vi.setSystemTime(Date.now() + STUDIO_RETURN_WINDOW_MS); foreground(true);
  expect(h.result.current.clearSource).toBe(true);
  h.rerender({ scope: "account-B:work-B" }); expect(h.result.current).toEqual({ scope: "account-B:work-B", epoch: 0, clearSource: false });
});
it("clears stale preview when the wall clock moves backwards while away", () => {
  const h = mount(); foreground(false); vi.setSystemTime(Date.now() - 1000); foreground(true);
  expect(h.result.current.clearSource).toBe(true);
});
