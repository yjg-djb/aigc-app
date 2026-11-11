import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.hoisted(() => { Object.assign(globalThis, { require: () => 1, __DEV__: false }); });
import { afterSaleAvailable, cartReferenceTotal, orderStatusHint } from "../src/shared/commerce/commercePresentation.ts";
import { decodeCommerceCartItem, decodeCommerceOrderPage } from "../src/shared/commerce/commerceDecoder.ts";
import { createCommerceRepository } from "../src/shared/commerce/commerceRepository.ts";
import { isInternalTestBuild } from "../src/shared/config/mobileRuntime.ts";
import { ProblemReference } from "../src/shared/ui/ProblemReference.tsx";
afterEach(cleanup);

const stamp = "2026-10-27T10:00:00.000Z";
const line = (basePrice: number, quantity: number, currency = "CNY") => ({ id: `cart-${basePrice}`, productId: "p", variantId: null, quantity, customization: {},
  product: { id: "p", name: "滑雪服", coverUrl: null, basePrice, currency, priceVersion: "v1" }, createdAt: stamp, updatedAt: stamp });

it("G1 totals the listed prices in whole cents and gives up when a price or currency is missing", () => {
  expect(cartReferenceTotal([line(899, 2), line(0.1, 1), line(0.2, 1)])).toEqual({ amount: 1798.3, currency: "CNY" });
  expect(cartReferenceTotal([])).toBeNull();
  expect(cartReferenceTotal([line(899, 1), { ...line(10, 1), product: null }])).toBeNull();
  expect(cartReferenceTotal([line(899, 1), line(10, 1, "USD")])).toBeNull();
});

it("S1 reads a variant name when the server sends one and stays compatible without it", () => {
  const raw = { id: "c", product_id: "p", variant_id: "v", quantity: 1, customization: {}, created_at: stamp, updated_at: stamp,
    products: { id: "p", name: "极夜黑滑雪服", cover_url: null, base_price: 899, currency: "CNY", price_version: "v1", variant_name: "极夜黑 · S" } };
  expect(decodeCommerceCartItem(raw).product?.variantName).toBe("极夜黑 · S");
  expect(decodeCommerceCartItem({ ...raw, products: { ...raw.products, variant_name: undefined } }).product?.variantName).toBeNull();
});

it("E2 decodes account-wide counts only when the server sends them", () => {
  const page = { items: [], next_cursor: null, has_more: false };
  expect(decodeCommerceOrderPage(page)).toEqual({ items: [], nextCursor: null });
  const counts = { all: 5, pending_payment: 1, pending_shipment: 2, pending_receipt: 1, completed: 1 };
  expect(decodeCommerceOrderPage({ ...page, counts, filtered: true })).toEqual({ items: [], nextCursor: null, counts, filtered: true });
  expect(() => decodeCommerceOrderPage({ ...page, counts: { ...counts, completed: -1 } })).toThrow();
});

it("E2 asks the server for one bucket and keyword and never sends the all bucket", async () => {
  const paths: string[] = [];
  const client = { request: vi.fn(async (path: string) => { paths.push(path); return { items: [], next_cursor: null, has_more: false }; }) };
  const repository = createCommerceRepository(client as never, {});
  await repository.listOrderPage({ limit: 20, status: "pending_payment", query: "  雪峰 " });
  await repository.listOrderPage({ limit: 20, status: "all", query: "" });
  expect(paths).toEqual([`/api/orders?limit=20&status=pending_payment&q=${encodeURIComponent("雪峰").replace(/%20/gu, "+")}`, "/api/orders?limit=20"]);
});

it("G3 says what happens next under the order status and offers after-sales only once paid", () => {
  expect(orderStatusHint({ status: "pending_payment", paymentDueAt: "2026-10-27T14:00:00.000Z", updatedAt: stamp })).toMatch(/^请在 .+ 前支付，超时自动关闭$/u);
  expect(orderStatusHint({ status: "shipped", paymentDueAt: null, updatedAt: stamp })).toBe("收到商品后确认收货；发货 7 天后系统将自动确认。");
  expect(orderStatusHint({ status: "completed", paymentDueAt: null, updatedAt: stamp })).toMatch(/^更新于 /u);
  expect(afterSaleAvailable({ paymentStatus: "unpaid" })).toBe(false);
  expect(afterSaleAvailable({ paymentStatus: "failed" })).toBe(false);
  for (const status of ["paid", "refunding", "refunded"] as const) expect(afterSaleAvailable({ paymentStatus: status })).toBe(true);
});

it("G8 keeps support codes collapsed until asked for", () => {
  const view = render(<ProblemReference code="ORDER_READ_FAILED" traceId="trace-1" />);
  expect(view.queryByText(/ORDER_READ_FAILED/u)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "查看问题详情" }));
  expect(view.getByText("代码 ORDER_READ_FAILED · 问题编号 trace-1")).toBeDefined();
  view.unmount();
  expect(render(<ProblemReference />).container.textContent).toBe("");
});

it("G5 preserves diagnostics for legacy packages without explicit build purpose", () => {
  expect(isInternalTestBuild({ status: "configured", baseUrl: "https://staging.fcztcx.com/mobile-candidate/app-api", timeoutMs: 12000 })).toBe(true);
  expect(isInternalTestBuild({ status: "configured", baseUrl: "http://127.0.0.1:8787", timeoutMs: 12000 })).toBe(true);
  expect(isInternalTestBuild({ status: "configured", baseUrl: "https://api.ido.example", timeoutMs: 12000 })).toBe(true);
});
