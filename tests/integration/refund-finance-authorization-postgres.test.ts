// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresPaymentRepository } from "../../server/storage/postgres/payment-repository.ts";
import { createAlipayRefundBusinessFixture } from "../fixtures/alipay-refund-business-contracts.ts";
import { createWechatpayRefundBusinessFixture } from "../fixtures/wechatpay-refund-business-contracts.ts";
import { createAlipayRefundCandidate } from "../../server/orchestration/alipay-refund-candidate.ts";
import { createWechatpayRefundCandidate } from "../../server/orchestration/wechatpay-refund-candidate.ts";
import { createAlipayRefundCandidateRoutes } from "../../server/api/routes/alipay-refund-candidate-routes.ts";
import { createWechatpayRefundCandidateRoutes } from "../../server/api/routes/wechatpay-refund-candidate-routes.ts";
import { createWechatpayRefundNotificationFixture } from "../fixtures/wechatpay-refund-notification.ts";
import { physicalCommerceRepositories } from "../fixtures/physical-commerce-candidate.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";

const url = process.env.AFTER_SALES_TEST_DATABASE_URL, suite = url ? describe : describe.skip;
const databaseName = `refund_finance_test_${randomUUID().replaceAll("-", "")}`;
let root: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>, created = false;
let sales: ReturnType<typeof createPostgresAfterSalesRepository>, payments: ReturnType<typeof createPostgresPaymentRepository>;
const person = (role: IdentityPrincipal["role"]): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-finance",
  email: null, displayName: "Synthetic", avatarUrl: null, role, assuranceLevel: role === "admin" ? "aal2" : "aal1", authenticationMethods: [] });
