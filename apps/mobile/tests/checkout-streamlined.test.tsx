import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { DirectCheckoutScreen } from "../src/features/commerce/DirectCheckoutScreen.tsx";
import { ConnectedCheckoutScreen } from "../src/features/commerce/ConnectedCheckoutScreen.tsx";
import type { CommerceAddress, CommerceCartSnapshot, CommerceCheckoutPreflight } from "../src/shared/commerce/commerceTypes.ts";
const h = vi.hoisted(() => ({ preflight: vi.fn(), recovery: vi.fn(), prepare: vi.fn(), commit: vi.fn(), listCart: vi.fn(), refresh: vi.fn(), getOrder: vi.fn(), consume: vi.fn(), cartRead: vi.fn(), currentCart: null as CommerceCartSnapshot | null, currentAddresses: null as readonly CommerceAddress[] | null }));
const address: CommerceAddress = { id: "address-A", recipient: "测试收件人", phone: "13800000000", province: "测试省", city: "测试市", district: "", detail: "测试地址", isDefault: true, createdAt: "2026-10-07", updatedAt: "2026-10-07" };
const cart: CommerceCartSnapshot = { version: "cart-v1", items: [{ id: "cart-line", productId: "product-A", variantId: null, quantity: 1, customization: {}, createdAt: "2026-10-07", updatedAt: "2026-10-07", product: { id: "product-A", name: "测试衬衫", coverUrl: null, basePrice: 1199, currency: "CNY", priceVersion: "price-v1" } }] };
const quote: CommerceCheckoutPreflight = { ready: true, checkedAt: "2026-10-07", cartVersion: "cart-v1", currency: "CNY", subtotal: 1199, shippingFee: 0, total: 1199,
  lines: [{ key: "line", productId: "product-A", variantId: null, status: "ready", code: null, message: null, quantity: 1, unitPrice: 1199, lineTotal: 1199, priceVersion: "price-v1", shippingFee: 0 }] };
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: "authenticated", sessionBinding: "synthetic-checkout-account-A", signIn: vi.fn() }) }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "unconfigured" } }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: {} }));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({ useCommerceCart: () => (h.cartRead(), { state: { status: "content", data: h.currentCart ?? cart }, retry: h.refresh }), useCommerceAddresses: () => ({ state: h.currentAddresses && h.currentAddresses.length === 0 ? { status: "empty" } : { status: "content", data: h.currentAddresses ?? [address] }, retry: h.refresh }) }));
vi.mock("../src/shared/commerce/commerceSessionRepository.ts", () => ({ createSessionBoundCommerceCheckoutRepository: () => ({ getOrder: h.getOrder, consumeOrderSubmissionIntent: h.consume, preflightWithMetadata: h.preflight, getCurrentOrderSubmissionIntent: h.recovery, listCartSnapshot: h.listCart, listAddresses: async () => h.currentAddresses ?? [address], prepareOrderSubmissionIntent: h.prepare, commitOrderSubmissionIntent: h.commit }) }));
vi.mock("../src/features/commerce/OrderPaymentStatusCard.tsx", () => ({ OrderPaymentStatusCard: ({ order, compact }: { order: { id: string }; compact: boolean }) => <div data-testid="cashier-payment" data-order={order.id} data-compact={compact}>支付宝支付</div> }));
vi.mock("../src/shared/ui/ConsumerSheet", () => ({ ConsumerSheet: () => null }));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: () => null }));
beforeEach(() => { vi.clearAllMocks(); h.currentCart = null; h.currentAddresses = null; h.recovery.mockResolvedValue(null); h.listCart.mockResolvedValue(cart);
  h.preflight.mockResolvedValue({ preflight: quote }); h.prepare.mockImplementation(async (_input, sessionBindingId, idempotencyKey) => ({ intent: { status: "prepared", sessionBindingId, idempotencyKey } }));
  h.commit.mockImplementation(() => new Promise(() => {})); });
