import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDelayedFlag } from "../src/shared/ui/useDelayedFlag.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("shows a loading notice only for a load still running after 0.3 s, and restarts the wait each time", () => {
  const hook = renderHook(({ active }) => useDelayedFlag(active), { initialProps: { active: true } });
  act(() => vi.advanceTimersByTime(299)); expect(hook.result.current).toBe(false);
  act(() => vi.advanceTimersByTime(1)); expect(hook.result.current).toBe(true);
  hook.rerender({ active: false }); expect(hook.result.current).toBe(false);
  hook.rerender({ active: true }); expect(hook.result.current).toBe(false);  // A new load waits again.
  act(() => vi.advanceTimersByTime(200)); hook.rerender({ active: false });   // Finished quickly: never shown.
  act(() => vi.advanceTimersByTime(500)); expect(hook.result.current).toBe(false);
});
