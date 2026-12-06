import { randomUUID } from "node:crypto";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { StrictMode, Suspense, startTransition, useLayoutEffect, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PhysicalPaymentAdapter, PhysicalPaymentReturn } from "../src/platform/payments/physicalPaymentAdapter.ts";
import { createPaymentConfirmationController } from "../src/shared/payments/paymentConfirmationController.ts";
import { createPhysicalCommercePaymentRuntime, paymentRuntime } from "../src/shared/payments/paymentRuntime.ts";
import { physicalCommerceMobileFixture, deferred } from "../../../tests/fixtures/physical-commerce-mobile.ts";
import { parallelPostgresUrl } from "../../../tests/fixtures/parallel-postgres-url.ts";

// Only the default, closed application's API import is replaced. Injected typed client executes real HTTP.
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { request() { throw new Error("Default API must not be used"); }, requestWithMetadata() { throw new Error("Default API must not be used"); } } }));
import { useOrderPaymentStatus } from "../src/features/commerce/useOrderPaymentStatus.ts";
import { OrderPaymentStatusCard } from "../src/features/commerce/OrderPaymentStatusCard.tsx";
import { PaymentSessionProvider } from "../src/shared/payments/PaymentSessionProvider.tsx";
import { usePaymentSession } from "../src/shared/payments/usePaymentSession.ts";
import type { CommerceOrder } from "../src/shared/commerce/commerceTypes.ts";
import type { PaymentRecoveryOwner } from "../src/shared/payments/paymentRecoveryOwner.ts";
import type { PaymentRuntime } from "../src/shared/payments/paymentRuntime.ts";
import { zhCN } from "../src/shared/messages/zh-CN.ts";
import { useMobileSession, type MobileSessionOperation } from "../src/platform/auth/MobileSessionProvider.tsx";
import { paymentRecoveryBinding } from "../src/features/commerce/paymentStatusPresentation.ts";

const sessionFixture = vi.hoisted(() => ({ binding: null as string | null, operation: null as MobileSessionOperation }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: "authenticated", operation: sessionFixture.operation,
  sessionBinding: sessionFixture.binding, accountRead: { status: sessionFixture.operation ? "loading" : "ready" }, account: { profile: { accountStatus: "active" } } }) }));
vi.mock("react-native", async importOriginal => ({ ...await importOriginal<object>(), useWindowDimensions: () => ({ width: 375, height: 812, fontScale: 1, scale: 1 }) }));