afterEach(cleanup);
const page = () => render(<ConnectedCheckoutScreen onBack={vi.fn()} onMarket={vi.fn()} onOpenAddresses={vi.fn()} onOpenOrder={vi.fn()} />);
it("automatically quotes the default address and all current lines, then one submit creates one intent", async () => {
  const view = page(); await waitFor(() => expect(h.preflight).toHaveBeenCalledOnce());
  expect(h.preflight.mock.calls[0][0]).toMatchObject({ addressId: address.id, expectedCartVersion: "cart-v1", items: [{ productId: "product-A", expectedPriceVersion: "price-v1" }] });
  expect(h.prepare).not.toHaveBeenCalled(); expect(h.commit).not.toHaveBeenCalled();
  expect(view.queryByText("确认当前购物车")).toBeNull(); expect(view.queryByText("商品与价格已确认")).toBeNull();
  await waitFor(() => expect(view.getByRole("button", { name: "去支付" }).hasAttribute("disabled")).toBe(false));
  const submit = view.getByRole("button", { name: "去支付" }); fireEvent.click(submit); fireEvent.click(submit);
  await waitFor(() => expect(h.commit).toHaveBeenCalledOnce()); expect(h.prepare).toHaveBeenCalledOnce();
});
it("waits for recovery and blocked pricing never enables submission", async () => {
  let release!: (value: null) => void; h.recovery.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  h.preflight.mockResolvedValue({ preflight: { ...quote, ready: false, lines: [{ ...quote.lines[0], status: "blocked", message: "库存不足" }] } });
  const view = page(); expect(h.preflight).not.toHaveBeenCalled();
  await act(async () => { release(null); });
  await waitFor(() => expect(view.getByText("库存不足")).toBeDefined());
  expect(view.getByRole("button", { name: "去支付" }).hasAttribute("disabled")).toBe(true); expect(h.prepare).not.toHaveBeenCalled();
});
it("changed cart authority is re-read before any order write", async () => {
  h.listCart.mockResolvedValue({ ...cart, version: "cart-v2" }); const view = page();
  await waitFor(() => expect(view.getByRole("button", { name: "去支付" }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(view.getByRole("button", { name: "去支付" }));
  await waitFor(() => expect(h.refresh).toHaveBeenCalled()); expect(h.prepare).not.toHaveBeenCalled(); expect(h.commit).not.toHaveBeenCalled();
});

it("direct checkout ignores the cart, quotes just the selection, and opens the cashier after authoritative creation", async () => {
  const directQuote = { ...quote, cartVersion: null };
  h.preflight.mockResolvedValue({ preflight: directQuote });
  const order = { createdAt: "2026-10-07T00:00:00Z", updatedAt: "2026-10-07T00:00:00Z", fulfillments: [], id: "order-direct", number: "OD-direct", status: "pending_payment", paymentStatus: "unpaid", currency: "CNY", subtotal: 1199, shippingFee: 0, discount: 0, total: 1199, note: "", address,
    items: [{ productId: "product-A", variantId: null, quantity: 1, priceVersion: "price-v1", customization: {}, unitPrice: 1199, lineTotal: 1199 }] };
  h.commit.mockResolvedValue({ order }); h.getOrder.mockResolvedValue(order); h.consume.mockResolvedValue({});
  const onBack = vi.fn();
  const onOpenOrder = vi.fn();
  const view = render(<DirectCheckoutScreen purchase={{ productId: "product-A", variantId: null, quantity: 1, expectedPriceVersion: "price-v1", product: cart.items[0]!.product }} onBack={onBack} onOpenAddresses={vi.fn()} onOpenOrder={onOpenOrder} />);
  await waitFor(() => expect(view.getByRole("button", { name: "去支付" }).hasAttribute("disabled")).toBe(false));
  expect(h.preflight.mock.calls[0][0]).toMatchObject({ source: "direct", expectedCartVersion: null, items: [{ productId: "product-A", quantity: 1 }] });
  expect(h.prepare).not.toHaveBeenCalled(); expect(h.cartRead).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "去支付" }));
  await waitFor(() => expect(view.getByText("收银台")).toBeDefined());
  expect(view.getByTestId("cashier-payment").getAttribute("data-order")).toBe("order-direct");
  expect(view.getByTestId("cashier-payment").getAttribute("data-compact")).toBe("true");
  expect(h.listCart).not.toHaveBeenCalled(); expect(h.commit).toHaveBeenCalledOnce(); expect(h.getOrder).toHaveBeenCalledWith("order-direct");
  // Leaving the cashier goes to the unpaid order detail ("等待付款"), never popping back to Market/Cart.
  fireEvent.click(view.getByRole("button", { name: "返回" }));
  expect(onOpenOrder).toHaveBeenCalledWith("order-direct");
  expect(onBack).not.toHaveBeenCalled();
});
it("direct and cart checkout cannot recover each other's submission", async () => {
  const view = page(); await waitFor(() => expect(h.recovery).toHaveBeenCalledOnce());
  const cartRecovery = h.recovery.mock.calls[0][0]; view.unmount(); h.recovery.mockClear();
  h.preflight.mockResolvedValue({ preflight: { ...quote, cartVersion: null } });
  render(<DirectCheckoutScreen purchase={{ productId: "product-A", variantId: null, quantity: 1, expectedPriceVersion: "price-v1", product: cart.items[0]!.product }} onBack={vi.fn()} onOpenAddresses={vi.fn()} onOpenOrder={vi.fn()} />);
  await waitFor(() => expect(h.recovery).toHaveBeenCalledOnce());
  expect(h.recovery.mock.calls[0][0]).not.toBe(cartRecovery);
});