const buyer = person("consumer"), merchant = person("merchant"), storeId = randomUUID();
const context = () => ({ database: db, repository: payments, userId: buyer.accountId, storeId });
async function order() {
  const orderId = randomUUID(), fulfillmentId = randomUUID();
  await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at)
    values($1,$2,$3,'pending_payment','unpaid',100,100,'CNY',$4,repeat('a',64),now()+interval '30 minutes')`, [orderId, `OD-${orderId}`, buyer.accountId, randomUUID()]);
  await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic store','pending_payment',100)", [fulfillmentId, orderId, storeId]);
  return { orderId, fulfillmentId };
}
async function setup(provider: "alipay" | "wechatpay") {
  const repos = physicalCommerceRepositories(db), common = { reason: "Synthetic refund", workerId: "finance-test" };
  const s = provider === "alipay" ? await createAlipayRefundBusinessFixture(context, order)() : await createWechatpayRefundBusinessFixture(context, order)();
  // Channel-specific options are paired with their own fixture without weakening their types.
  const candidate = "sellerId" in s.options
    ? createAlipayRefundCandidate({ ...repos.alipay.refunds, platform: s.platform }, { ...s.options, ...common })
    : createWechatpayRefundCandidate({ ...repos.wechatpay.refunds, platform: s.platform }, { ...s.options, apiV3Key: createWechatpayRefundNotificationFixture().options.apiV3Key, ...common });
  async function api(action: "prepare" | "list" | "read" | "recheck", refundId: string = randomUUID(), key: string = s.intent) {
    const path = action === "prepare" ? `/api/admin/after-sales/${s.saleId}/${provider}-refund` : `/api/admin/${provider}-refunds${action === "list" ? "" : `/${refundId}${action === "recheck" ? "/recheck" : ""}`}`;
    const response = { statusCode: 0, payload: undefined as unknown, setHeader() {} };
    const deps = { candidate, authenticate: async () => s.principal, readJsonBody: async () => action === "recheck" ? { note: "Synthetic reviewed evidence" } : {},
      send(res: ServerResponse, status: number, body: unknown) { res.statusCode = status; response.payload = body; } };
    const route = provider === "alipay" ? createAlipayRefundCandidateRoutes(deps) : createWechatpayRefundCandidateRoutes({ ...deps, candidate: { ...candidate, notifications: { receive: async () => { throw Error("Unexpected webhook"); } } } });
    await route({ req: { method: action === "list" || action === "read" ? "GET" : "POST", headers: { "idempotency-key": key } } as unknown as IncomingMessage,
      res: response as unknown as ServerResponse, url: new URL(path, "https://example.test") });
    return response;
  }
  return { ...s, candidate, api };
}
async function facts(saleId: string) {
  return (await db.query(`select status,version,(select count(*)::int from payment_refunds where after_sale_id=$1) refunds,
    (select count(*)::int from payment_refund_events where after_sale_id=$1) events,
    (select count(*)::int from after_sale_idempotency where response_id=$1) receipts from after_sale_requests where id=$1`, [saleId])).rows[0];
}
suite.sequential("current refund finance grants with PostgreSQL", () => {
  beforeAll(async () => {
    const connection = new URL(url!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)) throw Error("Finance tests require loopback PostgreSQL");
    root = createPostgresDatabase({ connectionString: connection.toString() }); await root.query(`create database ${databaseName}`); created = true;
    connection.pathname = `/${databaseName}`; db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, postgresSchemaMigrations); sales = createPostgresAfterSalesRepository(db);
    payments = createPostgresPaymentRepository(db, { deploymentScope: "synthetic-finance", providerCode: "unconfigured" });
    for (const actor of [buyer, merchant]) await sales.ensurePrincipal(actor);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic store',$3,'merchant','active')", [storeId, merchant.accountId, `store-${storeId}`]);
  }, 90_000);
  afterAll(async () => { await db?.close(); if (root) { try { if (created) await root.query(`drop database ${databaseName}`); } finally { await root.close(); } } });

  describe.each(["alipay", "wechatpay"] as const)("%s", provider => {
    it.each(["unassigned", "order_operator", "expired", "revoked"])("rejects %s at routes and the direct business service without writes", async role => {
      const s = await setup(provider);
      if (role === "unassigned") await db.query("delete from platform_admin_role_assignments where user_id=$1", [s.adminId]);
      if (role === "order_operator") await db.query("update platform_admin_role_assignments set role='order_operator' where user_id=$1", [s.adminId]);
      if (role === "expired") await db.query("update platform_admin_role_assignments set expires_at=now()-interval '1 second' where user_id=$1", [s.adminId]);
      if (role === "revoked") await db.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1", [s.adminId]);
      const before = await facts(s.saleId);
      for (const action of ["prepare", "list", "read", "recheck"] as const) await expect(s.api(action)).rejects.toMatchObject({ statusCode: 403, code: "PLATFORM_PERMISSION_DENIED" });
      await expect(s.service().prepare(s.principal, s.saleId, s.intent)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
      expect(await facts(s.saleId)).toEqual(before); expect(s.calls).toEqual([]);
      if (role === "unassigned") expect((await db.query("select role from platform_admin_role_assignments where user_id=$1", [s.adminId])).rows).toEqual([]);
    });
    it("allows auditor reads but refuses prepare and recheck", async () => {
      const s = await setup(provider), prepared = await s.prepare();
      await db.query("update platform_admin_role_assignments set role='auditor' where user_id=$1", [s.adminId]);
      expect((await s.api("list")).statusCode).toBe(200); expect((await s.api("read", prepared.refundId)).statusCode).toBe(200);
      const before = await facts(s.saleId);
      for (const action of ["prepare", "recheck"] as const) await expect(s.api(action, prepared.refundId)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
      expect(await facts(s.saleId)).toEqual(before); expect(s.calls).toEqual([]);
    });
    it("revocation blocks existing receipt replays while accepted work still reconciles", async () => {
      const s = await setup(provider), first = await s.api("prepare"), prepared = first.payload as { refundId: string };
      expect((await s.api("prepare")).payload).toMatchObject({ refundId: prepared.refundId, replayed: true });
      s.lose();
      await expect(s.service().reconcile(prepared.refundId)).rejects.toMatchObject({ code: provider === "alipay" ? "ALIPAY_REFUND_OUTCOME_UNKNOWN" : "WECHATPAY_REFUND_OUTCOME_UNKNOWN" });
      const reviewKey = randomUUID();
      await s.api("recheck", prepared.refundId, reviewKey); await s.api("recheck", prepared.refundId, reviewKey);
      await db.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1", [s.adminId]);
      const before = await facts(s.saleId);
      await expect(s.api("prepare")).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
      await expect(s.api("recheck", prepared.refundId, reviewKey)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
      expect(await facts(s.saleId)).toEqual(before);
      s.state(provider === "alipay" ? "REFUND_SUCCESS" : "SUCCESS");
      expect((await s.service().reconcile(prepared.refundId)).status).toBe("succeeded");
    });
    it.each(["prepare_refund", "retry_refund"])("generic %s also rejects a revoked real grant", async action => {
      const s = await setup(provider);
      await db.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1", [s.adminId]);
      const service = createAfterSalesService(sales, { provider: "stripe", configured: false, async requestRefund() { throw Error("Unexpected network"); }, verifyWebhook() { return { ignored: true }; } }, s.platform);
      await expect(service.transition(s.principal, "platform", s.saleId, { action, note: "Synthetic reviewed evidence", idempotencyKey: s.intent }, s.intent)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    });
  });
});
