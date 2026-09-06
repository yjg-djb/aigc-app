import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { createPostgresWechatpayPrepayRepository } from "../../server/storage/postgres/wechatpay-prepay-repository.ts";

it("preserves PostgreSQL Date milliseconds when matching the authoritative order deadline", async () => {
  const due = new Date("2026-09-06T12:00:00.789Z"), userId = randomUUID(), fingerprint = "a".repeat(64);
  const request = { localPaymentId: randomUUID(), orderId: randomUUID(), orderNo: "SYNTHETIC-1", provider: "wechatpay",
    amountMinor: 10000, currency: "CNY", expiresAt: due.toISOString(), idempotencyKey: randomUUID() };
  const query = vi.fn().mockResolvedValueOnce({ rows: [], rowCount: 1 }).mockResolvedValueOnce({ rows: [{
    id: request.localPaymentId, order_id: request.orderId, provider: "wechatpay", amount_minor: "10000", currency: "CNY",
    request_fingerprint: fingerprint, metadata: {}, provider_payment_id: null }], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [{ id: request.orderId, order_no: request.orderNo, total_minor: "10000", currency: "CNY", payment_due_at: due }], rowCount: 1 });
  const database: Database = { query, run: async operation => operation({ query } satisfies QueryExecutor),
    health: async () => ({ configured: true, reachable: true, database: "synthetic", latencyMs: 0 }), close: async () => {} };
  const repository = createPostgresWechatpayPrepayRepository(database);
  await expect(repository.recover({ userId, fingerprint, request, merchantId: "1900000001", contextHash: "b".repeat(64) })).resolves.toBeNull();
});