it("legacy direct checkout rejection is recoverable without pretending an order was submitted", async () => {
  h.preflight.mockRejectedValueOnce(new MobileApiError({ kind: "server", status: 400, code: "INVALID_RESOURCE_ID", message: "购物车版本标识无效", requestId: "server-checkout-123", traceId: "mobile-checkout-123" }));
  h.preflight.mockResolvedValue({ preflight: { ...quote, cartVersion: null } });
  const view = render(<DirectCheckoutScreen purchase={{ productId: "product-A", variantId: null, quantity: 1, expectedPriceVersion: "price-v1", product: cart.items[0]!.product }} onBack={vi.fn()} onOpenAddresses={vi.fn()} onOpenOrder={vi.fn()} />);
  await waitFor(() => expect(view.getByText("暂时无法结算")).toBeDefined());
  expect(view.queryByText("当前结果未确认")).toBeNull();
  expect(view.queryByText("正在核对金额")).toBeNull();
  expect(view.queryByText(/购物车版本标识无效/)).toBeNull();
  expect(view.queryByText(/server-checkout-123/)).toBeNull();
  expect(h.prepare).not.toHaveBeenCalled(); expect(h.commit).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "查看问题详情" }));
  expect(view.getByText(/server-checkout-123/)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "重新核对" }));
  await waitFor(() => expect(view.getByRole("button", { name: "去支付" }).hasAttribute("disabled")).toBe(false));
  expect(h.preflight).toHaveBeenCalledTimes(2); expect(h.listCart).not.toHaveBeenCalled();
  expect(h.prepare).not.toHaveBeenCalled(); expect(h.commit).not.toHaveBeenCalled();
});
it("a read-only quote timeout says pricing failed and retry only repeats the read", async () => {
  h.preflight.mockRejectedValueOnce(new MobileApiError({ kind: "timeout", code: "REQUEST_TIMEOUT", message: "request timed out" }));
  const view = page(); await waitFor(() => expect(view.getByText("金额核对失败")).toBeDefined());
  expect(view.queryByText("正在核对金额")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "重新核对" }));
  await waitFor(() => expect(view.getByRole("button", { name: "去支付" }).hasAttribute("disabled")).toBe(false));
  expect(h.prepare).not.toHaveBeenCalled(); expect(h.commit).not.toHaveBeenCalled();
});
it("an unconfirmed order submission retains its key and offers confirmation instead of a fresh purchase", async () => {
  h.commit.mockRejectedValueOnce(new MobileApiError({ kind: "timeout", code: "REQUEST_TIMEOUT", message: "request timed out" }));
  const view = page();
  await waitFor(() => expect(view.getByRole("button", { name: "去支付" }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(view.getByRole("button", { name: "去支付" }));
  await waitFor(() => expect(view.getByText("正在确认订单结果")).toBeDefined());
  expect(view.getByRole("button", { name: "去支付" }).hasAttribute("disabled")).toBe(true);
  const firstKey = h.commit.mock.calls[0][0];
  fireEvent.click(view.getByRole("button", { name: "继续确认订单" }));
  await waitFor(() => expect(h.commit).toHaveBeenCalledTimes(2));
  expect(h.commit.mock.calls[1][0]).toBe(firstKey);
  expect(h.preflight).toHaveBeenCalledOnce();
});
it("quotes only the selected subset of cart items when selectedItemIds is passed", async () => {
  const twoItemCart: CommerceCartSnapshot = {
    version: "cart-v1",
    items: [
      cart.items[0]!,
      { id: "cart-line-B", productId: "product-B", variantId: null, quantity: 2, customization: {}, createdAt: "2026-10-07", updatedAt: "2026-10-07", product: { id: "product-B", name: "雪峰白外套", coverUrl: null, basePrice: 899, currency: "CNY", priceVersion: "price-v2" } },
    ],
  };
  h.currentCart = twoItemCart;
  h.listCart.mockResolvedValue(twoItemCart);
  const view = render(<ConnectedCheckoutScreen selectedItemIds={["cart-line"]} onBack={vi.fn()} onMarket={vi.fn()} onOpenAddresses={vi.fn()} onOpenOrder={vi.fn()} />);
  await waitFor(() => expect(h.preflight).toHaveBeenCalledOnce());
  expect(h.preflight.mock.calls[0][0].items).toHaveLength(1);
  expect(h.preflight.mock.calls[0][0].items[0]).toMatchObject({ productId: "product-A" });
  expect(view.queryByText("雪峰白外套")).toBeNull();
});
it("keeps checkout products visible with an inline add-address prompt when no address exists", async () => {
  h.currentAddresses = [];
  const onOpenAddresses = vi.fn();
  const view = render(<ConnectedCheckoutScreen onBack={vi.fn()} onMarket={vi.fn()} onOpenAddresses={onOpenAddresses} onOpenOrder={vi.fn()} />);
  expect(view.getByText("测试衬衫")).toBeDefined();
  await waitFor(() => expect(view.getByRole("button", { name: "添加收货地址" }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(view.getByRole("button", { name: "添加收货地址" }));
  expect(onOpenAddresses).toHaveBeenCalledOnce();
  expect(view.getByRole("button", { name: "请先添加收货地址" }).hasAttribute("disabled")).toBe(true);
});

it("recovers a committed partial-checkout order after lost response even when selected items are already gone from cart (#20)", async () => {
  const remainingCart: CommerceCartSnapshot = {
    version: "cart-v2",
    items: [
      { id: "cart-line-B", productId: "product-B", variantId: null, quantity: 1, customization: {}, createdAt: "2026-10-07", updatedAt: "2026-10-07", product: { id: "product-B", name: "未选商品B", coverUrl: null, basePrice: 299, currency: "CNY", priceVersion: "price-v2" } },
    ],
  };
  const recoveredOrder = {
    createdAt: "2026-10-07T00:00:00Z", updatedAt: "2026-10-07T00:00:00Z", fulfillments: [],
    id: "order-partial-recovered", number: "OD-partial-1", status: "pending_payment", paymentStatus: "unpaid",
    currency: "CNY", subtotal: 1199, shippingFee: 0, discount: 0, total: 1199, note: "", address,
    items: [{ productId: "product-A", variantId: null, quantity: 1, priceVersion: "price-v1", customization: {}, unitPrice: 1199, lineTotal: 1199 }],
  };
  h.currentCart = remainingCart;
  h.listCart.mockResolvedValue(remainingCart);
  h.recovery.mockResolvedValue({
    idempotencyKey: "99000000-0000-4000-8000-000000000020",
    sessionBindingId: "synthetic-checkout-account-A",
    status: "resolved",
    orderId: recoveredOrder.id,
    failureCode: null,
    expiresAt: "2026-10-08T00:00:00Z",
    checkout: null,
  });
  h.commit.mockResolvedValue({ order: recoveredOrder });
  h.getOrder.mockResolvedValue(recoveredOrder);
  h.consume.mockResolvedValue({});

  const view = render(<ConnectedCheckoutScreen selectedItemIds={["cart-line-already-ordered"]} onBack={vi.fn()} onMarket={vi.fn()} onOpenAddresses={vi.fn()} onOpenOrder={vi.fn()} />);
  await waitFor(() => expect(view.getByText("收银台")).toBeDefined());
  expect(view.getByTestId("cashier-payment").getAttribute("data-order")).toBe("order-partial-recovered");
  expect(view.queryByText("已选商品已不在购物车")).toBeNull();
});
