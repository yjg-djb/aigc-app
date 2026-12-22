import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { candidate } from "../config/alipay-main-candidate.cjs";
import { AlipayCandidateSessionProvider } from "../src/platform/payments/AlipayCandidateSessionProvider.tsx";
import { OrderPaymentStatusCard } from "../src/features/commerce/OrderPaymentStatusCard.tsx";
import type { CommerceOrder } from "../src/shared/commerce/commerceTypes.ts";
import { createAlipayAppOrderSigner } from "../../../server/integrations/alipay-app-order.ts";
import { alipayInput, alipayOptions } from "../../../tests/fixtures/alipay-app.ts";

const h = vi.hoisted(() => ({ binding: "synthetic-main-alipay-account-A", request: vi.fn(), write: vi.fn(), pay: vi.fn(), privacy: vi.fn() }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { request: h.request, requestWithMetadata: h.write } }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://staging.fcztcx.com/mobile-candidate/app-api" } }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: "authenticated", operation: null,
  sessionBinding: h.binding, accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } } }) }));
vi.mock("../src/platform/payments/mainAlipayBridge.ts", () => ({ mainAlipayBridge: { pay: h.pay, configuration: () => ({
  candidateId: "alipay-ios-internal-20261206-v1", bundleId: "com.fcztcx.mobile", paymentScheme: "fcztcx-alipay-pay", expiresAt: "2026-12-13T03:00:00.000Z" }) } }));
vi.mock("../src/platform/payments/alipayPrivacy.ts", () => ({ openAlipayPrivacy: h.privacy }));
vi.mock("react-native", async original => { const native = await original<{ Platform: object }>(); return { ...native, Platform: { ...native.Platform, OS: "ios" } }; });

const now = Date.parse("2026-12-07T12:00:00Z"), iso = new Date(now).toISOString();
const input = { ...alipayInput(), expiresAt: new Date(now + 600000).toISOString() };
const order: CommerceOrder = { id: input.orderId, number: input.orderNo, status: "pending_payment", paymentStatus: "unpaid",
  total: 12.34, subtotal: 12.34, shippingFee: 0, discount: 0, currency: "CNY", note: "", address: null, items: [], fulfillments: [],
  trackingCarrier: null, trackingNumber: null, createdAt: iso, updatedAt: iso, paidAt: null, processingAt: null, shippedAt: null,
  completedAt: null, cancelledAt: null, refundedAt: null, expiredAt: null, paymentDueAt: input.expiresAt };
function page(compact = false, onRefreshOrder = () => undefined) { return <AlipayCandidateSessionProvider key={h.binding} binding={h.binding}><OrderPaymentStatusCard compact={compact} order={order} onRefreshOrder={onRefreshOrder} /></AlipayCandidateSessionProvider>; }
function setup() {
  const prepared = { current: createAlipayAppOrderSigner({ ...alipayOptions(), ...candidate.alipay, now: () => now }).prepareIntent(input, "Synthetic physical item") };
  let hasAttempt = false, refreshes = 0;
  const attempt = () => ({ id: input.localPaymentId, orderId: input.orderId, provider: "alipay", providerPaymentId: prepared.current.reference.providerPaymentId,
    amountMinor: input.amountMinor, currency: "CNY", status: "pending", failureCode: null, providerExpiresAt: prepared.current.effectiveExpiresAt, createdAt: iso, updatedAt: iso });
  const authority = () => ({ order: { id: order.id, orderNo: order.number, status: "pending_payment", paymentStatus: "unpaid", totalMinor: input.amountMinor,
    currency: "CNY", paymentDueAt: input.expiresAt, paymentAnomaly: null }, attempts: hasAttempt ? [attempt()] : [], hasMoreAttempts: false,
    gateway: { configured: true, providers: ["alipay"] } });
  h.request.mockImplementation(async (path: string, options: { expectedSessionBinding: string }) => {
    expect(options.expectedSessionBinding).toBe(h.binding);
    if (path.endsWith("/alipay-app-action")) return { status: "ready", action: { version: 1, type: "alipay_app", localPaymentId: input.localPaymentId,
      orderId: input.orderId, idempotencyKey: prepared.current.request.idempotencyKey, providerPaymentId: prepared.current.reference.providerPaymentId,
      issuedAt: prepared.current.signedAt, expiresAt: prepared.current.effectiveExpiresAt, parameters: { orderString: prepared.current.orderString } } };
    if (path.includes("/by-idempotency/")) return attempt();
    if (path.endsWith("/payment/refresh")) refreshes++;
    return authority();
  });
  h.write.mockImplementation(async (_path: string, options: { idempotencyKey: string; expectedSessionBinding: string }) => {
    expect(options.expectedSessionBinding).toBe(h.binding);
    prepared.current = createAlipayAppOrderSigner({ ...alipayOptions(), ...candidate.alipay, now: () => now }).prepareIntent({ ...input, idempotencyKey: options.idempotencyKey }, "Synthetic physical item");
    hasAttempt = true;
    return { data: authority(), status: 201, idempotencyKey: options.idempotencyKey, idempotencyReplayed: false, traceId: "synthetic" };
  });
  return { refreshes: () => refreshes };
}
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); h.binding = "synthetic-main-alipay-account-A"; vi.clearAllMocks(); h.privacy.mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("existing order button requires consent, launches once, and cancellation re-reads without fabricating paid", async () => {
  const state = setup(); let returnFromWallet!: (result: unknown) => void;
  h.pay.mockImplementation(() => new Promise(resolve => { returnFromWallet = resolve; }));
  render(page());
  const pay = screen.getByRole("button", { name: "支付宝支付" }) as HTMLButtonElement;
  await waitFor(() => expect(screen.getByText("尚未支付")).toBeTruthy());
  expect(pay.disabled).toBe(true); expect(h.write).not.toHaveBeenCalled(); expect(h.pay).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "我已阅读并同意支付宝支付服务隐私说明。" }));
  await waitFor(() => expect(pay.disabled).toBe(false));
  fireEvent.click(pay); fireEvent.click(pay);
  await waitFor(() => expect(h.pay).toHaveBeenCalledTimes(1));
  expect(h.write).toHaveBeenCalledTimes(1);
  await act(async () => { returnFromWallet({ status: "cancelled", providerCode: "6001" }); });
  await waitFor(() => expect(state.refreshes()).toBe(1));
  expect(screen.getByText("支付结果待确认")).toBeTruthy(); expect(screen.queryByText("已确认支付")).toBeNull();
  expect(pay.disabled).toBe(true); expect(h.write).toHaveBeenCalledTimes(1);
});

