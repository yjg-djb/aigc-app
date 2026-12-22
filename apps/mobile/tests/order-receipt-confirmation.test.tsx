import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient.ts";
import type { CommerceOrder } from "../src/shared/commerce/commerceTypes.ts";

const h = vi.hoisted(() => ({ requestWithMetadata: vi.fn(), binding: "synthetic-commerce-session-account-A", retry: vi.fn(), order: null as unknown }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { request: vi.fn(), requestWithMetadata: h.requestWithMetadata } }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: "authenticated", operation: null,
  sessionBinding: h.binding, accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } }, verify: vi.fn(), signIn: vi.fn() }) }));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({ useCommerceOrder: () => ({ state: { status: "content", data: h.order }, retry: h.retry }) }));
vi.mock("../src/features/commerce/OrderPaymentStatusCard.tsx", () => ({ OrderPaymentStatusCard: () => null }));
vi.mock("../src/shared/ui/AppModal", async original => ({ ...await original<object>(), AppModal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => visible ? <section role="dialog">{children}</section> : null }));

import { useReceiptConfirmation } from "../src/features/commerce/useReceiptConfirmation.ts";
import { useOrderCancel } from "../src/features/commerce/useOrderCancel.ts";
import { OrderDetailScreen } from "../src/features/commerce/OrderDetailScreen.tsx";
import { createCommerceRepository } from "../src/shared/commerce/commerceRepository.ts";

const fulfillmentId = "81000000-0000-4000-8000-000000000001", orderId = "80000000-0000-4000-8000-000000000001";
const stamp = "2026-10-14T08:00:00.000Z";
function fulfillment(status: string) {
  return { id: fulfillmentId, orderId, storeId: "82000000-0000-4000-8000-000000000001", storeName: "收货测试店", status, subtotal: 20,
    trackingCarrier: "SF", trackingNumber: "SF1234567", processingAt: stamp, shippedAt: stamp, completedAt: null, updatedAt: stamp };
}
function receiptResponse(options: MobileApiRequestOptions, replayed = false, status = "completed") {
  return { data: { id: fulfillmentId, status }, status: 200, clientRequestId: "test", requestId: "test", traceId: "trace-receipt",
    idempotencyKey: options.idempotencyKey ?? null, idempotencyReplayed: replayed };
}

beforeEach(() => { h.requestWithMetadata.mockReset(); h.retry.mockReset(); h.binding = "synthetic-commerce-session-account-A"; });
afterEach(() => { cleanup(); });

