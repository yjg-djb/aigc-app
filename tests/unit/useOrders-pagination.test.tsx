import { StrictMode, type Dispatch, type SetStateAction } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listOrders, checkout } = vi.hoisted(() => ({ listOrders: vi.fn(), checkout: vi.fn() }));
vi.mock("../../src/app/features/orders/api", () => ({ listOrders }));
vi.mock("../../src/app/features/orders/useCheckoutSubmission", () => ({ useCheckoutSubmission: checkout }));
import { ApiRequestError } from "../../src/app/services/httpClient";
import { useOrders } from "../../src/app/features/orders/useOrders";
import type { OwnedOrderPage } from "../../src/app/features/orders/orderRead";
import type { DisplayOrder } from "../../src/app/utils/commerce";

function page(start = 1, next: string | null = null, count = 20): OwnedOrderPage {
  return { items: Array.from({ length: count }, (_, index) => ({
    id: `91000000-0000-4000-8000-${String(start + index).padStart(12, "0")}`, order_no: `ORDER-${start + index}`,
    status: "pending_payment", payment_status: "unpaid", total: 100, currency: "CNY", item_count: 1,
    first_item: { product_name: `商品 ${start + index}`, product_image: null },
    created_at: "2026-09-05T01:00:00.123456Z", updated_at: "2026-09-05T01:00:00.123456Z",
  })), next_cursor: next, has_more: next !== null, evidence: { auth: "required", scope: "owned-order-page", requestId: `trace-${start}` } };
}
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (cause: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const onNotice = vi.fn(), onCheckoutCommitted = vi.fn();
function options(accountId: string | null = "account-a") {
  return { accountId, catalogLoading: false, cloudModeEnabled: true, hasCloudIdentity: true, onNotice, onCheckoutCommitted, presentationDemo: false, products: [] };
}
let acceptCheckout: Dispatch<SetStateAction<DisplayOrder[]>>;

describe("owned order pagination session owner", () => {
  beforeEach(() => {
    window.localStorage.clear(); listOrders.mockReset(); checkout.mockReset(); onNotice.mockReset();
    listOrders.mockResolvedValue(page(1, null, 0));
    checkout.mockImplementation((input: { setItems: typeof acceptCheckout }) => { acceptCheckout = input.setItems; return { submitCheckout: vi.fn() }; });
  });

  it("keeps demo list reads local, including explicit reload and continuation", async () => {
    const { result } = renderHook(() => useOrders({ ...options(), presentationDemo: true }));
    await act(async () => { expect(await result.current.reloadOrders()).toBe(false); expect(await result.current.loadMoreOrders()).toBe(false); });
    expect(listOrders).not.toHaveBeenCalled(); expect(result.current.orderRead.evidence).toEqual([]);
  });

  it("does not depend on catalog hydration and performs one Strict Mode read", async () => {
    const { result } = renderHook(() => useOrders({ ...options(), catalogLoading: true }), { wrapper: StrictMode });
    await waitFor(() => expect(result.current.orderRead.ready).toBe(true));
    expect(listOrders).toHaveBeenCalledExactlyOnceWith({ cursor: null, limit: 20 });
  });

  it("has a working first-page retry with a stable failure code and trace", async () => {
    listOrders.mockRejectedValueOnce(new ApiRequestError("网络不可用（Trace ID：offline-trace）", 503, "ORDER_UNAVAILABLE", "offline-trace"));
    const { result } = renderHook(() => useOrders(options()));
    await waitFor(() => expect(result.current.orderRead.failure).toEqual({ message: "网络不可用", code: "ORDER_UNAVAILABLE", traceId: "offline-trace" }));
    expect(result.current.orderRead.ready).toBe(false); expect(result.current.items).toEqual([]);
    await act(async () => { expect(await result.current.reloadOrders()).toBe(true); });
    expect(listOrders).toHaveBeenNthCalledWith(2, { cursor: null, limit: 20 });
    expect(result.current.orderRead.failure).toBeNull(); expect(result.current.orderRead.ready).toBe(true);
  });

  it("keeps confirmed items and cursor when a duplicate page fails, then retries that exact cursor", async () => {
    listOrders.mockResolvedValueOnce(page(1, "cursor-a")).mockResolvedValueOnce(page(1)).mockResolvedValueOnce(page(21));
    const { result } = renderHook(() => useOrders(options()));
    await waitFor(() => expect(result.current.items).toHaveLength(20)); const first = result.current.items;
    await act(async () => { expect(await result.current.loadMoreOrders()).toBe(false); });
    expect(result.current.items).toBe(first); expect(result.current.orderRead.pageFailure).toMatchObject({ code: "ORDER_CONTINUATION_INVALID", traceId: "trace-1" });
    expect(result.current.orderRead.failure).toBeNull(); expect(result.current.orderRead.evidence).toHaveLength(1);
    await act(async () => { expect(await result.current.loadMoreOrders()).toBe(true); });
    expect(listOrders).toHaveBeenNthCalledWith(2, { cursor: "cursor-a", limit: 20 }); expect(listOrders).toHaveBeenNthCalledWith(3, { cursor: "cursor-a", limit: 20 });
    expect(result.current.items).toHaveLength(40); expect(result.current.orderRead.pageFailure).toBeNull();
  });

  it("rejects a multi-page cursor cycle without silently restarting the collection", async () => {
    listOrders.mockResolvedValueOnce(page(1, "cursor-a")).mockResolvedValueOnce(page(21, "cursor-b")).mockResolvedValueOnce(page(41, "cursor-a"));
    const { result } = renderHook(() => useOrders(options())); await waitFor(() => expect(result.current.items).toHaveLength(20));
    await act(async () => { await result.current.loadMoreOrders(); });
    await act(async () => { expect(await result.current.loadMoreOrders()).toBe(false); });
    expect(result.current.items).toHaveLength(40); expect(result.current.orderRead.nextCursor).toBe("cursor-b");
    expect(result.current.orderRead.pageFailure?.code).toBe("ORDER_CONTINUATION_INVALID");
  });

  it("excludes double-click requests synchronously and retains an outage for same-cursor retry", async () => {
    const pending = deferred<OwnedOrderPage>(); listOrders.mockResolvedValueOnce(page(1, "cursor-a")).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useOrders(options())); await waitFor(() => expect(result.current.items).toHaveLength(20));
    let first!: Promise<boolean>;
    act(() => { first = result.current.loadMoreOrders(); void result.current.loadMoreOrders(); });
    expect(listOrders).toHaveBeenCalledTimes(2); expect(result.current.orderRead.pageBusy).toBe(true);
    await act(async () => { pending.reject(new ApiRequestError("暂时不可用", 503, "ORDER_UNAVAILABLE", "page-outage")); expect(await first).toBe(false); });
    expect(result.current.orderRead.pageFailure?.traceId).toBe("page-outage"); expect(result.current.items).toHaveLength(20);
  });

  it("bounds both retained orders and page evidence, then permits an explicit first-page refresh", async () => {
    for (let index = 0; index < 5; index += 1) listOrders.mockResolvedValueOnce(page(index * 20 + 1, `cursor-${index}`));
    const { result } = renderHook(() => useOrders(options())); await waitFor(() => expect(result.current.items).toHaveLength(20));
    for (let index = 0; index < 4; index += 1) await act(async () => { expect(await result.current.loadMoreOrders()).toBe(true); });
    expect(result.current.items).toHaveLength(100); expect(result.current.orderRead.evidence).toHaveLength(5); expect(result.current.orderRead.capped).toBe(true);
    await act(async () => { expect(await result.current.loadMoreOrders()).toBe(false); }); expect(listOrders).toHaveBeenCalledTimes(5);
    await act(async () => { expect(await result.current.reloadOrders()).toBe(true); }); expect(result.current.orderRead.capped).toBe(false);
  });

  it("does not expose prior A items or accept its late page after A -> B -> A", async () => {
    const old = deferred<OwnedOrderPage>(), fresh = deferred<OwnedOrderPage>();
    listOrders.mockResolvedValueOnce(page(1, "old-a")).mockReturnValueOnce(old.promise).mockResolvedValueOnce(page(50)).mockReturnValueOnce(fresh.promise);
    const { result, rerender } = renderHook(({ accountId }) => useOrders(options(accountId)), { initialProps: { accountId: "a" } });
    await waitFor(() => expect(result.current.items).toHaveLength(20));
    let task!: Promise<boolean>; act(() => { task = result.current.loadMoreOrders(); });
    rerender({ accountId: "b" }); await waitFor(() => expect(result.current.items[0]?.id).toBe("#ORDER-50"));
    rerender({ accountId: "a" }); expect(result.current.items).toEqual([]); expect(result.current.orderRead.evidence).toEqual([]);
    await act(async () => { old.resolve(page(21)); expect(await task).toBe(false); }); expect(result.current.items).toEqual([]);
    await act(async () => { fresh.resolve(page(100)); }); await waitFor(() => expect(result.current.items[0]?.id).toBe("#ORDER-100"));
  });

  it("fences both stale actions and pending reads when the same account loses authentication", async () => {
    const pending = deferred<OwnedOrderPage>(); listOrders.mockReturnValueOnce(pending.promise);
    const { result, rerender } = renderHook(({ authenticated }) => useOrders({ ...options(), hasCloudIdentity: authenticated }), { initialProps: { authenticated: true } });
    await waitFor(() => expect(listOrders).toHaveBeenCalledTimes(1)); const staleReload = result.current.reloadOrders;
    rerender({ authenticated: false }); expect(result.current.orderRead.unavailable).toBe(true);
    await act(async () => { expect(await staleReload()).toBe(false); pending.resolve(page(1)); });
    expect(result.current.items).toEqual([]); expect(listOrders).toHaveBeenCalledTimes(1);
  });

  it("rejects late unmounted results and events without starting another request", async () => {
    const pending = deferred<OwnedOrderPage>(); listOrders.mockReturnValueOnce(pending.promise);
    const { result, unmount } = renderHook(() => useOrders(options())); await waitFor(() => expect(listOrders).toHaveBeenCalledTimes(1));
    const reload = result.current.reloadOrders; unmount();
    await act(async () => { pending.resolve(page()); expect(await reload()).toBe(false); }); expect(listOrders).toHaveBeenCalledTimes(1);
  });

  it("a fresh reload supersedes a slow continuation without losing the new busy owner", async () => {
    const old = deferred<OwnedOrderPage>(), fresh = deferred<OwnedOrderPage>();
    listOrders.mockResolvedValueOnce(page(1, "cursor-a")).mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const { result } = renderHook(() => useOrders(options())); await waitFor(() => expect(result.current.items).toHaveLength(20));
    let task!: Promise<boolean>, reload!: Promise<boolean>; act(() => { task = result.current.loadMoreOrders(); reload = result.current.reloadOrders(); });
    await act(async () => { old.resolve(page(21)); expect(await task).toBe(false); }); expect(result.current.orderRead.loading).toBe(true);
    await act(async () => { fresh.resolve(page(80)); expect(await reload).toBe(true); }); expect(result.current.items[0].id).toBe("#ORDER-80");
  });

  it("an authoritative checkout update invalidates in-flight list reads and continuation", async () => {
    const pending = deferred<OwnedOrderPage>(); listOrders.mockResolvedValueOnce(page(1, "cursor-a")).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useOrders(options())); await waitFor(() => expect(result.current.items).toHaveLength(20));
    const confirmed = { ...result.current.items[0], id: "#CONFIRMED", remoteId: "92000000-0000-4000-8000-000000000001" };
    let task!: Promise<boolean>; act(() => { task = result.current.loadMoreOrders(); acceptCheckout(current => [confirmed, ...current]); });
    await act(async () => { pending.resolve(page(21)); expect(await task).toBe(false); });
    expect(result.current.items[0]).toBe(confirmed); expect(result.current.orderRead.needsRefresh).toBe(true); expect(result.current.orderRead.nextCursor).toBeNull();
    expect(result.current.orderRead.evidence).toEqual([]);
  });
});
