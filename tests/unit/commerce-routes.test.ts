import { describe, expect, it, vi } from "vitest";

import { createCommerceRoutes } from "../../server/api/routes/commerce-routes.ts";

const principal = {
  accountId: "90000000-0000-4000-8000-000000000001",
  subject: "consumer",
  issuer: "https://identity.example.test",
  email: null,
  displayName: "Consumer",
  avatarUrl: null,
  role: "consumer" as const,
  assuranceLevel: "aal1" as const,
  authenticationMethods: [],
};

describe("commerce route authority receipts", () => {
  it("routes exact owned address and cart authority reads without treating product paths as cart items",async()=>{
    const getAddress=vi.fn().mockResolvedValue({id:"address-1"}),getCartItem=vi.fn().mockResolvedValue({id:"cart-1"}),send=vi.fn();
    const route=createCommerceRoutes({service:{getAddress,getCartItem} as never,authenticate:vi.fn().mockResolvedValue(principal),readJsonBody:vi.fn(),send});
    expect(await route({req:{method:"GET",headers:{}} as never,res:{setHeader:vi.fn()} as never,url:new URL("https://api.example.test/api/addresses/91000000-0000-4000-8000-000000000001")})).toBe(true);
    expect(await route({req:{method:"GET",headers:{}} as never,res:{setHeader:vi.fn()} as never,url:new URL("https://api.example.test/api/cart/92000000-0000-4000-8000-000000000001")})).toBe(true);
    expect(await route({req:{method:"GET",headers:{}} as never,res:{setHeader:vi.fn()} as never,url:new URL("https://api.example.test/api/cart/product/93000000-0000-4000-8000-000000000001")})).toBe(false);
    expect(getAddress).toHaveBeenCalledWith(principal,"91000000-0000-4000-8000-000000000001");
    expect(getCartItem).toHaveBeenCalledWith(principal,"92000000-0000-4000-8000-000000000001");
    expect(getCartItem).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("passes bounded operations queue queries and routes exact detail reads", async () => {
    const listMerchantOrders = vi.fn().mockResolvedValue({ items:[], next_cursor:null, has_more:false });
    const getMerchantOrder = vi.fn().mockResolvedValue({ id:"fulfillment-1" });
    const listAdminOrders = vi.fn().mockResolvedValue({ items:[], next_cursor:null, has_more:false });
    const getAdminOrder = vi.fn().mockResolvedValue({ id:"order-1" });
    const send = vi.fn();
    const route = createCommerceRoutes({
      service:{ listMerchantOrders, getMerchantOrder, listAdminOrders, getAdminOrder } as never,
      authenticate:vi.fn().mockResolvedValue(principal),
      readJsonBody:vi.fn(),
      send,
    });

    await route({ req:{ method:"GET", headers:{} } as never, res:{ setHeader:vi.fn() } as never, url:new URL("https://api.example.test/api/merchant/orders?status=paid&cursor=merchant-cursor&limit=17") });
    await route({ req:{ method:"GET", headers:{} } as never, res:{ setHeader:vi.fn() } as never, url:new URL("https://api.example.test/api/merchant/orders/91000000-0000-4000-8000-000000000001") });
    await route({ req:{ method:"GET", headers:{} } as never, res:{ setHeader:vi.fn() } as never, url:new URL("https://api.example.test/api/admin/orders?status=processing&cursor=admin-cursor&limit=19") });
    await route({ req:{ method:"GET", headers:{} } as never, res:{ setHeader:vi.fn() } as never, url:new URL("https://api.example.test/api/admin/orders/91000000-0000-4000-8000-000000000002") });

    expect(listMerchantOrders).toHaveBeenCalledWith(principal, "paid", "merchant-cursor", "17");
    expect(getMerchantOrder).toHaveBeenCalledWith(principal, "91000000-0000-4000-8000-000000000001");
    expect(listAdminOrders).toHaveBeenCalledWith(principal, "processing", "admin-cursor", "19", null);
    expect(getAdminOrder).toHaveBeenCalledWith(principal, "91000000-0000-4000-8000-000000000002");
  });

  it("passes opaque order cursors and bounded page sizes to the service", async () => {
    const listOrders = vi.fn().mockResolvedValue({ items: [], next_cursor: null });
    const send = vi.fn();
    const route = createCommerceRoutes({
      service: { listOrders } as never,
      authenticate: vi.fn().mockResolvedValue(principal),
      readJsonBody: vi.fn(),
      send,
    });

    const handled = await route({
      req: { method: "GET", headers: {} } as never,
      res: { setHeader: vi.fn() } as never,
      url: new URL("https://api.example.test/api/orders?cursor=opaque%2Bcursor&limit=20"),
    });

    expect(handled).toBe(true);
    expect(listOrders).toHaveBeenCalledWith(principal, "opaque+cursor", "20", null, null);
    await route({ req: { method: "GET", headers: {} } as never, res: { setHeader: vi.fn() } as never,
      url: new URL("https://api.example.test/api/orders?limit=20&status=pending_receipt&q=%E9%9B%AA%E5%B3%B0") });
    expect(listOrders).toHaveBeenLastCalledWith(principal, null, "20", "pending_receipt", "雪峰");
    expect(send).toHaveBeenCalledWith(expect.anything(), 200, { items: [], next_cursor: null });
  });

  it("returns the order idempotency key and replay state as response headers", async () => {
    const key = "90000000-0000-4000-8000-000000000002";
    const createOrder = vi.fn().mockResolvedValue({ status: 201, item: { id: "order-1" }, replayed: false });
    const send = vi.fn();
    const setHeader = vi.fn();
    const route = createCommerceRoutes({
      service: { createOrder } as never,
      authenticate: vi.fn().mockResolvedValue(principal),
      readJsonBody: vi.fn().mockResolvedValue({ expected_cart_version: "90000000-0000-4000-8000-000000000003" }),
      send,
    });

    const handled = await route({
      req: { method: "POST", headers: { "idempotency-key": key } } as never,
      res: { setHeader } as never,
      url: new URL("https://api.example.test/api/orders"),
    });

    expect(handled).toBe(true);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key", key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed", "false");
    expect(send).toHaveBeenCalledWith(expect.anything(), 201, { id: "order-1" });
  });

  it("routes idempotency recovery before the generic order detail route", async () => {
    const key = "90000000-0000-4000-8000-000000000004";
    const getOrderByIdempotencyKey = vi.fn().mockResolvedValue({ id: "order-1" });
    const getOrder = vi.fn();
    const send = vi.fn();
    const route = createCommerceRoutes({
      service: { getOrderByIdempotencyKey, getOrder } as never,
      authenticate: vi.fn().mockResolvedValue(principal),
      readJsonBody: vi.fn(),
      send,
    });

    const handled = await route({
      req: { method: "GET", headers: {} } as never,
      res: { setHeader: vi.fn() } as never,
      url: new URL(`https://api.example.test/api/orders/by-idempotency/${key}`),
    });

    expect(handled).toBe(true);
    expect(getOrderByIdempotencyKey).toHaveBeenCalledWith(principal, key);
    expect(getOrder).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(expect.anything(), 200, { id: "order-1" });
  });

  it("returns exact admin and merchant mutation receipts", async () => {
    const key = "90000000-0000-4000-8000-000000000009";
    const transitionAdmin = vi.fn().mockResolvedValue({ status:200, item:{ id:"order-1", status:"cancelled" }, replayed:false });
    const transitionMerchant = vi.fn().mockResolvedValue({ status:200, item:{ id:"fulfillment-1", status:"processing" }, replayed:true });
    const send = vi.fn();
    const setHeader = vi.fn();
    const route = createCommerceRoutes({
      service:{ transitionAdmin,transitionMerchant } as never,
      authenticate:vi.fn().mockResolvedValue(principal),
      readJsonBody:vi.fn().mockResolvedValue({ action:"cancel", idempotency_key:key }),
      send,
    });

    expect(await route({ req:{ method:"PATCH",headers:{ "idempotency-key":key } } as never,res:{ setHeader } as never,url:new URL("https://api.example.test/api/admin/orders/91000000-0000-4000-8000-000000000001") })).toBe(true);
    expect(await route({ req:{ method:"PATCH",headers:{ "idempotency-key":key } } as never,res:{ setHeader } as never,url:new URL("https://api.example.test/api/merchant/orders/91000000-0000-4000-8000-000000000002") })).toBe(true);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");
    expect(send).toHaveBeenCalledWith(expect.anything(),200,{ id:"order-1",status:"cancelled" });
    expect(send).toHaveBeenCalledWith(expect.anything(),200,{ id:"fulfillment-1",status:"processing" });
  });

  it("routes the account-session checkout recovery lifecycle with verifiable receipts", async () => {
    const key = "90000000-0000-4000-8000-000000000005";
    const session = "90000000-0000-4000-8000-000000000006";
    const body = { session_binding_id: session };
    const prepareOrderSubmissionIntent = vi.fn().mockResolvedValue({ status: 201, item: { status: "prepared" }, replayed: false });
    const currentOrderSubmissionIntent = vi.fn().mockResolvedValue({ intent: { status: "prepared" } });
    const commitOrderSubmissionIntent = vi.fn().mockResolvedValue({ status: 200, item: { id: "order-1" }, replayed: true });
    const consumeOrderSubmissionIntent = vi.fn().mockResolvedValue({ status: 200, item: { ok: true }, replayed: false });
    const send = vi.fn();
    const setHeader = vi.fn();
    const readJsonBody = vi.fn().mockResolvedValue(body);
    const route = createCommerceRoutes({
      service: { prepareOrderSubmissionIntent, currentOrderSubmissionIntent, commitOrderSubmissionIntent, consumeOrderSubmissionIntent } as never,
      authenticate: vi.fn().mockResolvedValue(principal),
      readJsonBody,
      send,
    });

    expect(await route({ req: { method: "POST", headers: { "idempotency-key": key } } as never, res: { setHeader } as never, url: new URL("https://api.example.test/api/orders/submission-intents") })).toBe(true);
    expect(prepareOrderSubmissionIntent).toHaveBeenCalledWith(principal, body, key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key", key);
    expect(await route({ req: { method: "GET", headers: {} } as never, res: { setHeader } as never, url: new URL(`https://api.example.test/api/orders/submission-intents/current?session_binding_id=${session}`) })).toBe(true);
    expect(currentOrderSubmissionIntent).toHaveBeenCalledWith(principal, session);
    expect(await route({ req: { method: "POST", headers: { "idempotency-key": key } } as never, res: { setHeader } as never, url: new URL(`https://api.example.test/api/orders/submission-intents/${key}/commit`) })).toBe(true);
    expect(commitOrderSubmissionIntent).toHaveBeenCalledWith(principal, key, body);
    expect(await route({ req: { method: "POST", headers: { "idempotency-key": key } } as never, res: { setHeader } as never, url: new URL(`https://api.example.test/api/orders/submission-intents/${key}/consume`) })).toBe(true);
    expect(consumeOrderSubmissionIntent).toHaveBeenCalledWith(principal, key, body);
  });

  it("rejects a checkout recovery path/header key mismatch before committing", async () => {
    const route = createCommerceRoutes({
      service: { commitOrderSubmissionIntent: vi.fn() } as never,
      authenticate: vi.fn().mockResolvedValue(principal),
      readJsonBody: vi.fn(),
      send: vi.fn(),
    });
    await expect(route({
      req: { method: "POST", headers: { "idempotency-key": "90000000-0000-4000-8000-000000000008" } } as never,
      res: { setHeader: vi.fn() } as never,
      url: new URL("https://api.example.test/api/orders/submission-intents/90000000-0000-4000-8000-000000000007/commit"),
    })).rejects.toMatchObject({ statusCode: 400, code: "CHECKOUT_SUBMISSION_INTENT_KEY_MISMATCH" });
  });

  it("passes notification cursors and returns exact mutation receipts",async()=>{
    const key="90000000-0000-4000-8000-000000000010",listNotifications=vi.fn().mockResolvedValue({items:[],next_cursor:null,has_more:false,unread_count:0}),markNotificationsRead=vi.fn().mockResolvedValue({status:200,item:{ok:true,updated_count:1,notification_ids:["notice-1"]},replayed:false}),setNotificationPreferences=vi.fn().mockResolvedValue({status:200,item:{version:2},replayed:true}),send=vi.fn(),setHeader=vi.fn(),readJsonBody=vi.fn().mockResolvedValue({idempotency_key:key});
    const route=createCommerceRoutes({service:{listNotifications,markNotificationsRead,setNotificationPreferences} as never,authenticate:vi.fn().mockResolvedValue(principal),readJsonBody,send});
    expect(await route({req:{method:"GET",headers:{}} as never,res:{setHeader} as never,url:new URL("https://api.example.test/api/notifications?cursor=opaque%2Bcursor&limit=17")})).toBe(true);
    expect(listNotifications).toHaveBeenCalledWith(principal,"opaque+cursor","17");
    expect(await route({req:{method:"PATCH",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL("https://api.example.test/api/notifications/read")})).toBe(true);
    expect(await route({req:{method:"PATCH",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL("https://api.example.test/api/notifications/preferences")})).toBe(true);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");
  });
});
