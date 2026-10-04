import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { useLayoutEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppState, nativeEvents } from "./native-test-boundary.tsx";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { useCommerceAddresses, useCommerceCart, useCommerceOrder, useCommerceOrders } from "../src/features/commerce/useCommerceReads.ts";
import { useOrderPaymentStatus } from "../src/features/commerce/useOrderPaymentStatus.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient.ts";
import type { CommerceOrder, CommerceOrderPage } from "../src/shared/commerce/commerceTypes.ts";
import type { CommerceReadState } from "../src/shared/commerce/commerceReadState.ts";

const h = vi.hoisted(() => ({ request: vi.fn(), verify: vi.fn(), binding: "synthetic-commerce-session-account-A", focused: true,
  status: "authenticated", accountRead: "ready" }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { request: h.request, requestWithMetadata: vi.fn() } }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: h.status, operation: null,
  sessionBinding: h.binding, accountRead: { status: h.accountRead }, account: { profile: { accountStatus: "active" } }, verify: h.verify }) }));

const id = (index: number) => `80000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const stamp = "2026-10-04T08:00:00.000Z";
function order(index = 1, status = "pending_payment", payment = "unpaid") {
  return { id: id(index), order_no: `SYNTHETIC-${index}`, status, payment_status: payment, subtotal: 12, shipping_fee: 2,
    discount: 0, total: 14, currency: "CNY", addresses: null, order_items: [], order_fulfillments: [],
    tracking_carrier: null, tracking_no: null, created_at: stamp, updated_at: stamp, paid_at: null, processing_at: null,
    shipped_at: null, completed_at: null, cancelled_at: null, refunded_at: null, payment_due_at: null, expired_at: null };
}
function page(indices: number[], next: string | null = null, status = "pending_payment", payment = "unpaid") {
  return { items: indices.map(index => ({ ...order(index, status, payment), item_count: 1, first_item: null })), next_cursor: next, has_more: Boolean(next) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={h.focused}>{children}</ScreenFocusContext.Provider>; }
function activity(state: string) { act(() => { AppState.currentState = state; for (const listener of nativeEvents.activity) listener(state); }); }
function content<T>(state: CommerceReadState<T>): T { expect(state.status).toBe("content"); if (state.status !== "content") throw new Error(state.status); return state.data; }
function options(index = 0): MobileApiRequestOptions { return h.request.mock.calls[index][1] as MobileApiRequestOptions; }
beforeEach(() => { h.request.mockReset(); h.verify.mockReset(); h.binding = "synthetic-commerce-session-account-A";
  h.focused = true; h.status = "authenticated"; h.accountRead = "ready"; AppState.currentState = "active"; });
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });

it.each([
  ["paid", "paid"], ["paid", "refunding"], ["refunded", "refunded"], ["shipped", "paid"], ["completed", "paid"], ["cancelled", "unpaid"],
])("rereads %s/%s from the server when returning to the foreground", async (status, payment) => {
  h.request.mockResolvedValueOnce(order());
  const view = renderHook(() => useCommerceOrder(id(1)), { wrapper });
  await waitFor(() => expect(content<CommerceOrder>(view.result.current.state).paymentStatus).toBe("unpaid"));
  activity("background");
  h.request.mockResolvedValueOnce({ ...order(1, status, payment), tracking_carrier: "Synthetic carrier", tracking_no: "SYNTHETIC-TRACKING" });
  activity("active");
  await waitFor(() => expect(content<CommerceOrder>(view.result.current.state).status).toBe(status));
  const latest = content<CommerceOrder>(view.result.current.state);
  expect(latest.paymentStatus).toBe(payment); expect(latest.trackingNumber).toBe("SYNTHETIC-TRACKING");
  expect(h.request).toHaveBeenCalledTimes(2);
  expect(h.request.mock.calls.every(([path, input]) => path === `/api/orders/${id(1)}` && !input.method && input.auth === "required")).toBe(true);
});

it.each(["background", "unfocused"])("defers first read while %s and starts once on becoming visible", async mode => {
  if (mode === "background") AppState.currentState = "background"; else h.focused = false;
  h.request.mockResolvedValue(order());
  const view = renderHook(() => useCommerceOrder(id(1)), { wrapper });
  expect(h.request).not.toHaveBeenCalled();
  act(() => view.result.current.retry()); expect(h.request).not.toHaveBeenCalled();
  if (mode === "background") activity("active"); else { h.focused = true; view.rerender(); }
  await waitFor(() => expect(view.result.current.state.status).toBe("content"));
  activity("active"); view.rerender(); expect(h.request).toHaveBeenCalledTimes(1);
});

it.each(["background", "unfocused"])("cancels and rejects a late detail receipt after %s", async mode => {
  const old = deferred<ReturnType<typeof order>>(); h.request.mockReturnValueOnce(old.promise);
  const view = renderHook(() => useCommerceOrder(id(1)), { wrapper });
  const pending = options();
  if (mode === "background") activity("background"); else { h.focused = false; view.rerender(); }
  expect(pending.signal?.aborted).toBe(true); expect(() => pending.assertSessionBinding?.()).toThrow();
  h.request.mockResolvedValueOnce(order(1, "refunded", "refunded"));
  if (mode === "background") activity("active"); else { h.focused = true; view.rerender(); }
  await waitFor(() => expect(content<CommerceOrder>(view.result.current.state).status).toBe("refunded"));
  await act(async () => old.resolve(order()));
  expect(content<CommerceOrder>(view.result.current.state).status).toBe("refunded");
});

it.each(["account", "order"])("fences old responses and retry callbacks after changing %s", async target => {
  const old = deferred<ReturnType<typeof order>>(); h.request.mockReturnValueOnce(old.promise);
  const view = renderHook(({ index }) => useCommerceOrder(id(index)), { wrapper, initialProps: { index: 1 } });
  const retry = view.result.current.retry, pending = options();
  h.request.mockResolvedValueOnce(order(target === "order" ? 2 : 1, "shipped", "paid"));
  if (target === "account") h.binding = "synthetic-commerce-session-account-B";
  view.rerender({ index: target === "order" ? 2 : 1 });
  expect(() => pending.assertSessionBinding?.()).toThrow();
  await waitFor(() => expect(view.result.current.state.status).toBe("content"));
  await act(async () => { retry(); old.resolve(order()); });
  expect(h.request).toHaveBeenCalledTimes(2); expect(content<CommerceOrder>(view.result.current.state).status).toBe("shipped");
});

it("closes the read on unmount and ignores its delayed response", async () => {
  const old = deferred<ReturnType<typeof order>>(); h.request.mockReturnValueOnce(old.promise);
  const view = renderHook(() => useCommerceOrder(id(1)), { wrapper }); const pending = options(), retry = view.result.current.retry;
  view.unmount(); expect(pending.signal?.aborted).toBe(true);
  await act(async () => { retry(); old.resolve(order()); }); expect(h.request).toHaveBeenCalledTimes(1);
});

it.each([
  [new MobileApiError({ kind: "network", code: "OFFLINE", message: "synthetic offline" }), "offline"],
  [new MobileApiError({ kind: "authentication", status: 401, code: "SESSION", message: "synthetic session" }), "authentication-required"],
  [new MobileApiError({ kind: "server", status: 404, code: "MISSING", message: "synthetic missing" }), "empty"],
])("shows the authoritative reread failure instead of retaining old order success (%s)", async (error, status) => {
  h.request.mockResolvedValueOnce(order(1, "paid", "paid"));
  const view = renderHook(() => useCommerceOrder(id(1)), { wrapper }); await waitFor(() => expect(view.result.current.state.status).toBe("content"));
  activity("background"); h.request.mockRejectedValueOnce(error); activity("active");
  await waitFor(() => expect(view.result.current.state.status).toBe(status));
});

it("resets list pagination on foreground recovery and discards the previous page in flight", async () => {
  const old = deferred<ReturnType<typeof page>>();
  h.request.mockResolvedValueOnce(page([1], "old-page")).mockReturnValueOnce(old.promise);
  const view = renderHook(useCommerceOrders, { wrapper }); await waitFor(() => expect(view.result.current.state.status).toBe("content"));
  const oldLoad = view.result.current.loadMore; act(() => oldLoad()); expect(view.result.current.loadingMore).toBe(true);
  const pending = options(1); activity("background"); expect(pending.signal?.aborted).toBe(true);
  h.request.mockResolvedValueOnce(page([1], "new-page", "refunded", "refunded")); activity("active");
  await waitFor(() => expect(content<CommerceOrderPage>(view.result.current.state).items[0].paymentStatus).toBe("refunded"));
  await act(async () => { oldLoad(); old.resolve(page([2], "old-next")); });
  expect(h.request).toHaveBeenCalledTimes(3); expect(content<CommerceOrderPage>(view.result.current.state).items).toHaveLength(1);
  expect(view.result.current.loadingMore).toBe(false); expect(view.result.current.loadMoreFailure).toBeNull();
  h.request.mockResolvedValueOnce(page([3])); act(() => view.result.current.loadMore());
  await waitFor(() => expect(content<CommerceOrderPage>(view.result.current.state).items.map(item => item.id)).toEqual([id(1), id(3)]));
  expect(h.request.mock.calls[3][0]).toContain("cursor=new-page");
});

it("stops reads after logout and verifies the account before retrying an account read failure", async () => {
  h.request.mockResolvedValue(order());
  const view = renderHook(() => useCommerceOrder(id(1)), { wrapper }); await waitFor(() => expect(view.result.current.state.status).toBe("content"));
  h.status = "signed-out"; view.rerender(); expect(view.result.current.state.status).toBe("authentication-required");
  activity("background"); activity("active"); expect(h.request).toHaveBeenCalledTimes(1);
  h.status = "authenticated"; h.accountRead = "offline"; view.rerender(); act(() => view.result.current.retry());
  expect(h.verify).toHaveBeenCalledTimes(1); expect(h.request).toHaveBeenCalledTimes(1);
});

it("waits for the refreshed first page before allowing pagination with its new cursor", async () => {
  const fresh = deferred<ReturnType<typeof page>>();
  h.request.mockResolvedValueOnce(page([1], "old-page")).mockReturnValueOnce(fresh.promise);
  const view = renderHook(useCommerceOrders, { wrapper }); await waitFor(() => expect(view.result.current.state.status).toBe("content"));
  activity("background"); activity("active");
  act(() => view.result.current.loadMore()); expect(h.request).toHaveBeenCalledTimes(2);
  await act(async () => fresh.resolve(page([1], "fresh-page", "paid", "paid")));
  h.request.mockResolvedValueOnce(page([2])); act(() => view.result.current.loadMore());
  await waitFor(() => expect(content<CommerceOrderPage>(view.result.current.state).items).toHaveLength(2));
  expect(h.request.mock.calls[2][0]).toContain("cursor=fresh-page");
});

it("keeps the payment confirmation owner mounted while refreshing the same order after backgrounding", async () => {
  const fresh = deferred<ReturnType<typeof order>>(); let orderReads = 0, mounts = 0, unmounts = 0, paid = false;
  h.request.mockImplementation((path: string) => {
    if (path.endsWith("/payment")) return Promise.resolve({ order: { id: id(1), orderNo: "SYNTHETIC-1", status: paid ? "paid" : "pending_payment",
      paymentStatus: paid ? "paid" : "unpaid", totalMinor: 1400, currency: "CNY", paymentDueAt: null, paymentAnomaly: null },
    attempts: [], hasMoreAttempts: false, gateway: { configured: false, providers: [] } });
    if (path === `/api/orders/${id(1)}`) return ++orderReads === 1 ? Promise.resolve(order()) : fresh.promise;
    throw new Error(`Unexpected request: ${path}`);
  });
  function PaymentOwner() {
    const payment = useOrderPaymentStatus(id(1), h.binding);
    useLayoutEffect(() => { mounts++; return () => { unmounts++; }; }, []);
    return <span data-testid="payment">{payment.state.authority?.order.paymentStatus}</span>;
  }
  function Detail() {
    const read = useCommerceOrder(id(1));
    return read.state.status === "content" ? <><span data-testid="order">{read.state.data.status}</span><PaymentOwner /></> : null;
  }
  const view = render(<Detail />); await waitFor(() => expect(view.getByTestId("payment").textContent).toBe("unpaid"));
  activity("background"); expect(unmounts).toBe(0); paid = true; activity("active");
  await waitFor(() => expect(view.getByTestId("payment").textContent).toBe("paid"));
  expect(view.getByTestId("order").textContent).toBe("pending_payment"); expect(mounts).toBe(1); expect(unmounts).toBe(0);
  await act(async () => fresh.resolve(order(1, "paid", "paid")));
  expect(view.getByTestId("order").textContent).toBe("paid"); expect(mounts).toBe(1);
  expect(h.request.mock.calls.every(([, input]) => !input.method)).toBe(true);
});

it("preserves checkout address authority across activity changes and fences it after an account change", async () => {
  const old = deferred<{ items: unknown[]; item_limit: number }>(); h.request.mockReturnValueOnce(old.promise);
  const view = renderHook(useCommerceAddresses, { wrapper }), accept = view.result.current.acceptAuthoritative;
  const address = { id: id(5), recipient: "Synthetic", phone: "synthetic", province: "", city: "", district: "", detail: "", isDefault: true, createdAt: stamp, updatedAt: stamp };
  act(() => accept([address])); await act(async () => old.resolve({ items: [], item_limit: 20 })); expect(content(view.result.current.state)).toEqual([address]);
  activity("background"); activity("active"); expect(content(view.result.current.state)).toEqual([address]); expect(h.request).toHaveBeenCalledTimes(1);
  h.binding = "synthetic-commerce-session-account-B"; h.request.mockResolvedValueOnce({ items: [], item_limit: 20 }); view.rerender();
  await waitFor(() => expect(view.result.current.state.status).toBe("empty"));
  act(() => accept([address])); expect(view.result.current.state.status).toBe("empty");
});

it("keeps the checkout cart snapshot stable across focus changes", async () => {
  h.request.mockResolvedValue({ items: [], cart_version: "synthetic-cart-version", item_limit: 50 });
  const view = renderHook(useCommerceCart, { wrapper }); await waitFor(() => expect(view.result.current.state.status).toBe("empty"));
  h.focused = false; view.rerender(); h.focused = true; view.rerender();
  expect(view.result.current.state.status).toBe("empty"); expect(h.request).toHaveBeenCalledTimes(1);
});