describe("buyer receipt confirmation", () => {
  it("posts the fulfilment receipt with a verified idempotency receipt and rejects a mismatched one", async () => {
    const client = { request: vi.fn(), requestWithMetadata: vi.fn(async (_path: string, options: MobileApiRequestOptions) => receiptResponse(options)) };
    const repository = createCommerceRepository(client as never);
    const key = "83000000-0000-4000-8000-000000000001";
    await expect(repository.confirmReceipt(fulfillmentId, key)).resolves.toEqual({ replayed: false });
    const [path, options] = client.requestWithMetadata.mock.calls[0]!;
    expect(path).toBe(`/api/order-fulfillments/${fulfillmentId}/receipt-confirmation`);
    expect(options).toMatchObject({ method: "POST", auth: "required", idempotencyKey: key, body: { idempotency_key: key } });
    client.requestWithMetadata.mockImplementationOnce(async (_path, options) => ({ ...receiptResponse(options), idempotencyKey: "83000000-0000-4000-8000-000000000009" }));
    await expect(repository.confirmReceipt(fulfillmentId, key)).rejects.toMatchObject({ code: "COMMERCE_IDEMPOTENCY_RECEIPT_INVALID" });
    client.requestWithMetadata.mockImplementationOnce(async (_path, options) => receiptResponse(options, false, "shipped"));
    await expect(repository.confirmReceipt(fulfillmentId, key)).rejects.toThrow(); // Server must report the completed fulfilment.
  });

  it("retries an unknown outcome with the same key, re-reads after success, and re-reads after a state conflict", async () => {
    const reread = vi.fn();
    h.requestWithMetadata.mockRejectedValueOnce(new MobileApiError({ kind: "network", code: "NETWORK_UNAVAILABLE", message: "网络中断" }))
      .mockImplementationOnce(async (_path: string, options: MobileApiRequestOptions) => receiptResponse(options, true));
    const view = renderHook(() => useReceiptConfirmation(reread));
    await act(async () => { await view.result.current.confirm(fulfillmentId); });
    expect(view.result.current.state).toMatchObject({ status: "failed", fulfillmentId, message: "网络中断" });
    expect(reread).not.toHaveBeenCalled();
    await act(async () => { await view.result.current.confirm(fulfillmentId); });
    const keys = h.requestWithMetadata.mock.calls.map(call => (call[1] as MobileApiRequestOptions).idempotencyKey);
    expect(keys[0]).toBe(keys[1]); // Same receipt, no second write.
    expect(view.result.current.state).toEqual({ status: "idle" });
    expect(reread).toHaveBeenCalledOnce();
    h.requestWithMetadata.mockRejectedValueOnce(new MobileApiError({ kind: "http", code: "ORDER_RECEIPT_STATE_CONFLICT", message: "该订单已确认收货", status: 409 }));
    await act(async () => { await view.result.current.confirm(fulfillmentId); });
    expect(reread).toHaveBeenCalledTimes(2); // Completed elsewhere: show the server state.
  });

  it("offers receipt confirmation only for shipped fulfilments and confirms through the sheet", async () => {
    h.order = { id: orderId, number: "SYNTHETIC-1", status: "shipped", paymentStatus: "paid", subtotal: 20, shippingFee: 0, discount: 0, total: 20, currency: "CNY",
      addresses: null, items: [], fulfillments: [fulfillment("shipped")], trackingCarrier: null, trackingNumber: null, createdAt: stamp, updatedAt: stamp,
      paidAt: stamp, processingAt: stamp, shippedAt: stamp, completedAt: null, cancelledAt: null, refundedAt: null, paymentDueAt: null, expiredAt: null } as unknown as CommerceOrder;
    h.requestWithMetadata.mockImplementation(async (_path: string, options: MobileApiRequestOptions) => receiptResponse(options));
    render(<OrderDetailScreen orderId={orderId} onAfterSales={vi.fn()} onBack={vi.fn()} />);
    // Shown under the shipped status and beside the receipt action.
    expect(screen.getAllByText("收到商品后确认收货；发货 7 天后系统将自动确认。")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "确认收货，收货测试店" }));
    expect(h.requestWithMetadata).not.toHaveBeenCalled(); // Opening the sheet writes nothing.
    const sheetButtons = screen.getAllByRole("button", { name: "确认收货" });
    fireEvent.click(sheetButtons.at(-1)!);
    await waitFor(() => expect(h.retry).toHaveBeenCalledOnce());
    expect(h.requestWithMetadata).toHaveBeenCalledOnce();
    cleanup();
    h.order = { ...(h.order as object), status: "completed", fulfillments: [fulfillment("completed")] };
    render(<OrderDetailScreen orderId={orderId} onAfterSales={vi.fn()} onBack={vi.fn()} />);
    expect(screen.queryByText("收到商品后确认收货；发货 7 天后系统将自动确认。")).toBeNull();
  });
});

function cancelledOrderPayload() {
  return {
    id: orderId,
    order_no: "SYNTHETIC-CANCEL-1",
    status: "cancelled",
    payment_status: "unpaid",
    subtotal: 20,
    shipping_fee: 0,
    discount: 0,
    total: 20,
    currency: "CNY",
    addresses: null,
    order_items: [],
    order_fulfillments: [
      { id: fulfillmentId, order_id: orderId, store_id: "82000000-0000-4000-8000-000000000001", store_name: "收货测试店", status: "cancelled", subtotal: 20, created_at: stamp, updated_at: stamp },
    ],
    created_at: stamp,
    updated_at: stamp,
    cancelled_at: stamp,
  };
}

function cancelResponse(options: MobileApiRequestOptions, replayed = false) {
  return {
    data: cancelledOrderPayload(),
    status: 200,
    clientRequestId: "test",
    requestId: "test",
    traceId: "trace-cancel",
    idempotencyKey: options.idempotencyKey ?? null,
    idempotencyReplayed: replayed,
  };
}

