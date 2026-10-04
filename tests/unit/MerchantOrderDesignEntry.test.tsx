import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ApiOrderFulfillment } from "../../src/app/features/orders/types";
import { MerchantOrderManagementPage } from "../../src/app/components/MerchantOrderManagementPage";

const h = vi.hoisted(() => ({ selected: null as ApiOrderFulfillment | null }));
vi.mock("../../src/app/features/orders/useMerchantOrderConnection", () => {
  const idle = { busy: false, intent: null, notice: "" };
  return { useMerchantOrderConnection: () => ({ revision: 0, connection: { id: 1, api: { list: vi.fn(), read: vi.fn() }, actions: { subscribe: () => () => {}, getSnapshot: () => idle } } }) };
});
vi.mock("../../src/app/features/orders/useOrderQueue", () => ({ useOrderQueue: () => ({ selected: h.selected, items: [], close: vi.fn() }) }));
vi.mock("../../src/app/features/orders/MerchantDesignDownload", () => ({ MerchantDesignDownload: ({ eligible }: { eligible: boolean }) => <button disabled={!eligible}>生产图测试入口</button> }));
const store = { id: "store-1", name: "测试店铺", slug: "synthetic", store_type: "merchant" as const, status: "active" as const };
beforeEach(() => {
  h.selected = { id: "fulfillment-1", store_id: store.id, store_name: store.name, order_id: "order-1", status: "paid", subtotal: 10, created_at: "2026-09-20T00:00:00Z",
    orders: { id: "order-1", order_no: "OD-SYNTHETIC", user_id: "buyer", payment_status: "paid", created_at: "2026-09-20T00:00:00Z" },
    order_items: [{ id: "item-1", store_id: store.id, fulfillment_id: "fulfillment-1", product_name: "定制外套", unit_price: 10, quantity: 1, line_total: 10, customization: { designer_purchase: { designVersionId: "version-1" } } }] };
});
afterEach(cleanup);
it("offers the production image for a paid custom item in the current store", () => {
  render(<MerchantOrderManagementPage store={store} onBack={() => {}} />);
  expect((screen.getByRole("button", { name: "生产图测试入口" }) as HTMLButtonElement).disabled).toBe(false);
});
it.each(["unpaid", "refunded", "foreign-store", "foreign-item", "foreign-fulfillment"])("blocks the design entry for %s", reason => {
  if (reason === "unpaid") h.selected!.orders!.payment_status = "unpaid";
  if (reason === "refunded") h.selected!.status = "refunded";
  if (reason === "foreign-store") h.selected!.store_id = "other-store";
  if (reason === "foreign-item") h.selected!.order_items![0]!.store_id = "other-store";
  if (reason === "foreign-fulfillment") h.selected!.order_items![0]!.fulfillment_id = "other-fulfillment";
  render(<MerchantOrderManagementPage store={store} onBack={() => {}} />);
  expect((screen.getByRole("button", { name: "生产图测试入口" }) as HTMLButtonElement).disabled).toBe(true);
});
it("does not offer a design download for ordinary merchandise", () => {
  h.selected!.order_items![0]!.customization = {};
  render(<MerchantOrderManagementPage store={store} onBack={() => {}} />);
  expect(screen.queryByRole("button", { name: "生产图测试入口" })).toBeNull();
});
