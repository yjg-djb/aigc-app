import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { expect } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { OrderAction } from "../../server/context/commerce.ts";
import { afterSaleFingerprint, type ProviderRefundResult } from "../../server/context/after-sales.ts";
import { paymentFingerprint, type PaymentGateway } from "../../server/context/payment.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresPaymentRepository } from "../../server/storage/postgres/payment-repository.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresAlipayRefundBusinessRepository } from "../../server/storage/postgres/alipay-refund-business-repository.ts";
import { createPostgresWechatpayRefundBusinessRepository } from "../../server/storage/postgres/wechatpay-refund-business-repository.ts";
import { createCommerceService } from "../../server/orchestration/commerce-service.ts";
import { createPaymentService } from "../../server/orchestration/payment-service.ts";
import { createCommerceRoutes } from "../../server/api/routes/commerce-routes.ts";
import { createPaymentRoutes } from "../../server/api/routes/payment-routes.ts";
import { decodeCommerceOrder, decodeCommerceOrderPage } from "../../apps/mobile/src/shared/commerce/commerceDecoder.ts";
import { createAlipayRefundBusinessFixture } from "./alipay-refund-business-contracts.ts";
import { createWechatpayRefundBusinessFixture } from "./wechatpay-refund-business-contracts.ts";

export type Provider = "stripe" | "alipay" | "wechatpay";
export const providers = ["stripe", "alipay", "wechatpay"] as const;
export const actor = (role: IdentityPrincipal["role"]): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "phase27-synthetic",
  email: null, displayName: "Synthetic refund projection", avatarUrl: null, role, assuranceLevel: role === "admin" ? "aal2" : "aal1", authenticationMethods: [] });