describe("buyer unpaid order cancellation", () => {
  it("posts order cancel with a verified idempotency receipt and rejects mismatched receipts", async () => {
    const client = { request: vi.fn(), requestWithMetadata: vi.fn(async (_path: string, options: MobileApiRequestOptions) => cancelResponse(options)) };
    const repository = createCommerceRepository(client as never);
    const key = "84000000-0000-4000-8000-000000000001";
    const result = await repository.cancelOrder(orderId, key, "不想买了");
    expect(result.replayed).toBe(false);
    expect(result.order.status).toBe("cancelled");
    const [path, options] = client.requestWithMetadata.mock.calls[0]!;
    expect(path).toBe(`/api/orders/${orderId}/cancel`);
    expect(options).toMatchObject({ method: "POST", auth: "required", idempotencyKey: key, body: { idempotency_key: key, reason: "不想买了" } });
    client.requestWithMetadata.mockImplementationOnce(async (_path, opts) => ({ ...cancelResponse(opts), idempotencyKey: "84000000-0000-4000-8000-000000000009" }));
    await expect(repository.cancelOrder(orderId, key)).rejects.toMatchObject({ code: "COMMERCE_IDEMPOTENCY_RECEIPT_INVALID" });
  });

  it("retries cancel with the same deterministic key, re-reads on success and on 409 conflict", async () => {
    const reread = vi.fn();
    h.requestWithMetadata
      .mockRejectedValueOnce(new MobileApiError({ kind: "network", code: "NETWORK_UNAVAILABLE", message: "网络中断" }))
      .mockImplementationOnce(async (_path: string, options: MobileApiRequestOptions) => cancelResponse(options, true));
    const view = renderHook(() => useOrderCancel(reread));
    await act(async () => { await view.result.current.cancel(orderId); });
    expect(view.result.current.state).toMatchObject({ status: "failed", orderId, message: "网络中断" });
    expect(reread).not.toHaveBeenCalled();
    await act(async () => { await view.result.current.cancel(orderId); });
    const keys = h.requestWithMetadata.mock.calls.map(call => (call[1] as MobileApiRequestOptions).idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(view.result.current.state).toEqual({ status: "idle" });
    expect(reread).toHaveBeenCalledOnce();
    h.requestWithMetadata.mockRejectedValueOnce(new MobileApiError({ kind: "http", code: "ORDER_CANCEL_PAYMENT_IN_PROGRESS", message: "已有未确认或已完成的支付记录", status: 409 }));
    await act(async () => { await view.result.current.cancel(orderId); });
    expect(reread).toHaveBeenCalledTimes(2);
  });

  it("renders cancel button only for unpaid pending_payment orders and confirms through ConsumerSheet", async () => {
    h.order = {
      id: orderId, number: "SYNTHETIC-UNPAID-1", status: "pending_payment", paymentStatus: "unpaid",
      subtotal: 20, shippingFee: 0, discount: 0, total: 20, currency: "CNY",
      address: null, items: [], fulfillments: [fulfillment("pending_payment")],
      trackingCarrier: null, trackingNumber: null, createdAt: stamp, updatedAt: stamp,
      paidAt: null, processingAt: null, shippedAt: null, completedAt: null, cancelledAt: null, refundedAt: null, paymentDueAt: stamp, expiredAt: null,
    } as unknown as CommerceOrder;
    h.requestWithMetadata.mockImplementation(async (_path: string, options: MobileApiRequestOptions) => cancelResponse(options));
    render(<OrderDetailScreen orderId={orderId} onAfterSales={vi.fn()} onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "取消订单" }));
    expect(h.requestWithMetadata).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "确认取消订单" }));
    await waitFor(() => expect(h.retry).toHaveBeenCalledOnce());
    expect(h.requestWithMetadata).toHaveBeenCalledOnce();
    cleanup();
    h.order = { ...(h.order as object), status: "paid", paymentStatus: "paid", fulfillments: [fulfillment("paid")] };
    render(<OrderDetailScreen orderId={orderId} onAfterSales={vi.fn()} onBack={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "取消订单" })).toBeNull();
  });
});