const url = process.env.PHYSICAL_D3_DATABASE_URL ?? parallelPostgresUrl("physical-commerce-mobile", process.env);
const suite = url ? describe : describe.skip;
let fixture: Awaited<ReturnType<typeof physicalCommerceMobileFixture>> | undefined;
const controllers: ReturnType<typeof createPaymentConfirmationController>[] = [];
afterEach(async () => { cleanup(); sessionFixture.operation = null; controllers.splice(0).forEach(controller => controller.dispose()); await fixture?.close(); fixture = undefined; });
async function setup() { fixture = await physicalCommerceMobileFixture(url!); return fixture; }
function native() {
  const returned = deferred<PhysicalPaymentReturn>();
  const launchWechatpay = vi.fn<NonNullable<PhysicalPaymentAdapter["launchWechatpay"]>>(() => returned.promise);
  const launchAlipay = vi.fn<NonNullable<PhysicalPaymentAdapter["launchAlipay"]>>(() => returned.promise);
  const adapter: PhysicalPaymentAdapter = { availability: () => ({ status: "available" }), launch: async () => { throw new Error("Synthetic reference fallback forbidden"); }, launchWechatpay, launchAlipay };
  return { adapter, returned, launchWechatpay, launchAlipay };
}
function controller(s: Awaited<ReturnType<typeof setup>>, orderId: string, adapter: PhysicalPaymentAdapter) {
  const value = createPaymentConfirmationController({ ...s.runtime(adapter), client: s.client, orderId, sessionBinding: s.binding()!, currentSessionBinding: s.binding, maximumPolls: 0 });
  controllers.push(value); return value;
}
suite.sequential("D3 mobile controller and actual hook to unified candidate HTTP/PG (synthetic native/provider)", () => {
  it.each(["paid", "unpaid"] as const)("direct checkout through actual HTTP/PG preserves the cart and reaches authoritative Alipay %s", async outcome => {
    const s = await setup(), n = native(), productId = randomUUID(), variantId = randomUUID(), priceVersion = randomUUID();
    await s.database.query("insert into products(id,store_id,sku,name,category,base_price,price_version,status,shipping_fee) values($1,$2,$3,'Synthetic checkout product','test',100,$4,'active',0)", [productId, s.storeId, productId, randomUUID()]);
    await s.database.query("insert into product_variants(id,product_id,name,sku,price,price_version,stock) values($1,$2,'Synthetic variant',$3,100,$4,5)", [variantId, productId, variantId, priceVersion]);
    const address = await s.commerce.createAddress({ recipient: "Synthetic buyer", phone: "13800000000", province: "测试省", city: "测试市", district: "测试区", detail: "本机合成地址", isDefault: true }, randomUUID());
    await s.commerce.addCartItem({ productId, variantId, quantity: 2, customization: { design: "preserve-synthetic-draft" } }, randomUUID());
    const originalCart = await s.commerce.listCartSnapshot(), start = s.requests.length;
    const input = { source: "direct" as const, expectedCartVersion: null, addressId: address.id, note: "", items: [{ productId, variantId, quantity: 1, expectedPriceVersion: priceVersion, customization: {} }] };
    const quote = await s.commerce.preflight(input);
    expect(quote.total).toBe(100);
    expect(quote.cartVersion).toBeNull();
    const key = randomUUID(), binding = randomUUID();
    await s.commerce.prepareOrderSubmissionIntent(input, binding, key);
    const created = await s.commerce.commitOrderSubmissionIntent(key, binding);
    const recovered = await s.commerce.commitOrderSubmissionIntent(key, binding);
    expect(recovered.order.id).toBe(created.order.id);
    expect(recovered.replayed).toBe(true);
    expect((await s.commerce.getOrder(created.order.id)).paymentStatus).toBe("unpaid");
    await s.commerce.consumeOrderSubmissionIntent(key, binding);
    expect(s.requests.slice(start).some(request => request.path.startsWith("/api/cart"))).toBe(false);
    const afterCart = await s.commerce.listCartSnapshot();
    expect(afterCart.version).toBe(originalCart.version);
    expect(afterCart.items).toEqual([{ ...originalCart.items[0]!, product: { ...originalCart.items[0]!.product!, stock: 4 } }]);
    expect((await s.database.query<{ stock: number }>("select stock from product_variants where id=$1", [variantId])).rows[0]?.stock).toBe(4);
    expect((await s.database.query<{ count: string }>("select count(*) from orders where user_id=$1", [s.principal.accountId])).rows[0]?.count).toBe("1");
    if (outcome === "unpaid") s.ali.setState("WAIT_BUYER_PAY");
    const value = controller(s, created.order.id, n.adapter), started = value.begin("alipay");
    await waitFor(() => expect(n.launchAlipay).toHaveBeenCalledTimes(1));
    expect((await s.commerce.getOrder(created.order.id)).paymentStatus).toBe("unpaid");
    n.returned.resolve({ status: outcome === "paid" ? "returned" : "cancelled" });
    await started;
    expect(value.getState().authority?.order.paymentStatus).toBe(outcome);
    expect((await s.commerce.getOrder(created.order.id)).paymentStatus).toBe(outcome);
    expect(s.requests.filter(request => request.path.endsWith("/payment/refresh"))).toHaveLength(1);
    expect(s.requests.filter(request => request.method === "POST" && request.path.endsWith("/payment-intents"))).toHaveLength(1);
    const finalCart = await s.commerce.listCartSnapshot();
    expect(finalCart.version).toBe(originalCart.version);
    expect(finalCart.items).toEqual([{ ...originalCart.items[0]!, product: { ...originalCart.items[0]!.product!, stock: 4 } }]);
  });
  it("candidate opt-in does not grant native availability and main runtime stays closed", async () => {
    const s = await setup(), orderId = await s.order();
    expect(createPhysicalCommercePaymentRuntime()).toBe(paymentRuntime);
    const runtime = createPhysicalCommercePaymentRuntime(s.config, { client: s.client, adapter: paymentRuntime.adapter! });
    const hook = renderHook(() => useOrderPaymentStatus(orderId, s.binding(), runtime));
    await waitFor(() => expect(hook.result.current.state.authority?.order.id).toBe(orderId));
    expect(hook.result.current.wechatpayAvailable).toBe(false); expect(hook.result.current.alipayAvailable).toBe(false);
    act(() => hook.result.current.begin("alipay"));
    await waitFor(() => expect(hook.result.current.state.phase).toBe("unavailable"));
    expect(s.requests.every(request => request.method === "GET")).toBe(true);
  });
  it.each(["wechatpay", "alipay"] as const)("actual hook explicitly starts %s via fixed unified action route and waits for authoritative collection", async provider => {
    const s = await setup(), orderId = await s.order(), n = native(), runtime = s.runtime(n.adapter);
    const hook = renderHook(() => useOrderPaymentStatus(orderId, s.binding(), runtime));
    await waitFor(() => expect(hook.result.current.state.phase).toBe("paused"));
    expect(s.requests.every(request => request.method === "GET")).toBe(true);
    act(() => hook.result.current.begin(provider));
    const launch = provider === "wechatpay" ? n.launchWechatpay : n.launchAlipay;
    await waitFor(() => expect(launch).toHaveBeenCalledTimes(1));
    expect((await s.repositories.payments.authority(s.principal.accountId, orderId))?.order.paymentStatus).toBe("unpaid");
    expect(hook.result.current.state.phase).toBe("launching");
    expect(s.requests.filter(request => request.path.endsWith("/app-action"))).toHaveLength(1);
    expect(s.requests.some(request => request.path.endsWith("/alipay-app-action"))).toBe(false);
    const recovery = hook.result.current.getRecoveryReference()!;
    expect(recovery.intent.provider).toBe(provider);
    expect(JSON.stringify(recovery)).not.toMatch(/orderString|prepayId|parameters|signature/);
    await act(async () => { n.returned.resolve({ status: "returned" }); });
    await waitFor(() => expect(hook.result.current.state.phase).toBe("settled"));
    expect(s.requests.filter(request => request.path.endsWith("/payment/refresh"))).toHaveLength(1);
    expect(hook.result.current.state.authority?.order.paymentStatus).toBe("paid");
    expect(s.requests.filter(request => request.method === "POST" && request.path.endsWith("/payment-intents"))).toHaveLength(1);
  });
  it.each(["wechatpay", "alipay"] as const)("%s synthetic native returned cannot mark an uncollected order paid", async provider => {
    const s = await setup(), orderId = await s.order(), n = native();
    s.wx.setTradeState("NOTPAY"); s.ali.setState("WAIT_BUYER_PAY");
    const value = controller(s, orderId, n.adapter), started = value.begin(provider);
    await waitFor(() => expect(provider === "wechatpay" ? n.launchWechatpay : n.launchAlipay).toHaveBeenCalledTimes(1));
    n.returned.resolve({ status: "returned" }); expect(await started).toBe("paused");
    expect(value.getState()).toMatchObject({ lastReturn: "returned", authority: { order: { paymentStatus: "unpaid" } } });
    expect((await s.repositories.payments.authority(s.principal.accountId, orderId))?.order.paymentStatus).toBe("unpaid");
  });
  it.each(["wechatpay", "alipay"] as const)("%s lost creation response reconstructs actual hook with original channel/key and no second launch", async provider => {
    const s = await setup(), orderId = await s.order(), n = native(), first = controller(s, orderId, n.adapter);
    s.loseCreateResponse(); expect(await first.begin(provider)).toBe("paused");
    const recovery = first.getRecoveryReference()!; expect(recovery.creationUnconfirmed).toBe(true);
    const before = s.requests.length; first.dispose(); s.restartServerCandidate();
    const runtime = s.runtime(n.adapter), hook = renderHook(() => useOrderPaymentStatus(orderId, s.binding(), runtime, recovery));
    await waitFor(() => expect(hook.result.current.state.reference?.idempotencyKey).toBe(recovery.intent.idempotencyKey));
    await waitFor(() => expect(hook.result.current.state.attempt?.provider).toBe(provider));
    act(() => hook.result.current.pause());
    expect(s.requests.slice(before).every(request => request.method === "GET")).toBe(true);
    expect(hook.result.current.getRecoveryReference()?.intent).toEqual(recovery.intent);
    expect(n.launchWechatpay).not.toHaveBeenCalled(); expect(n.launchAlipay).not.toHaveBeenCalled();
    expect((await s.repositories.payments.authority(s.principal.accountId, orderId))?.attempts).toHaveLength(1);
  });
  it.each(["wechatpay", "alipay"] as const)("%s delayed action is discarded when the hook account changes", async provider => {
    const s = await setup(), orderId = await s.order(), n = native(), runtime = s.runtime(n.adapter), gate = s.holdAction();
    const hook = renderHook(({ binding }) => useOrderPaymentStatus(orderId, binding, runtime), { initialProps: { binding: s.binding() } });
    await waitFor(() => expect(hook.result.current.state.phase).toBe("paused"));
    act(() => hook.result.current.begin(provider)); await gate.entered.promise;
    s.switchAccount(); hook.rerender({ binding: s.binding() });
    await act(async () => { gate.release.resolve(); });
    await waitFor(() => expect(hook.result.current.state.failure).not.toBeNull());
    expect(hook.result.current.state.authority).toBeNull(); expect(hook.result.current.getRecoveryReference()).toBeNull();
    expect(n.launchWechatpay).not.toHaveBeenCalled(); expect(n.launchAlipay).not.toHaveBeenCalled();
  });
  it.each(["wechatpay", "alipay"] as const)("%s delayed action cannot cross server session revocation", async provider => {
    const s = await setup(), orderId = await s.order(), n = native(), gate = s.holdAction(), value = controller(s, orderId, n.adapter);
    const started = value.begin(provider); await gate.entered.promise; s.revoke(); gate.release.resolve();
    expect(await started).toBe("paused"); expect(value.getState().failure?.code).toBe("SESSION_REVOKED");
    expect(n.launchWechatpay).not.toHaveBeenCalled(); expect(n.launchAlipay).not.toHaveBeenCalled();
    expect(value.getState().authority?.order.paymentStatus).toBe("unpaid");
  });
  it.each(["wechatpay", "alipay"] as const)("%s mismatched configured merchant is rejected before native handoff", async provider => {
    const s = await setup(), orderId = await s.order(), n = native();
    const config = provider === "wechatpay" ? { ...s.config, wechatpay: { ...s.config.wechatpay, merchantId: "1999999999" } }
      : { ...s.config, alipay: { ...s.config.alipay, sellerId: "2088999999999999" } };
    const runtime = createPhysicalCommercePaymentRuntime(config, { client: s.client, adapter: n.adapter });
    const value = createPaymentConfirmationController({ ...runtime, client: s.client, orderId, sessionBinding: s.binding()!, currentSessionBinding: s.binding, maximumPolls: 0 }); controllers.push(value);
    expect(await value.begin(provider)).toBe("paused");
    expect(value.getState().failure).not.toBeNull(); expect(n.launchWechatpay).not.toHaveBeenCalled(); expect(n.launchAlipay).not.toHaveBeenCalled();
    expect((await s.repositories.payments.authority(s.principal.accountId, orderId))?.order.paymentStatus).toBe("unpaid");
  });
  it("replacing runtime for the same account discards the old in-flight parameters", async () => {
    const s = await setup(), orderId = await s.order(), n = native(), runtime = s.runtime(n.adapter), gate = s.holdAction();
    const hook = renderHook(({ runtime: current }) => useOrderPaymentStatus(orderId, s.binding(), current), { initialProps: { runtime } });
    await waitFor(() => expect(hook.result.current.state.phase).toBe("paused")); act(() => hook.result.current.begin("alipay")); await gate.entered.promise;
    const closed = { ...paymentRuntime, client: s.client }; hook.rerender({ runtime: closed });
    await act(async () => { gate.release.resolve(); });
    await waitFor(() => expect(hook.result.current.state.phase).toBe("paused"));
    expect(hook.result.current.getRecoveryReference()).toBeNull(); expect(hook.result.current.alipayAvailable).toBe(false); expect(n.launchAlipay).not.toHaveBeenCalled();
  });
});

