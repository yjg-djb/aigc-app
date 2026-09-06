import { randomUUID, verify } from "node:crypto";
import { expect, it } from "vitest";
import { paymentFingerprint, type PaymentRepository, type ProviderIntentRequest } from "../../server/context/payment.ts";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { createAlipayOrderService } from "../../server/orchestration/alipay-order-service.ts";
import { createPostgresAlipayOrderRepository } from "../../server/storage/postgres/alipay-order-repository.ts";
import { alipayAppKeys, alipayOptions, alipayPlatformKeys } from "./alipay-app.ts";

export function registerAlipayOrderContracts(context: () => { database: Database; repository: PaymentRepository; userId: string }, target: () => Promise<{ orderId: string }>) {
  const options = alipayOptions();
  function service(database = context().database, overrides: Partial<typeof options> = {}) {
    return createAlipayOrderService(createPostgresAlipayOrderRepository(database), { ...options, ...overrides });
  }
  async function setup() {
    const { database, repository, userId } = context(), { orderId } = await target(), key = randomUUID();
    const fingerprint = paymentFingerprint({ orderId, provider: "alipay" });
    const reserved = await repository.reserveIntent(userId, orderId, { provider: "alipay" }, key, fingerprint);
    const request: ProviderIntentRequest = { localPaymentId: reserved.attempt.id, orderId, orderNo: reserved.order.orderNo, provider: "alipay", amountMinor: 10000, currency: "CNY", expiresAt: reserved.order.paymentDueAt, idempotencyKey: key };
    return { database, repository, userId, request, fingerprint,
      prepare: () => service().prepare(userId, fingerprint, request, "Synthetic order"),
      recover: () => service().recover(userId, fingerprint, request, "Synthetic order"),
      row: async () => (await database.query("select provider_payment_id,provider_expires_at,metadata,client_action,status from payments where id=$1::uuid", [request.localPaymentId])).rows[0]!,
    };
  }
  function wrap(database: Database, query: (tx: QueryExecutor) => QueryExecutor): Database {
    return { query: (sql, params) => database.query(sql, params), health: () => database.health(), close: () => database.close(), run: operation => database.run(tx => operation(query(tx))) };
  }
  it("Alipay order journal atomically stores a verifiable original string/reference/job without public leakage or paid state", async () => {
    const s = await setup(), result = await s.prepare(); expect(result).toMatchObject({ status: "ready", replayed: false });
    const command = result.command!, params = new URLSearchParams(command.orderString), signature = params.get("sign")!; params.delete("sign");
    const canonical = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join("&");
    expect(verify("RSA-SHA256", Buffer.from(canonical), alipayAppKeys.publicKey, Buffer.from(signature, "base64"))).toBe(true);
    expect(await s.row()).toMatchObject({ provider_payment_id: command.reference.providerPaymentId, status: "pending", client_action: {}, metadata: { phase: "reserved", alipay_app_order: { version: 1, command } } });
    expect((await s.database.query("select id from payment_query_jobs where payment_id=$1::uuid", [s.request.localPaymentId])).rows).toHaveLength(1);
    const authority = await s.repository.authority(s.userId, s.request.orderId);
    expect(authority?.order.paymentStatus).toBe("unpaid"); expect(JSON.stringify(authority)).not.toContain(command.orderString); expect(JSON.stringify(authority)).not.toContain("alipay_app_order");
    expect(JSON.stringify(await s.row())).not.toContain("PRIVATE KEY");
  });
  it("Alipay concurrent instances commit one original signed string and restart recovers identical bytes", async () => {
    const s = await setup(), results = await Promise.all([s.prepare(), s.prepare()]);
    expect(results.map(item => item.replayed).sort()).toEqual([false, true]); expect(results[0]!.command).toEqual(results[1]!.command);
    expect(await s.recover()).toEqual({ ...results[0], replayed: true });
    expect((await s.repository.authority(s.userId, s.request.orderId))?.attempts).toHaveLength(1);
  });
  it("Alipay response loss after commit recovers the persisted string on the original attempt", async () => {
    const s = await setup(), base = wrap(s.database, tx => tx);
    const lost: Database = { ...base, run: async operation => { await base.run(operation); throw new Error("synthetic lost commit response"); } };
    await expect(service(lost).prepare(s.userId, s.fingerprint, s.request, "Synthetic order")).rejects.toThrow("lost commit response");
    const before = await s.row(), recovered = await s.prepare(); expect(recovered).toMatchObject({ status: "ready", replayed: true }); expect(await s.row()).toEqual(before);
    expect(recovered.command).toEqual((before.metadata as { alipay_app_order: { command: unknown } }).alipay_app_order.command);
  });
  it("Alipay query-job failure rolls back the journal/reference and retries safely before any channel request", async () => {
    const s = await setup(), failed = wrap(s.database, tx => ({ query: (sql, params) => { if (sql.startsWith("insert into payment_query_jobs")) throw new Error("synthetic job failure"); return tx.query(sql, params); } }));
    await expect(service(failed).prepare(s.userId, s.fingerprint, s.request, "Synthetic order")).rejects.toThrow("job failure");
    expect(await s.row()).toMatchObject({ provider_payment_id: null, metadata: { phase: "reserved" } }); expect((await s.row()).metadata).not.toHaveProperty("alipay_app_order");
    expect((await s.database.query("select id from payment_query_jobs where payment_id=$1::uuid", [s.request.localPaymentId])).rows).toHaveLength(0);
    expect(await s.prepare()).toMatchObject({ status: "ready", replayed: false });
  });
  it.each(["owner", "key", "fingerprint", "order", "amount", "expiry"] as const)("Alipay recovery rejects changed original %s without mutation", async field => {
    const s = await setup(); await s.prepare(); const before = await s.row(), request = { ...s.request };
    if (field === "key") request.idempotencyKey = randomUUID(); if (field === "order") request.orderId = randomUUID();
    if (field === "amount") request.amountMinor++; if (field === "expiry") request.expiresAt = new Date(Date.parse(request.expiresAt!) + 60000).toISOString();
    await expect(service().prepare(field === "owner" ? randomUUID() : s.userId, field === "fingerprint" ? "b".repeat(64) : s.fingerprint, request, "Synthetic order")).rejects.toMatchObject({ code: field === "owner" || field === "key" ? "PAYMENT_INTENT_NOT_FOUND" : "ALIPAY_ORDER_CONFLICT" });
    expect(await s.row()).toEqual(before);
  });
  it.each(["subject", "callback", "merchant", "key"] as const)("Alipay recovery rejects changed signing %s without replacing the original string", async field => {
    const s = await setup(); await s.prepare(); const before = await s.row();
    const overrides = field === "callback" ? { notifyUrl: "https://changed.example.test/notify" } : field === "merchant" ? { sellerId: "2088000000000002" } : field === "key" ? { appPrivateKeyPem: alipayPlatformKeys.privateKey.export({ type: "pkcs8", format: "pem" }).toString() } : {};
    await expect(service(s.database, overrides).prepare(s.userId, s.fingerprint, s.request, field === "subject" ? "Changed" : "Synthetic order")).rejects.toMatchObject({ code: "ALIPAY_ORDER_CONFLICT" }); expect(await s.row()).toEqual(before);
  });
  it("Alipay settled order withholds cashier data while preserving the original journal", async () => {
    const s = await setup(); await s.prepare(); const before = await s.row();
    await s.database.query("update payments set status='refunded' where id=$1::uuid", [s.request.localPaymentId]);
    expect(await s.recover()).toEqual({ status: "reconciliation_required", command: null, replayed: true });
    expect((await s.row()).metadata).toEqual(before.metadata); expect((await s.row()).status).toBe("refunded");
  });
  it("Alipay database-time expiry gate withholds the original string without extending its deadline", async () => {
    const s = await setup(), result = await s.prepare(), before = await s.row();
    const nearExpiry = wrap(s.database, tx => ({ query: (sql, params) => sql === "select clock_timestamp() as at" ? tx.query("select $1::timestamptz as at", [new Date(Date.parse(result.command!.effectiveExpiresAt) - 59999).toISOString()]) : tx.query(sql, params) }));
    expect(await service(nearExpiry).prepare(s.userId, s.fingerprint, s.request, "Synthetic order")).toEqual({ status: "reconciliation_required", command: null, replayed: true }); expect(await s.row()).toEqual(before);
  });
  it("Alipay minute-rounded expiry gate stops issuance before signing a nearly expired fresh attempt", async () => {
    const s = await setup(), before = await s.row(), expiry = Math.floor(Date.parse(s.request.expiresAt!) / 60000) * 60000;
    const nearExpiry = wrap(s.database, tx => ({ query: (sql, params) => sql === "select clock_timestamp() as at" ? tx.query("select $1::timestamptz as at", [new Date(expiry - 59999).toISOString()]) : tx.query(sql, params) }));
    expect(await service(nearExpiry).prepare(s.userId, s.fingerprint, s.request, "Synthetic order")).toEqual({ status: "reconciliation_required", command: null, replayed: false }); expect(await s.row()).toEqual(before);
  });
  it("Alipay recovery of an unprepared attempt is read-only", async () => {
    const s = await setup(), before = await s.row(); expect(await s.recover()).toEqual({ status: "reconciliation_required", command: null, replayed: false }); expect(await s.row()).toEqual(before);
  });
  it("Alipay existing reference without a journal cannot authorize regeneration", async () => {
    const s = await setup(); await s.database.query("update payments set provider_payment_id='legacy-unknown' where id=$1::uuid", [s.request.localPaymentId]); const before = await s.row();
    expect(await s.prepare()).toEqual({ status: "reconciliation_required", command: null, replayed: false }); expect(await s.row()).toEqual(before);
  });
  it("Alipay corrupted journal fails closed and does not return or replace signed data", async () => {
    const s = await setup(); await s.prepare(); await s.database.query("update payments set metadata=jsonb_set(metadata,'{alipay_app_order,command,orderString}','\"tampered\"'::jsonb) where id=$1::uuid", [s.request.localPaymentId]); const before = await s.row();
    await expect(s.recover()).rejects.toMatchObject({ code: "ALIPAY_ORDER_CONFLICT" }); expect(await s.row()).toEqual(before);
  });
}
