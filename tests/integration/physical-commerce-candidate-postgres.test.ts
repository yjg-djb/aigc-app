// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPhysicalCommerceCandidate, type PhysicalCommerceCandidate, type PhysicalCommerceCandidateOptions } from "../../server/orchestration/physical-commerce-candidate.ts";
import { createPhysicalCommerceCandidateRoutes } from "../../server/api/routes/physical-commerce-candidate-routes.ts";
import { physicalCommerceRepositories } from "../fixtures/physical-commerce-candidate.ts";
import { createWechatpayCandidateFixture } from "../fixtures/wechatpay-candidate.ts";
import { createAlipayCandidateFixture } from "../fixtures/alipay-candidate.ts";
import { createWechatpayRefundBusinessFixture } from "../fixtures/wechatpay-refund-business-contracts.ts";
import { createAlipayRefundBusinessFixture } from "../fixtures/alipay-refund-business-contracts.ts";

const databaseUrl = process.env.PHYSICAL_D_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
const principal: IdentityPrincipal = { accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-d", email: null, displayName: "Synthetic D", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
const other = { ...principal, accountId: randomUUID(), subject: randomUUID() };
let database: Database, server: Server, endpoint: string, candidate: PhysicalCommerceCandidate, admin: IdentityPrincipal;
let repositories: ReturnType<typeof physicalCommerceRepositories>, options: PhysicalCommerceCandidateOptions;
let wx: ReturnType<typeof createWechatpayCandidateFixture>, ali: ReturnType<typeof createAlipayCandidateFixture>;
const storeId = randomUUID();
async function order() {
  const orderId = randomUUID(), fulfillmentId = randomUUID();
  await database.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at)
    values($1::uuid,$2,$3::uuid,'pending_payment','unpaid',100,100,'CNY',$4::uuid,$5,now()+interval '30 minutes')`, [orderId, `D-${orderId}`, principal.accountId, randomUUID(), "c".repeat(64)]);
  await database.query(`insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1::uuid,$2::uuid,$3::uuid,'Synthetic D','pending_payment',100)`, [fulfillmentId, orderId, storeId]);
  return { orderId, fulfillmentId };
}
async function call(path: string, method = "GET", body?: unknown, key?: string, token = "owner") {
  const response = await fetch(endpoint + path, { method, headers: { authorization: `Bearer ${token}`, ...(key ? { "idempotency-key": key } : {}), "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  expect(response.headers.get("cache-control")).toContain("no-store");
  return { status: response.status, data: await response.json() };
}
suite.sequential("physical commerce isolated PG and loopback HTTP (synthetic providers)", () => {
  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: databaseUrl!, applicationName: "physical-d-c255", maxConnections: 6 });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    repositories = physicalCommerceRepositories(database);
    await repositories.payments.ensurePrincipal(principal); await repositories.payments.ensurePrincipal(other);
    await database.query(`insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'Synthetic D',$3,'merchant','active',now()+interval '1 year')`, [storeId, principal.accountId, `d-${storeId}`]);
    wx = createWechatpayCandidateFixture(); ali = createAlipayCandidateFixture();
    options = { enabled: true, wechatpay: { ...wx.options, refundNotifyUrl: "https://merchant.example.test/api/payments/refunds/provider-events/wechatpay", reason: "Synthetic refund", workerId: "physical-d-wx" }, alipay: { ...ali.options, reason: "Synthetic refund", workerId: "physical-d-ali" } };
    candidate = createPhysicalCommerceCandidate(repositories, options)!;
    server = createServer(async (req, res) => {
      const route = createPhysicalCommerceCandidateRoutes({ candidate, authenticate: async () => {
        if (req.headers.authorization === "Bearer owner") return principal;
        if (req.headers.authorization === "Bearer other") return other;
        if (req.headers.authorization === "Bearer admin" && admin) return admin;
        throw Object.assign(new Error("Synthetic unauthorized"), { statusCode: 401 });
      }, readJsonBody: async () => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return JSON.parse(Buffer.concat(chunks).toString()); }, send: (response, status, value) => { response.statusCode = status; response.setHeader("content-type", "application/json"); response.end(JSON.stringify(value)); } });
      try { if (!await route({ req, res, url: new URL(req.url!, "http://localhost") })) { res.statusCode = 404; res.end("{}"); } }
      catch (error) { const details = error as { statusCode?: number; code?: string }; res.statusCode = details.statusCode ?? 500; res.end(JSON.stringify({ code: details.code ?? "ERROR" })); }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw new Error("Missing loopback address"); endpoint = `http://127.0.0.1:${address.port}`;
  }, 60000);
  afterAll(async () => { if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); await database?.close(); });

  it("is disabled by default without reading dependencies or environment", () => {
    const trap = new Proxy(repositories, { get() { throw new Error("Disabled IO"); } });
    expect(createPhysicalCommerceCandidate(trap)).toBeNull(); expect(createPhysicalCommerceCandidate(trap, { ...options, enabled: false })).toBeNull();
  });
  it.each(["wechatpay", "alipay"] as const)("same HTTP endpoint creates, recovers and queries %s with original bindings", async provider => {
    const { orderId } = await order(), key = randomUUID(), path = `/api/orders/${orderId}`;
    expect((await call(`${path}/payment-intents`, "POST", { provider, amountMinor: 1 }, key)).status).toBe(201);
    const before = await call(`${path}/payment-intents/by-idempotency/${key}/app-action`);
    expect(before).toMatchObject({ status: 200, data: { status: "ready", action: { type: `${provider}_app` } } });
    candidate = createPhysicalCommerceCandidate(physicalCommerceRepositories(database), options)!;
    expect((await call(`${path}/payment-intents`, "POST", { provider }, key)).status).toBe(200);
    expect((await call(`${path}/payment-intents/by-idempotency/${key}`)).data).toMatchObject({ provider, amountMinor: 10000 });
    const wrong = provider === "wechatpay" ? "alipay" : "wechatpay";
    expect((await call(`${path}/payment-intents/by-idempotency/${key}/${wrong}-app-action`))).toMatchObject({ status: 409, data: { code: "PHYSICAL_COMMERCE_PROVIDER_MISMATCH" } });
    expect((await call(`${path}/payment-intents`, "POST", { provider: wrong }, randomUUID())).status).toBe(409);
    expect((await call(`${path}/payment-intents/by-idempotency/${key}/app-action`, "GET", undefined, undefined, "other")).status).toBe(404);
    expect((await call(`${path}/payment/refresh`, "POST", {})).data).toMatchObject({ order: { paymentStatus: "paid" }, gateway: { providers: ["wechatpay", "alipay"] } });
    expect((await call(`${path}/payment/refresh`, "POST", {})).status).toBe(200);
    expect((await call(`${path}/payment-intents`, "POST", { provider }, key))).toMatchObject({ status: 200, data: { order: { paymentStatus: "paid" } } });
    expect((await database.query(`select count(*)::int as count from commerce_outbox where event_key like 'payment.confirmed:%' and payload->'data'->>'order_id'=$1`, [orderId])).rows[0]?.count).toBe(1);
  });
  it("rejects unknown providers and wrong accounts before channel IO", async () => {
    const { orderId } = await order(), count = wx.calls.length + ali.calls.length;
    expect((await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider: "unknown" }, randomUUID())).status).toBe(409);
    expect((await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider: "wechatpay" }, randomUUID(), "other")).status).toBe(404);
    expect(wx.calls.length + ali.calls.length).toBe(count);
  });
  it("concurrent different-channel creates serialize to one original attempt", async () => {
    const { orderId } = await order();
    const responses = await Promise.all(["wechatpay", "alipay"].map(provider => call(`/api/orders/${orderId}/payment-intents`, "POST", { provider }, randomUUID())));
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    expect((await repositories.payments.authority(principal.accountId, orderId))?.attempts).toHaveLength(1);
  });
  it("unknown WeChat send is not resent after restart and never falls back to Alipay", async () => {
    const { orderId } = await order(), key = randomUUID(), count = wx.calls.length, aliCount = ali.calls.length;
    wx.losePost(); expect((await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider: "wechatpay" }, key)).status).toBe(502);
    candidate = createPhysicalCommerceCandidate(physicalCommerceRepositories(database), options)!;
    expect((await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider: "wechatpay" }, key)).status).toBe(200);
    expect(wx.calls.length).toBe(count + 1); expect(ali.calls.length).toBe(aliCount);
    expect((await repositories.payments.authority(principal.accountId, orderId))?.order.paymentStatus).toBe("unpaid");
  });
  it.each(["wechatpay", "alipay"] as const)("explicit %s notification verifies original bytes and acknowledges durable collection only", async provider => {
    wx = createWechatpayCandidateFixture(); ali = createAlipayCandidateFixture();
    options = { ...options, wechatpay: { ...options.wechatpay, ...wx.options }, alipay: { ...options.alipay, ...ali.options } };
    candidate = createPhysicalCommerceCandidate(repositories, options)!;
    const { orderId } = await order(), key = randomUUID();
    await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider }, key);
    const attempt = await repositories.payments.intentByIdempotencyKey(principal.accountId, orderId, key);
    const notification = (provider === "wechatpay" ? wx : ali).notification(attempt!.id.replaceAll("-", ""));
    const headers = Object.fromEntries(Object.entries(notification.headers).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    const send = (body: Buffer) => fetch(`${endpoint}/api/payments/provider-events/${provider}`, { method: "POST", body: new Uint8Array(body), headers });
    expect((await send(Buffer.concat([notification.rawBody, Buffer.from("tampered")]))).status).toBeGreaterThanOrEqual(400);
    expect((await repositories.payments.authority(principal.accountId, orderId))?.order.paymentStatus).toBe("unpaid");
    for (let index = 0; index < 2; index++) {
      const result = await send(notification.rawBody); expect(result.status).toBe(200);
      if (provider === "alipay") expect(await result.text()).toBe("success"); else expect(await result.json()).toMatchObject({ accepted: true });
    }
    expect((await call(`/api/orders/${orderId}/payment/refresh`, "POST", {})).data.order.paymentStatus).toBe("paid");
    expect((await database.query("select count(*)::int as count from commerce_outbox where event_key=$1", [`payment.confirmed:${attempt!.id}`])).rows[0]?.count).toBe(1);
  });
  it.each(["wechatpay", "alipay"] as const)("unified refund entry resolves original %s and rejects wrong channel and revoked admin", async provider => {
    const context = () => ({ database, repository: repositories.payments, userId: principal.accountId, storeId });
    const fixture = provider === "wechatpay" ? await createWechatpayRefundBusinessFixture(context, order)() : await createAlipayRefundBusinessFixture(context, order)();
    admin = fixture.principal;
    const wrong = provider === "wechatpay" ? "alipay" : "wechatpay";
    expect((await call(`/api/admin/after-sales/${fixture.saleId}/${wrong}-refund`, "POST", {}, fixture.intent, "admin")).status).toBe(409);
    expect((await call(`/api/admin/after-sales/${fixture.saleId}/physical-refund`, "POST", {}, fixture.intent)).status).toBe(403);
    const prepared = await call(`/api/admin/after-sales/${fixture.saleId}/physical-refund`, "POST", {}, fixture.intent, "admin");
    expect(prepared.status).toBe(200);
    const refundId = prepared.data.refundId;
    expect((await call(`/api/admin/after-sales/${fixture.saleId}/physical-refund`, "POST", {}, fixture.intent, "admin")).data).toMatchObject({ refundId, replayed: true });
    expect((await call(`/api/admin/physical-refunds/${refundId}`, "GET", undefined, undefined, "admin")).status).toBe(200);
    expect((await call(`/api/admin/${wrong}-refunds/${refundId}`, "GET", undefined, undefined, "admin")).status).toBeGreaterThanOrEqual(400);
    await database.query("update account_roles set active=false where user_id=$1::uuid", [admin.accountId]);
    expect((await call(`/api/admin/physical-refunds/${refundId}`, "GET", undefined, undefined, "admin")).status).toBe(403);
    expect(fixture.calls).toEqual([]);
  });
});