function orderSnapshot(id: string): CommerceOrder {
  return { id, number: `D3-${id}`, status: "pending_payment", paymentStatus: "unpaid", subtotal: 100, shippingFee: 0, discount: 0, total: 100,
    currency: "CNY", note: "", address: null, items: [], fulfillments: [], trackingCarrier: null, trackingNumber: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), paidAt: null, processingAt: null, shippedAt: null,
    completedAt: null, cancelledAt: null, refundedAt: null, paymentDueAt: null, expiredAt: null };
}

suite.sequential("D4 actual payment card and session owner to unified HTTP/PG", () => {
  function RecoveryProvider({ runtime, children }: { readonly runtime: PaymentRuntime; readonly children: ReactNode }) {
    const session = useMobileSession();
    return <PaymentSessionProvider binding={paymentRecoveryBinding(session)} runtime={runtime}>{children}</PaymentSessionProvider>;
  }

  it("temporary profile/preferences/refresh read suspension retains the original reference and resumes only GET", async () => {
    const s = await setup(), id = await s.order(), n = native(), runtime = s.runtime(n.adapter), order = orderSnapshot(id);
    sessionFixture.binding = s.binding(); let owner!: PaymentRecoveryOwner;
    const view = render(page(runtime, order, value => { owner = value; })); await ready();
    fireEvent.click(screen.getByRole("button", { name: copy.payAlipay }));
    await waitFor(() => expect(n.launchAlipay).toHaveBeenCalledTimes(1));
    const originalOwner = owner, original = owner.read(id)!;
    for (const operation of ["update-profile", "update-preferences", "refresh"] as const) {
      const before = s.requests.length;
      sessionFixture.operation = operation; view.rerender(page(runtime, order));
      expect(screen.getByText(copy.signInBody)).toBeTruthy();
      expect(originalOwner.matches(s.binding())).toBe(true); expect(originalOwner.read(id)?.intent).toEqual(original.intent);
      await act(async () => { n.returned.resolve({ status: "returned" }); });
      expect(s.requests).toHaveLength(before);
      sessionFixture.operation = null; view.rerender(page(runtime, order));
      await waitFor(() => expect(screen.getByText(copy.pendingTitle)).toBeTruthy());
      expect(s.requests.slice(before).some(request => request.path.includes(original.intent.idempotencyKey))).toBe(true);
      expect(s.requests.slice(before).every(request => request.method === "GET")).toBe(true);
      expect(originalOwner.read(id)?.intent).toEqual(original.intent);
    }
    expect(n.launchAlipay).toHaveBeenCalledTimes(1);
    expect(s.requests.filter(request => request.method === "POST" && request.path.endsWith("/payment-intents"))).toHaveLength(1);
  });

  it.each(["cancel", "commit"] as const)("suspended runtime transition preserves committed payment owner until %s", async outcome => {
    const s = await setup(), id = await s.order(), n = native(), runtimeA = s.runtime(n.adapter);
    const runtimeB = { ...paymentRuntime, client: s.client }, pending = deferred<void>();
    sessionFixture.binding = s.binding(); let suspended = false, released = false, committedOwner!: PaymentRecoveryOwner;
    let change!: (runtime: PaymentRuntime) => void;
    function Child({ runtime }: { readonly runtime: PaymentRuntime }) {
      const session = usePaymentSession()!;
      useLayoutEffect(() => { committedOwner = session.owner; }, [session.owner]);
      if (runtime === runtimeB && !released) { suspended = true; throw pending.promise; }
      return <OrderPaymentStatusCard order={orderSnapshot(id)} onRefreshOrder={() => undefined} />;
    }
    function Harness() {
      const [runtime, setRuntime] = useState(runtimeA); change = setRuntime;
      return <Suspense fallback={<div>绛夊緟鏂拌繍琛屾椂</div>}><PaymentSessionProvider binding={sessionFixture.binding} runtime={runtime}>
        <Child runtime={runtime} />
      </PaymentSessionProvider></Suspense>;
    }
    render(<StrictMode><Harness /></StrictMode>); await ready();
    fireEvent.click(screen.getByRole("button", { name: copy.payAlipay }));
    await waitFor(() => expect(n.launchAlipay).toHaveBeenCalledTimes(1));
    const originalOwner = committedOwner, original = originalOwner.read(id)!;
    act(() => { startTransition(() => change(runtimeB)); });
    await waitFor(() => expect(suspended).toBe(true));
    expect(screen.queryByText("绛夊緟鏂拌繍琛屾椂")).toBeNull();
    expect(originalOwner.matches(s.binding())).toBe(true);
    expect(originalOwner.read(id)).toEqual(original);
    if (outcome === "cancel") {
      act(() => change(runtimeA));
      expect(committedOwner).toBe(originalOwner);
      expect(originalOwner.read(id)).toEqual(original);
      await act(async () => { n.returned.resolve({ status: "returned" }); });
      await waitFor(() => expect(screen.getByText(copy.paidTitle)).toBeTruthy());
      expect(s.requests.filter(request => request.path.endsWith("/payment/refresh"))).toHaveLength(1);
    } else {
      await act(async () => { released = true; pending.resolve(); });
      expect(committedOwner).not.toBe(originalOwner);
      expect(originalOwner.matches(s.binding())).toBe(false); expect(originalOwner.read(id)).toBeNull();
      await act(async () => { n.returned.resolve({ status: "returned" }); });
      await waitFor(() => expect(screen.getByText(copy.pendingTitle)).toBeTruthy());
      expect(s.requests.filter(request => request.path.endsWith("/payment/refresh"))).toHaveLength(0);
    }
    expect(s.requests.filter(request => request.method === "POST" && request.path.endsWith("/payment-intents"))).toHaveLength(1);
    expect(n.launchAlipay).toHaveBeenCalledTimes(1);
  });

  function page(runtime: PaymentRuntime, order: CommerceOrder | null, inspect?: (owner: PaymentRecoveryOwner) => void) {
    function Probe() { const value = usePaymentSession(); if (value) inspect?.(value.owner); return null; }
    return <StrictMode><RecoveryProvider runtime={runtime}><Probe />
      {order ? <OrderPaymentStatusCard order={order} onRefreshOrder={() => undefined} /> : <div>鍙︿竴椤甸潰</div>}
    </RecoveryProvider></StrictMode>;
  }
  const copy = zhCN.paymentStatus;
  async function ready() { await waitFor(() => expect(screen.getByRole("button", { name: copy.payAlipay }).hasAttribute("disabled")).toBe(false)); }

  it.each(["wechatpay", "alipay"] as const)("%s card displays collected status only after server refresh and authoritative GET", async provider => {
    const s = await setup(), id = await s.order(), n = native(), runtime = s.runtime(n.adapter); sessionFixture.binding = s.binding();
    render(page(runtime, orderSnapshot(id))); await ready();
    fireEvent.click(screen.getByRole("button", { name: provider === "alipay" ? copy.payAlipay : copy.payWechat }));
    await waitFor(() => expect(provider === "alipay" ? n.launchAlipay : n.launchWechatpay).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(copy.paidTitle)).toBeNull();
    await act(async () => { n.returned.resolve({ status: "returned" }); });
    await waitFor(() => expect(screen.getByText(copy.paidTitle)).toBeTruthy());
    expect(s.requests.filter(request => request.path.endsWith("/payment/refresh"))).toHaveLength(1);
    expect(s.requests.at(-1)).toMatchObject({ method: "GET", path: `/api/orders/${id}/payment` });
    expect((await s.repositories.payments.authority(s.principal.accountId, id))?.order.paymentStatus).toBe("paid");
  });

  it.each(["wechatpay", "alipay"] as const)("%s card click creates once; leaving and returning restores original reference using GET only", async provider => {
    const s = await setup(), id = await s.order(), order = orderSnapshot(id), n = native(), runtime = s.runtime(n.adapter);
    sessionFixture.binding = s.binding(); let owner!: PaymentRecoveryOwner;
    const view = render(page(runtime, order, value => { owner = value; })); await ready();
    fireEvent.click(screen.getByRole("button", { name: provider === "alipay" ? copy.payAlipay : copy.payWechat }));
    const launch = provider === "alipay" ? n.launchAlipay : n.launchWechatpay;
    await waitFor(() => expect(launch).toHaveBeenCalledTimes(1));
    const original = owner.read(id)!; expect(original.intent.provider).toBe(provider);
    expect(Object.keys(original).sort()).toEqual(["creationUnconfirmed", "intent", "sessionBinding"]);
    expect(Object.keys(original.intent).sort()).toEqual(["idempotencyKey", "orderId", "provider"]);
    expect(screen.queryByText(copy.paidTitle)).toBeNull();
    view.rerender(page(runtime, null)); const before = s.requests.length;
    await act(async () => { n.returned.resolve({ status: "returned" }); });
    view.rerender(page(runtime, order));
    await waitFor(() => expect(s.requests.slice(before).some(request => request.path.includes(original.intent.idempotencyKey))).toBe(true));
    await waitFor(() => expect(screen.getByText(copy.pendingTitle)).toBeTruthy());
    expect(owner.read(id)?.intent).toEqual(original.intent);
    expect(s.requests.slice(before).every(request => request.method === "GET")).toBe(true);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(s.requests.filter(request => request.method === "POST" && request.path.endsWith("/payment-intents"))).toHaveLength(1);
    expect((await s.repositories.payments.authority(s.principal.accountId, id))?.order.paymentStatus).toBe("unpaid");
    view.unmount(); await act(async () => undefined); expect(owner.read(id)).toBeNull();
  });

  it.each(["wechatpay", "alipay"] as const)("%s lost creation response survives page removal with the same key and no native dispatch", async provider => {
    const s = await setup(), id = await s.order(), order = orderSnapshot(id), n = native(), runtime = s.runtime(n.adapter);
    sessionFixture.binding = s.binding(); let owner!: PaymentRecoveryOwner;
    const view = render(page(runtime, order, value => { owner = value; })); await ready(); s.loseCreateResponse();
    fireEvent.click(screen.getByRole("button", { name: provider === "alipay" ? copy.payAlipay : copy.payWechat }));
    await waitFor(() => expect(screen.getByText(copy.creationUnknownBody)).toBeTruthy());
    await waitFor(() => expect(screen.queryByText(copy.creating)).toBeNull());
    const original = owner.read(id)!; expect(original.creationUnconfirmed).toBe(true);
    view.rerender(page(runtime, null)); const before = s.requests.length; s.restartServerCandidate(); view.rerender(page(runtime, order));
    await waitFor(() => expect(owner.read(id)?.creationUnconfirmed).toBe(false));
    expect(owner.read(id)?.intent).toEqual(original.intent);
    expect(s.requests.slice(before).every(request => request.method === "GET")).toBe(true);
    expect(n.launchWechatpay).not.toHaveBeenCalled(); expect(n.launchAlipay).not.toHaveBeenCalled();
  });

  it.each(["account", "runtime", "order", "unmount"] as const)("delayed action cannot cross card %s change or refill disposed scope", async change => {
    const s = await setup(), id = await s.order(), nextId = await s.order(), n = native(), runtime = s.runtime(n.adapter), gate = s.holdAction();
    sessionFixture.binding = s.binding(); let owner!: PaymentRecoveryOwner;
    const view = render(page(runtime, orderSnapshot(id), value => { owner = value; })); await ready();
    fireEvent.click(screen.getByRole("button", { name: copy.payAlipay })); await gate.entered.promise;
    const oldOwner = owner;
    if (change === "account") { s.switchAccount(); sessionFixture.binding = s.binding(); view.rerender(page(runtime, orderSnapshot(id))); }
    else if (change === "runtime") view.rerender(page({ ...paymentRuntime, client: s.client }, orderSnapshot(id)));
    else if (change === "order") view.rerender(page(runtime, orderSnapshot(nextId)));
    else view.unmount();
    await act(async () => { gate.release.resolve(); });
    await waitFor(() => expect(s.requests.some(request => request.path.endsWith("/app-action"))).toBe(true));
    expect(n.launchAlipay).not.toHaveBeenCalled(); expect(n.launchWechatpay).not.toHaveBeenCalled();
    expect(screen.queryByText(copy.paidTitle)).toBeNull();
    if (change !== "order") { expect(oldOwner.read(id)).toBeNull(); expect(oldOwner.matches(s.binding())).toBe(false); }
    else {
      expect(oldOwner.read(id)?.intent.orderId).toBe(id); expect(oldOwner.read(nextId)).toBeNull();
      const before = s.requests.length, original = oldOwner.read(id)!;
      view.rerender(page(runtime, orderSnapshot(id)));
      await waitFor(() => expect(screen.getByText(copy.pendingTitle)).toBeTruthy());
      expect(s.requests.slice(before).some(request => request.path.includes(original.intent.idempotencyKey))).toBe(true);
      expect(s.requests.slice(before).every(request => request.method === "GET")).toBe(true);
      expect(n.launchAlipay).not.toHaveBeenCalled();
    }
  });

  it("candidate card with the default platform adapter renders disabled channels and only reads", async () => {
    const s = await setup(), id = await s.order(); sessionFixture.binding = s.binding();
    render(page(createPhysicalCommercePaymentRuntime(s.config, { client: s.client, adapter: paymentRuntime.adapter! }), orderSnapshot(id)));
    await waitFor(() => expect(screen.getByText(copy.unpaidTitle)).toBeTruthy());
    expect(screen.getByRole("button", { name: `${copy.payWechat} 路 ${copy.channelUnavailable}` }).hasAttribute("disabled")).toBe(true);
    const button = screen.getByRole("button", { name: `${copy.payAlipay} 路 ${copy.channelUnavailable}` });
    expect(button.hasAttribute("disabled")).toBe(true); fireEvent.click(button); expect(s.requests.every(request => request.method === "GET")).toBe(true);
  });
});
