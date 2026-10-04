import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MerchantOrderManagementPage } from "../../src/app/components/MerchantOrderManagementPage";
import { PlatformOrderManagementPage } from "../../src/app/components/PlatformOrderManagementPage";
import type { ApiOrder, ApiOrderFulfillment } from "../../src/app/features/orders/types";

const api = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), update: vi.fn() }));
vi.mock("../../src/app/features/orders/api", () => ({
  listMerchantOrders: api.list, listAdminOrders: api.list,
  getMerchantOrder: api.detail, getAdminOrder: api.detail,
  updateMerchantOrder: api.update, updateAdminOrder: api.update,
}));
const store = { id: "store-one", name: "测试店铺", slug: "synthetic", store_type: "merchant" as const, status: "active" as const };
const created_at = "2026-10-04T00:00:00Z";
function order(id: string): ApiOrder {
  return { id, order_no: `OD-${id}`, status: "paid", payment_status: "paid", subtotal: 10, shipping_fee: 0, discount: 0, total: 10, currency: "CNY", created_at, order_items: [], admin_note: `note-${id}` };
}
function fulfillment(id: string): ApiOrderFulfillment {
  return { id, order_id: `order-${id}`, store_id: store.id, store_name: store.name, status: "paid", subtotal: 10, created_at, order_items: [], merchant_note: `note-${id}`, orders: { id: `order-${id}`, order_no: `OD-${id}`, user_id: "buyer", payment_status: "paid", created_at } };
}
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe.each(["merchant", "platform"] as const)("%s order write receipts", role => {
  function mount() {
    const read = role === "merchant" ? fulfillment : order;
    api.list.mockResolvedValue({ items: ["one", "two"].map(id => ({ ...read(id), order_no: `OD-${id}`, item_count: 1, fulfillment_count: 1, order_created_at: created_at })), next_cursor: null, has_more: false });
    api.detail.mockImplementation(async (id: string) => read(id));
    render(role === "merchant" ? <MerchantOrderManagementPage store={store} onBack={() => {}} /> : <PlatformOrderManagementPage onBack={() => {}} />);
  }
  async function open(id: string) {
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`OD-${id}`) }));
    await screen.findByDisplayValue(`note-${id}`);
  }

  it.each(["another-order", "same-order", "failed-other-order"])("discards an old write UI receipt after navigating to %s", async scenario => {
    const write = deferred(); api.update.mockReturnValue(write.promise);
    mount(); await open("one");
    fireEvent.click(screen.getByRole("button", { name: "开始生产" }));
    expect(api.update).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "返回订单列表" }));
    const nextId = scenario === "same-order" ? "one" : "two";
    await open(nextId);
    fireEvent.change(screen.getByDisplayValue(`note-${nextId}`), { target: { value: "new local note" } });
    await act(async () => { if (scenario === "failed-other-order") write.reject(Error("old write failed")); else write.resolve({}); });
    expect(screen.getByDisplayValue("new local note")).toBeInTheDocument();
    expect(screen.queryByText(/操作已提交|权威状态确认|old write failed/u)).toBeNull();
    expect(api.detail).toHaveBeenCalledTimes(2);
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it("still refreshes the same active order from the server after a successful write", async () => {
    const write = deferred(); api.update.mockReturnValue(write.promise);
    mount(); await open("one");
    fireEvent.click(screen.getByRole("button", { name: "开始生产" }));
    api.detail.mockResolvedValue(role === "merchant" ? { ...fulfillment("one"), status: "processing", merchant_note: "server confirmed" } : { ...order("one"), status: "processing", admin_note: "server confirmed" });
    await act(async () => write.resolve({}));
    expect(await screen.findByDisplayValue("server confirmed")).toBeInTheDocument();
    expect(screen.getByText(/权威状态确认/u)).toBeInTheDocument();
    expect(api.update).toHaveBeenCalledOnce();
    expect(api.detail).toHaveBeenCalledTimes(2);
  });
});
