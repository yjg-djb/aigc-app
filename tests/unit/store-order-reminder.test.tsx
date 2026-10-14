import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock("../../src/app/services/httpClient", () => http);

import { STORE_ORDER_REMINDER_INTERVAL_MS, reminderBadge, useStoreOrderReminder } from "../../src/app/features/management/useStoreOrderReminder";

const page = (ids: string[], more = false) => ({ items: ids.map(id => ({ id })), has_more: more });
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

describe("store order reminder", () => {
  beforeEach(() => { vi.useFakeTimers(); http.apiRequest.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it("counts paid orders read-only, announces only orders that arrive after the first read, and pauses while hidden", async () => {
    http.apiRequest.mockResolvedValueOnce(page(["a"])).mockResolvedValueOnce(page(["a", "b", "c"])).mockResolvedValue(page(["c"]));
    const { result } = renderHook(() => useStoreOrderReminder(true, "store-1"));
    await flush();
    expect(http.apiRequest).toHaveBeenCalledWith("/api/merchant/orders?status=paid&limit=50");
    expect(result.current).toMatchObject({ count: 1, arrived: 0 }); // Existing backlog is shown as a count, not as "new".
    await act(async () => { vi.advanceTimersByTime(STORE_ORDER_REMINDER_INTERVAL_MS); }); await flush();
    expect(result.current).toMatchObject({ count: 3, arrived: 2 });
    act(() => result.current.dismiss());
    expect(result.current.arrived).toBe(0);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    const calls = http.apiRequest.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(STORE_ORDER_REMINDER_INTERVAL_MS); }); await flush();
    expect(http.apiRequest.mock.calls.length).toBe(calls); // No polling in a background tab.
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await flush();
    expect(result.current).toMatchObject({ count: 1, arrived: 0 });
  });

  it("stays idle for the platform console and formats a capped badge", async () => {
    renderHook(() => useStoreOrderReminder(false, "store-1")); await flush();
    expect(http.apiRequest).not.toHaveBeenCalled();
    expect(reminderBadge({ count: 0, more: false })).toBeNull();
    expect(reminderBadge({ count: 50, more: true })).toBe("50+");
  });
});