export const action = (name: OrderAction["action"]): OrderAction => ({ action: name, note: "Synthetic governed action", trackingCarrier: "Synthetic", trackingNo: "TRACK-12345", idempotencyKey: randomUUID() });
export const refundInput = () => ({ action: "prepare_refund", note: "Synthetic refund approval", evidence: {}, logistics: {}, approvedAmount: null, idempotencyKey: randomUUID() });
export interface Case {
  readonly provider: Provider; readonly orderId: string; readonly fulfillmentId: string; readonly paymentId: string; readonly saleId: string;
  readonly variantId: string; readonly itemId: string; readonly principal: IdentityPrincipal; readonly amount: number; readonly calls: readonly unknown[];
  authorize(saleId?: string): Promise<string>;
  observe(refundId: string): Promise<void>;
  apply(refundId: string, database?: Database): Promise<unknown>;
  complete(refundId: string): Promise<void>;
  lose(): void;
}
export function projectionFixtures(db: Database, buyer: IdentityPrincipal, merchant: IdentityPrincipal, admin: IdentityPrincipal, storeId: string) {
  const payments = createPostgresPaymentRepository(db, { deploymentScope: "phase27-synthetic", providerCode: "unconfigured" });
  const sales = createPostgresAfterSalesRepository(db);
  async function order() {
    const orderId = randomUUID(), fulfillmentId = randomUUID();
    await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at)
      values($1,$2,$3,'pending_payment','unpaid',100,100,'CNY',$4,repeat('a',64),now()+interval '30 minutes')`, [orderId, `P27-${orderId}`, buyer.accountId, randomUUID()]);
    await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic store','pending_payment',100)", [fulfillmentId, orderId, storeId]);
    return { orderId, fulfillmentId };
  }
  async function addSale(orderId: string, fulfillmentId: string, amount: number, type = "refund_only") {
    const id = randomUUID();
    await db.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount)
      select $1,$2,$3,$4,$5,store_id,$7,'approved_pending_refund','synthetic','Synthetic approved refund',$6,$6 from order_fulfillments where id=$4`,
    [id, `P27-AS-${id}`, orderId, fulfillmentId, buyer.accountId, amount, type]);
    return id;
  }
  async function stripeResult(refundId: string, status: ProviderRefundResult["status"] = "succeeded", eventId = randomUUID(), sourceDb = db) {
    const row = (await sourceDb.query<{ amount: string }>("select amount::text from payment_refunds where id=$1", [refundId])).rows[0]!;
    return createPostgresAfterSalesRepository(sourceDb).applyProviderResult({ provider: "stripe", localRefundId: refundId, providerRefundId: `synthetic-${refundId}`,
      providerEventId: eventId, status, amount: Number(row.amount), currency: "CNY", failureCode: status === "failed" ? "SYNTHETIC_DECLINED" : null,
      failureMessage: null, occurredAt: new Date().toISOString(), payloadHash: "b".repeat(64), verificationMethod: "webhook_signature", signatureVerified: true });
  }
  async function setup(provider: Provider, amount = 100, kind: "cancel_refund" | "refund_only" = "cancel_refund"): Promise<Case> {
    if (provider !== "stripe") {
      const context = () => ({ database: db, repository: payments, userId: buyer.accountId, storeId });
      const s = provider === "alipay" ? await createAlipayRefundBusinessFixture(context, order)(kind, amount)
        : await createWechatpayRefundBusinessFixture(context, order)(kind, amount);
      if (provider === "wechatpay") s.state("SUCCESS");
      const apply = (id: string, sourceDb = db) => provider === "alipay" ? createPostgresAlipayRefundBusinessRepository(sourceDb).applyLatest(id)
        : createPostgresWechatpayRefundBusinessRepository(sourceDb).applyLatest(id);
      let dispatched = false; const observe = async (id: string) => { if (!dispatched) { dispatched = true; await s.runner().run(id); } await s.runner().run(id); };
      return { provider, ...s, amount, authorize: async (id = s.saleId) => (await s.service().prepare(s.principal, id, randomUUID())).refundId,
        observe, apply, complete: async id => { await observe(id); await apply(id); } };
    }
    const target = await order(), key = randomUUID(), fingerprint = paymentFingerprint({ orderId: target.orderId, provider });
    const reserved = await payments.reserveIntent(buyer.accountId, target.orderId, { provider }, key, fingerprint), paymentId = reserved.attempt.id;
    const reference = `synthetic-stripe-${paymentId}`;
    await payments.completeIntent(buyer.accountId, paymentId, key, fingerprint, { provider, providerPaymentId: reference, clientAction: {}, expiresAt: reserved.order.paymentDueAt });
    await payments.applyProviderFact({ provider, providerPaymentId: reference, providerEventId: randomUUID(), status: "succeeded", amountMinor: 10000,
      currency: "CNY", occurredAt: new Date().toISOString(), payloadHash: "a".repeat(64), verificationMethod: "webhook_signature", signatureVerified: true, failureCode: null, metadata: {} });
    const productId = randomUUID(), variantId = randomUUID(), itemId = randomUUID(), priceVersion = randomUUID();
    await db.query("insert into products(id,store_id,sku,name,category,base_price,price_version,status) values($1::uuid,$2,$1::text,'Synthetic product','test',100,$3,'active')", [productId, storeId, priceVersion]);
    await db.query("insert into product_variants(id,product_id,name,sku,price,price_version,stock) values($1::uuid,$2,'Synthetic variant',$1::text,100,$3,10)", [variantId, productId, priceVersion]);
    await db.query(`insert into order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version)
      values($1,$2,$3,$4::uuid,$5,$6,'Synthetic product',$4::text,100,1,100,$7)`, [itemId, target.orderId, target.fulfillmentId, productId, variantId, storeId, priceVersion]);
    const saleId = await addSale(target.orderId, target.fulfillmentId, amount, kind);
    const authorize = async (id = saleId) => { const input = refundInput(); await sales.prepareRefund(admin.accountId, id, input, afterSaleFingerprint({ id, requested: "platform", ...input })); return String((await db.query("select id from payment_refunds where after_sale_id=$1", [id])).rows[0]!.id); };
    const apply = (id: string, sourceDb = db) => stripeResult(id, "succeeded", randomUUID(), sourceDb);
    return { provider, ...target, saleId, paymentId, variantId, itemId, principal: admin, amount, calls: [], authorize, observe: async () => {}, apply,
      complete: async id => { await apply(id); }, lose() { throw Error("Use explicit Stripe pending/failed provider facts"); } };
  }
  async function split(s: Case, first = 50, second = 50, shipping = 0) {
    await db.query("update orders set subtotal=$2,shipping_fee=$3 where id=$1", [s.orderId, first + second, shipping]);
    await db.query("update order_fulfillments set subtotal=$2 where id=$1", [s.fulfillmentId, first]);
    await db.query("update order_items set unit_price=$2,line_total=$2 where id=$1", [s.itemId, first]);
    const otherMerchant = actor("merchant"), otherStore = randomUUID(), otherFulfillment = randomUUID();
    await sales.ensurePrincipal(otherMerchant);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1::uuid,$2,'Other synthetic store',$1::text,'merchant','active')", [otherStore, otherMerchant.accountId]);
    await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Other synthetic store','paid',$4)", [otherFulfillment, s.orderId, otherStore, second]);
    await db.query("insert into order_items(order_id,fulfillment_id,store_id,product_name,unit_price,quantity,line_total,price_version) values($1,$2,$3,'Other item',$4,1,$4,$5)", [s.orderId, otherFulfillment, otherStore, second, randomUUID()]);
    return { otherMerchant, otherStore, otherFulfillment };
  }
  async function http() {
    const commerce = createCommerceService(createPostgresCommerceRepository(db));
    const gateway: PaymentGateway = { configured: false, state: { configured: false, providers: [] }, supports: () => false,
      createIntent: async () => { throw Error("No real payment send"); }, queryPayment: async () => { throw Error("No real query"); }, verifyWebhook: async () => { throw Error("No real callback"); } };
    const dependencies = { authenticate: async (req: IncomingMessage) => req.headers.authorization === "Bearer other" ? merchant : buyer,
      readJsonBody: async (req: IncomingMessage) => { const parts: Buffer[] = []; for await (const chunk of req) parts.push(Buffer.from(chunk)); return JSON.parse(Buffer.concat(parts).toString()) as unknown; },
      send: (res: ServerResponse, status: number, body: unknown) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); } };
    const routes = [createPaymentRoutes({ ...dependencies, service: createPaymentService(payments, gateway) }), createCommerceRoutes({ ...dependencies, service: commerce })];
    const server = createServer(async (req, res) => {
      try { const context = { req, res, url: new URL(req.url ?? "/", "http://localhost") }; for (const route of routes) if (await route(context)) return; res.statusCode = 404; res.end("{}"); }
      catch (cause) { const error = cause as { statusCode?: number; code?: string }; dependencies.send(res, error.statusCode ?? 500, { code: error.code }); }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const address = server.address(); if (!address || typeof address === "string") throw Error("Missing loopback port");
    const get = async (path: string) => { const response = await fetch(`http://127.0.0.1:${address.port}${path}`, { headers: { authorization: "Bearer owner" } }); expect(response.status).toBe(200); return await response.json() as unknown; };
    return { async assertOrder(id: string, expected: { status: string; payment_status: string }) {
      const detail = decodeCommerceOrder(await get(`/api/orders/${id}`)); expect(detail).toMatchObject({ status: expected.status, paymentStatus: expected.payment_status });
      const page = decodeCommerceOrderPage(await get("/api/orders?limit=50")); expect(page.items.find(item => item.id === id)).toMatchObject({ status: expected.status, paymentStatus: expected.payment_status });
      expect(await get(`/api/orders/${id}/payment`)).toMatchObject({ order: { id, status: expected.status, paymentStatus: expected.payment_status } });
      return detail;
    }, close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) };
  }
  return { setup, addSale, split, http, stripeResult, payments, sales, commerce: () => createPostgresCommerceRepository(db) };
}