it("privacy failure is visible and account replacement clears consent without any payment", async () => {
  setup(); h.privacy.mockRejectedValueOnce(new Error("synthetic unavailable"));
  const view = render(page());
  fireEvent.click(screen.getByRole("button", { name: "查看支付宝支付隐私说明" }));
  await waitFor(() => expect(screen.getByText("暂时无法打开隐私说明，请稍后重试。")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "我已阅读并同意支付宝支付服务隐私说明。" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "支付宝支付" }) as HTMLButtonElement).disabled).toBe(false));
  h.binding = "synthetic-main-alipay-account-B"; view.rerender(page());
  await waitFor(() => expect(screen.getByText("请先阅读并同意支付宝支付服务隐私说明。")).toBeTruthy());
  expect((screen.getByRole("button", { name: "支付宝支付" }) as HTMLButtonElement).disabled).toBe(true);
  expect(h.pay).not.toHaveBeenCalled(); expect(h.write).not.toHaveBeenCalled();
});

it("compact cashier omits routine status text but preserves explicit payment and pending-result recovery", async () => {
  const state = setup(); let finish!: (result: unknown) => void;
  h.pay.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(page(true));
  await waitFor(() => expect(screen.getByText("支付方式")).toBeTruthy());
  expect(screen.queryByRole("button", { name: /微信支付/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "我已阅读并同意支付宝支付服务隐私说明。" }));
  const pay = screen.getByRole("button", { name: "支付宝支付" }) as HTMLButtonElement;
  await waitFor(() => expect(pay.disabled).toBe(false));
  expect(screen.queryByText("尚未支付")).toBeNull(); expect(h.write).not.toHaveBeenCalled();
  fireEvent.click(pay); fireEvent.click(pay);
  await waitFor(() => expect(h.pay).toHaveBeenCalledOnce());
  await act(async () => finish({ status: "cancelled", providerCode: "6001" }));
  await waitFor(() => expect(state.refreshes()).toBe(1));
  expect(screen.getByText("支付结果待确认")).toBeTruthy();
  expect(screen.queryByText("已有支付记录尚待订单确认，请先核对结果，避免重复付款。")).toBeNull();
  expect(screen.queryByText("已确认支付")).toBeNull();
  expect(pay.disabled).toBe(true);
  expect(h.write).toHaveBeenCalledOnce();
  // Once auto-polling stops, the disabled pay button is replaced by a single primary "继续支付" action and inline refresh pill.
  fireEvent.click(screen.getByRole("button", { name: "停止自动查看" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "继续前往支付宝付款" })).toBeTruthy());
  expect(screen.queryByRole("button", { name: "支付宝支付" })).toBeNull();
  expect(screen.getByRole("button", { name: "持续查看结果" })).toBeTruthy();
  expect(h.write).toHaveBeenCalledOnce();
});

it("exits the compact cashier once only after the cancelled Alipay attempt is checked by the server", async () => {
  const state = setup(), exit = vi.fn();
  const respond = h.request.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  h.request.mockImplementation(async (...args: Parameters<typeof respond>) => {
    if (String(args[0]).endsWith("/payment/refresh")) await gate;
    return respond(...args);
  });
  h.pay.mockResolvedValue({ status: "cancelled", providerCode: "6001" });
  render(page(true, exit));
  fireEvent.click(await screen.findByRole("button", { name: "我已阅读并同意支付宝支付服务隐私说明。" }));
  const pay = screen.getByRole("button", { name: "支付宝支付" }) as HTMLButtonElement;
  await waitFor(() => expect(pay.disabled).toBe(false));
  fireEvent.click(pay);
  await waitFor(() => expect(h.request.mock.calls.some(([path]) => String(path).endsWith("/payment/refresh"))).toBe(true));
  expect(exit).not.toHaveBeenCalled();
  await act(async () => release());
  expect(state.refreshes()).toBe(1);
  expect(exit).toHaveBeenCalledOnce();
  expect(h.write).toHaveBeenCalledOnce();
  expect(screen.queryByText("已确认支付")).toBeNull();
});
