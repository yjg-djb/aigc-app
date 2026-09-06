import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { paymentFingerprint, type PaymentRepository } from "../../server/context/payment.ts";
import { createAlipayAppActionRoutes } from "../../server/api/routes/alipay-app-action-routes.ts";
import { createAlipayAppActionReader } from "../../server/orchestration/alipay-app-action-reader.ts";
import { createAlipayOrderService } from "../../server/orchestration/alipay-order-service.ts";
import { createPostgresAlipayOrderRepository } from "../../server/storage/postgres/alipay-order-repository.ts";
import { alipayOptions } from "./alipay-app.ts";

export function registerAlipayActionReaderContracts(context: () => { database: Database; repository: PaymentRepository; userId: string }, target: () => Promise<{ orderId: string }>) {
  const options = alipayOptions(), subject = "Synthetic order";
  async function setup(prepare = true, provider = "alipay") {
    const { database, repository, userId } = context(), { orderId } = await target(), key = randomUUID(), fingerprint = paymentFingerprint({ orderId, provider });
    const reserved = await repository.reserveIntent(userId, orderId, { provider }, key, fingerprint);
    const request = { localPaymentId: reserved.attempt.id, orderId, orderNo: reserved.order.orderNo, provider, amountMinor: 10000, currency: "CNY", expiresAt: reserved.order.paymentDueAt, idempotencyKey: key };
    const orders = (db = database) => createAlipayOrderService(createPostgresAlipayOrderRepository(db), options);
    const result = prepare ? await orders().prepare(userId, fingerprint, request, subject) : null;
    const principal = { accountId: userId, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "consumer" as const, assuranceLevel: null, authenticationMethods: [] };
    const reader = createAlipayAppActionReader(repository, orders(), () => subject);
    const rows = async () => (await database.query("select status,metadata,client_action,provider_payment_id,provider_expires_at from payments where id=$1::uuid", [request.localPaymentId])).rows;
    return { database, repository, userId, orderId, key, request, principal, result, orders, reader, rows, read: () => reader.read(principal, orderId, key) };
  }
  it("Alipay authenticated candidate route recovers the original string across instances and exposes only the handoff DTO", async () => {
    const s = await setup(), before = await s.rows(), req = new IncomingMessage(new Socket()), res = new ServerResponse(req); req.method = "GET";
    const send = vi.fn(), url = new URL(`https://candidate.example.test/api/orders/${s.orderId}/payment-intents/by-idempotency/${s.key}/alipay-app-action`);
    const route = createAlipayAppActionRoutes({ service: s.reader, authenticate: async () => s.principal, send });
    expect(await route({ req, res, url })).toBe(true);
    const expected = { status: "ready", action: { version: 1, type: "alipay_app", localPaymentId: s.request.localPaymentId, orderId: s.orderId, idempotencyKey: s.key, providerPaymentId: s.result!.command!.reference.providerPaymentId, issuedAt: s.result!.command!.signedAt, expiresAt: s.result!.command!.effectiveExpiresAt, parameters: { orderString: s.result!.command!.orderString } } };
    expect(send).toHaveBeenCalledWith(res, 200, expected); expect(res.getHeader("Cache-Control")).toBe("no-store, private");
    expect(await createAlipayAppActionReader(s.repository, s.orders(), () => subject).read(s.principal, s.orderId, s.key)).toEqual(expected);
    expect(await s.rows()).toEqual(before); expect((await s.repository.authority(s.userId, s.orderId))?.order.paymentStatus).toBe("unpaid");
  });
  it("Alipay action read hides another account's original key", async () => {
    const s = await setup(), before = await s.rows(); await expect(s.reader.read({ ...s.principal, accountId: randomUUID() }, s.orderId, s.key)).rejects.toMatchObject({ code: "PAYMENT_INTENT_NOT_FOUND" }); expect(await s.rows()).toEqual(before);
  });
  it("Alipay action read never substitutes a newer intent for the requested original key", async () => {
    const s = await setup(), second = randomUUID(); await s.repository.reserveIntent(s.userId, s.orderId, { provider: "alipay" }, second, paymentFingerprint({ orderId: s.orderId, provider: "alipay" }));
    await expect(s.reader.read(s.principal, s.orderId, randomUUID())).rejects.toMatchObject({ code: "PAYMENT_INTENT_NOT_FOUND" });
    expect(await s.reader.read(s.principal, s.orderId, second)).toEqual({ status: "reconciliation_required", action: null }); expect((await s.read()).action?.idempotencyKey).toBe(s.key);
  });
  it("Alipay GET does not prepare an unbound attempt or create a query job", async () => {
    const s = await setup(false), before = await s.rows(); expect(await s.read()).toEqual({ status: "reconciliation_required", action: null }); expect(await s.rows()).toEqual(before);
    expect((await s.database.query("select id from payment_query_jobs where payment_id=$1::uuid", [s.request.localPaymentId])).rows).toHaveLength(0);
  });
  it("Alipay action reader rejects a different provider even on an owned order", async () => {
    const s = await setup(false, "wechatpay"); await expect(s.read()).rejects.toMatchObject({ code: "PAYMENT_INTENT_ORDER_MISMATCH" });
  });
  it("Alipay action reader binds the trusted title policy to the persisted original context", async () => {
    const s = await setup(), before = await s.rows(), reader = createAlipayAppActionReader(s.repository, s.orders(), () => "Changed title");
    await expect(reader.read(s.principal, s.orderId, s.key)).rejects.toMatchObject({ code: "ALIPAY_ORDER_CONFLICT" }); expect(await s.rows()).toEqual(before);
  });
  it("Alipay locked recovery suppresses an action when payment settles after the initial snapshot", async () => {
    const s = await setup(); const repository = { ...s.repository, authority: async (user: string, order: string) => {
      const snapshot = await s.repository.authority(user, order); await s.database.query("update payments set status='succeeded' where id=$1::uuid", [s.request.localPaymentId]); return snapshot;
    } };
    expect(await createAlipayAppActionReader(repository, s.orders(), () => subject).read(s.principal, s.orderId, s.key)).toEqual({ status: "reconciliation_required", action: null });
    expect((await s.rows())[0]?.status).toBe("succeeded");
  });
  it("Alipay locked recovery rejects amount changes after the initial authoritative snapshot", async () => {
    const s = await setup(); const repository = { ...s.repository, authority: async (user: string, order: string) => {
      const snapshot = await s.repository.authority(user, order); await s.database.query("update orders set total=101 where id=$1::uuid", [s.orderId]); return snapshot;
    } };
    await expect(createAlipayAppActionReader(repository, s.orders(), () => subject).read(s.principal, s.orderId, s.key)).rejects.toMatchObject({ code: "ALIPAY_ORDER_CONFLICT" });
  });
  it("Alipay action read preserves the database expiry gate instead of renewing the original string", async () => {
    const s = await setup(), before = await s.rows();
    const db: Database = { query: (sql, params) => s.database.query(sql, params), health: () => s.database.health(), close: () => s.database.close(), run: operation => s.database.run(tx => operation({ query: (sql, params) => sql === "select clock_timestamp() as at" ? tx.query("select $1::timestamptz as at", [new Date(Date.parse(s.result!.command!.effectiveExpiresAt) - 59999).toISOString()]) : tx.query(sql, params) })) };
    expect(await createAlipayAppActionReader(s.repository, s.orders(db), () => subject).read(s.principal, s.orderId, s.key)).toEqual({ status: "reconciliation_required", action: null }); expect(await s.rows()).toEqual(before);
  });
}
