import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useOrderQueue } from "../../src/app/features/orders/useOrderQueue";

type Row = { id: string };
type Page = { items: Row[]; next_cursor: string | null; has_more: boolean };
const page = (id: string, cursor: string | null = null): Page => ({ items: [{ id }], next_cursor: cursor, has_more: Boolean(cursor) });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe("management order queue ownership", () => {
  it("hides the previous filter while the new filter is loading, including on failure", async () => {
    const next = deferred<Page>();
    const list = vi.fn().mockResolvedValueOnce(page("old")).mockReturnValueOnce(next.promise);
    const detail = vi.fn();
    const { result, rerender } = renderHook(({ status }) => useOrderQueue(status, list, detail), { initialProps: { status: "paid" } });
    await waitFor(() => expect(result.current.items).toEqual([{ id: "old" }]));
    rerender({ status: "shipped" });
    expect(result.current.items).toEqual([]);
    await act(async () => next.reject(Error("new filter unavailable")));
    expect(result.current.error).toBe("new filter unavailable");
    expect(result.current.items).toEqual([]);
  });

  it("cancels the old detail spinner when the filter changes", async () => {
    const old = deferred<Row>();
    const list = vi.fn().mockResolvedValue(page("one")), detail = vi.fn().mockReturnValue(old.promise);
    const { result, rerender } = renderHook(({ status }) => useOrderQueue(status, list, detail), { initialProps: { status: "paid" } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    let pending!: Promise<Row | null>;
    act(() => { pending = result.current.open("one"); });
    rerender({ status: "shipped" });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { old.resolve({ id: "one" }); await pending; });
    expect(result.current.detailLoading).toBe(false);
    expect(result.current.selected).toBeNull();
  });

  it.each(["close", "another-order", "filter"])("does not reopen the written order after %s during a refresh", async action => {
    const refresh = deferred<Page>();
    const list = vi.fn().mockResolvedValueOnce(page("one")).mockReturnValueOnce(refresh.promise).mockResolvedValue(page("two"));
    const detail = vi.fn(async (id: string) => ({ id }));
    const { result, rerender } = renderHook(({ status }) => useOrderQueue(status, list, detail), { initialProps: { status: "paid" } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.open("one"); });
    let pending!: Promise<Row | null>;
    act(() => { pending = result.current.refreshAfterWrite("one"); });
    if (action === "close") act(() => result.current.close());
    if (action === "another-order") await act(async () => { await result.current.open("two"); });
    if (action === "filter") rerender({ status: "shipped" });
    let receipt: Row | null = null;
    await act(async () => { refresh.resolve(page("one")); receipt = await pending; });
    expect(receipt).toBeNull();
    expect(result.current.selected).toEqual(action === "another-order" ? { id: "two" } : null);
    expect(detail.mock.calls.filter(([id]) => id === "one")).toHaveLength(1);
  });

  it("coalesces duplicate continuation clicks before React updates the disabled button", async () => {
    const more = deferred<Page>();
    const list = vi.fn().mockResolvedValueOnce(page("one", "cursor-one")).mockReturnValue(more.promise);
    const detail = vi.fn();
    const { result } = renderHook(() => useOrderQueue("all", list, detail));
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    let first!: Promise<unknown>, second!: Promise<unknown>;
    act(() => { first = result.current.loadMore(); second = result.current.loadMore(); });
    expect(list).toHaveBeenCalledTimes(2);
    await act(async () => { more.resolve(page("two")); await Promise.all([first, second]); });
    expect(result.current.items).toEqual([{ id: "one" }, { id: "two" }]);
  });

  it("clears the superseded continuation spinner and ignores its late failure", async () => {
    const more = deferred<Page>();
    const list = vi.fn().mockResolvedValueOnce(page("one", "cursor-one")).mockReturnValueOnce(more.promise).mockResolvedValueOnce(page("fresh", "cursor-fresh"));
    const detail = vi.fn();
    const { result } = renderHook(() => useOrderQueue("all", list, detail));
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    let pending!: Promise<unknown>;
    act(() => { pending = result.current.loadMore(); });
    await act(async () => { await result.current.retry(); });
    await act(async () => { more.reject(Error("stale page")); await pending; });
    expect(result.current.loadingMore).toBe(false);
    expect(result.current.continuationError).toBe("");
    expect(result.current.items).toEqual([{ id: "fresh" }]);
  });

  it("rejects a continuation that repeats the same cursor", async () => {
    const list = vi.fn().mockResolvedValueOnce(page("one", "cursor-one")).mockResolvedValueOnce(page("two", "cursor-one"));
    const detail = vi.fn();
    const { result } = renderHook(() => useOrderQueue("all", list, detail));
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.continuationError).toBe("订单队列续页协议无效");
    expect(result.current.items).toEqual([{ id: "one" }]);
  });

  it("does not accept a detail response for a different order", async () => {
    const list = vi.fn().mockResolvedValue(page("one")), detail = vi.fn().mockResolvedValue({ id: "other" });
    const { result } = renderHook(() => useOrderQueue("all", list, detail));
    await waitFor(() => expect(result.current.loading).toBe(false));
    let receipt: Row | null = null;
    await act(async () => { receipt = await result.current.open("one"); });
    expect(receipt).toBeNull();
    expect(result.current.selected).toBeNull();
    expect(result.current.detailError).not.toBe("");
  });

  it("does not issue another detail request after unmount while refreshing", async () => {
    const refresh = deferred<Page>();
    const list = vi.fn().mockResolvedValueOnce(page("one")).mockReturnValueOnce(refresh.promise), detail = vi.fn(async (id: string) => ({ id }));
    const { result, unmount } = renderHook(() => useOrderQueue("all", list, detail));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.open("one"); });
    let pending!: Promise<Row | null>;
    act(() => { pending = result.current.refreshAfterWrite("one"); });
    unmount();
    await act(async () => { refresh.resolve(page("one")); expect(await pending).toBeNull(); });
    expect(detail).toHaveBeenCalledTimes(1);
  });

  it("retries the same failed continuation without losing already loaded orders", async () => {
    const list = vi.fn().mockResolvedValueOnce(page("one", "cursor-one")).mockRejectedValueOnce(Error("temporary failure")).mockResolvedValueOnce(page("two"));
    const detail = vi.fn();
    const { result } = renderHook(() => useOrderQueue("all", list, detail));
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.items).toEqual([{ id: "one" }]);
    expect(result.current.continuationError).toBe("temporary failure");
    expect(result.current.loadingMore).toBe(false);
    await act(async () => { await result.current.retryMore(); });
    expect(list.mock.calls[2]).toEqual(["all", { cursor: "cursor-one", limit: 20 }]);
    expect(result.current.items).toEqual([{ id: "one" }, { id: "two" }]);
    expect(result.current.continuationError).toBe("");
  });

  it("keeps the newer selection when an older detail fails late", async () => {
    const old = deferred<Row>();
    const list = vi.fn().mockResolvedValue(page("one"));
    const detail = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce({ id: "two" });
    const { result } = renderHook(() => useOrderQueue("all", list, detail));
    await waitFor(() => expect(result.current.loading).toBe(false));
    let pending!: Promise<Row | null>;
    act(() => { pending = result.current.open("one"); });
    await act(async () => { await result.current.open("two"); });
    await act(async () => { old.reject(Error("old detail failed")); expect(await pending).toBeNull(); });
    expect(result.current.selected).toEqual({ id: "two" });
    expect(result.current.detailError).toBe("");
    expect(result.current.detailLoading).toBe(false);
  });

  it("invalidates a captured write even when the same order is reopened", async () => {
    const list = vi.fn().mockResolvedValue(page("one")), detail = vi.fn(async (id: string) => ({ id }));
    const { result } = renderHook(() => useOrderQueue("all", list, detail));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.open("one"); });
    const original = result.current.captureSelection("one");
    expect(original()).toBe(true);
    await act(async () => { await result.current.refreshAfterWrite("one"); });
    expect(original()).toBe(true);
    act(() => result.current.close());
    await act(async () => { await result.current.open("one"); });
    expect(original()).toBe(false);
    expect(result.current.captureSelection("one")()).toBe(true);
  });

  it("reports a current detail failure and allows an explicit retry", async () => {
    const list = vi.fn().mockResolvedValue(page("one")), detail = vi.fn().mockRejectedValueOnce(Error("detail unavailable")).mockResolvedValueOnce({ id: "one" });
    const { result } = renderHook(() => useOrderQueue("all", list, detail));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { expect(await result.current.open("one")).toBeNull(); });
    expect(result.current.detailError).toBe("detail unavailable");
    await act(async () => { await result.current.open("one"); });
    expect(result.current.selected).toEqual({ id: "one" });
    expect(result.current.detailError).toBe("");
  });

});