describe("order detail payment labels and store grouping", () => {
  it.each([
    ["pending_payment", "unpaid", "需付款", null],
    ["cancelled", "unpaid", "应付金额", null],
    ["cancelled", "failed", "应付金额", null],
    ["paid", "paid", "实付款", "支付宝"],
    ["refunded", "refunded", "实付款", "支付宝"],
  ])("shows %s / %s using the recorded payment status", (status, paymentStatus, amount, method) => {
    h.order = { id: orderId, number: "TEST", status, paymentStatus, items: [], fulfillments: [], currency: "CNY",
      subtotal: 20, shippingFee: 0, discount: 0, total: 20, createdAt: stamp, updatedAt: stamp };
    render(<OrderDetailScreen orderId={orderId} onAfterSales={vi.fn()} onBack={vi.fn()} />);
    expect(screen.getAllByText(amount)).toHaveLength(2);
    if (method) {
      expect(screen.getByText("支付方式").parentElement?.textContent).toContain(method);
    } else {
      expect(screen.queryByText("支付方式")).toBeNull();
    }
    expect(screen.queryByText(/展开更多信息|收起更多信息/u)).toBeNull();
  });

  it("groups by fulfillment, falls back to store, and keeps unassigned items separate", () => {
    const a = fulfillment("processing"), b = { ...a, id: "fulfillment-b", storeId: "store-b", storeName: "第二家店", status: "paid" };
    const items = [
      { id: "1", fulfillmentId: a.id, storeId: b.storeId, productName: "甲商品" },
      { id: "2", fulfillmentId: null, storeId: b.storeId, productName: "乙商品" },
      { id: "3", fulfillmentId: "old-id", storeId: null, productName: "旧商品" },
    ].map(item => ({ ...item, lineTotal: 10, quantity: 1 }));
    h.order = { id: orderId, number: "TEST", status: "paid", paymentStatus: "paid", items, fulfillments: [a,b],
      currency: "CNY", subtotal: 30, shippingFee: 0, discount: 0, total: 30, createdAt: stamp, updatedAt: stamp };
    render(<OrderDetailScreen orderId={orderId} onAfterSales={vi.fn()} onBack={vi.fn()} />);
    for (const [product, store, state, other] of [
      ["甲商品", "收货测试店", "制作中", "乙商品"],
      ["乙商品", "第二家店", "已支付", "旧商品"],
      ["旧商品", "商品明细", "已支付", "甲商品"],
    ] as const) {
      const productList = screen.getByText(product).parentElement?.parentElement?.parentElement;
      const group = productList?.parentElement;
      expect(group?.textContent).toContain(store);
      expect(group?.textContent).toContain(state);
      expect(group?.textContent).not.toContain(other);
    }
  });

  it("places refresh and contact in the header and hides the footer completely when no actions apply", () => {
    const onContact = vi.fn();
    h.order = {
      id: orderId, number: "SYNTHETIC-CLOSED-1", status: "cancelled", paymentStatus: "unpaid",
      subtotal: 20, shippingFee: 0, discount: 0, total: 20, currency: "CNY",
      address: null, items: [], fulfillments: [],
      trackingCarrier: null, trackingNumber: null, createdAt: stamp, updatedAt: stamp,
      paidAt: null, processingAt: null, shippedAt: null, completedAt: null, cancelledAt: stamp, refundedAt: null, paymentDueAt: null, expiredAt: null,
    } as unknown as CommerceOrder;
    const closedView = render(<OrderDetailScreen orderId={orderId} onAfterSales={vi.fn()} onContact={onContact} onBack={vi.fn()} />);
    const closedScreen = closedView.container.firstElementChild!;
    const closedHeader = closedScreen.children[0]!;
    const closedBody = closedScreen.children[1]!;
    // Header contains icon-only 联系商家 and 刷新订单 buttons (no visible text labels); closed unpaid order renders zero footer bar.
    expect(closedHeader.textContent).toContain("订单详情");
    expect(closedHeader.textContent).not.toContain("客服");
    expect(closedHeader.textContent).not.toContain("刷新");
    expect(closedBody.children).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "取消订单" })).toBeNull();
    expect(screen.queryByRole("button", { name: "去支付" })).toBeNull();
    expect(screen.queryByRole("button", { name: "申请售后" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "刷新订单" }));
    expect(h.retry).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "联系商家" }));
    expect(onContact).toHaveBeenCalledOnce();

    cleanup();
    h.order = { ...(h.order as object), status: "paid", paymentStatus: "paid" };
    const paidView = render(<OrderDetailScreen orderId={orderId} onAfterSales={vi.fn()} onBack={vi.fn()} />);
    const paidScreen = paidView.container.firstElementChild!;
    const paidHeader = paidScreen.children[0]!;
    const paidBody = paidScreen.children[1]!;
    expect(screen.queryByRole("button", { name: "联系商家" })).toBeNull();
    expect(screen.getByRole("button", { name: "刷新订单" })).toBeDefined();
    expect(paidHeader.textContent).not.toContain("刷新");
    expect(paidBody.children).toHaveLength(2);
    const footer = paidBody.children[1]!;
    expect(footer.textContent).toContain("申请售后");
    expect(footer.textContent).not.toContain("刷新");
    expect(footer.textContent).not.toContain("客服");
  });
});
