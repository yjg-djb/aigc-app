import type { Database } from "../../core/database.ts";
import { paymentError, type PaymentRepository } from "../../context/payment.ts";
import { createPostgresPaymentRepository } from "./payment-repository.ts";

/** Conservative candidate policy: one original intent per order, including unknown/failed sends.
 * A new key or channel requires a separately approved business policy, never automatic fallback. */
export function createPostgresPhysicalCommercePaymentRepository(database: Database,
  alerts: Parameters<typeof createPostgresPaymentRepository>[1], isolatedAccounting = false): PaymentRepository & { reserveOriginalIntent: PaymentRepository["reserveIntent"] } {
  const base = createPostgresPaymentRepository(database, alerts, isolatedAccounting);
  return { ...base, reserveOriginalIntent(userId, orderId, input, key, fingerprint) {
    return database.run(async tx => {
      // Keep the generic reservation lock order to serialize with existing callers too.
      await tx.query("select set_config('app.account_id',$1,true)", [userId]);
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`payment-intent:${userId}:${key}`]);
      const owned = await tx.query("select id from orders where id=$1::uuid and user_id=$2::uuid for update", [orderId, userId]);
      if (owned.rows.length !== 1) throw paymentError("订单不存在", 404, "ORDER_NOT_FOUND");
      const existing = (await tx.query<{ provider: string; idempotency_key: string; status: string }>("select provider,idempotency_key,status from payments where order_id=$1::uuid limit 2", [orderId])).rows;
      if (existing.length > 1 || existing.some(row => row.provider !== input.provider || row.idempotency_key !== key)) {
        if (existing.length === 1 && existing[0]!.status === "failed") throw paymentError("失败意图后的新支付请求尚未开放，请核对原状态", 409, "PHYSICAL_COMMERCE_NEW_INTENT_POLICY_REQUIRED");
        throw paymentError("必须恢复原支付渠道和原幂等键", 409, "PHYSICAL_COMMERCE_ORIGINAL_INTENT_REQUIRED");
      }
      // Reuse normalization, amount authority and insertion inside this same transaction.
      const scoped: Database = { query: (sql, values) => tx.query(sql, values), run: operation => operation(tx), health: () => database.health(), close: async () => { throw new Error("Transaction facade cannot close database"); } };
      return createPostgresPaymentRepository(scoped, alerts).reserveIntent(userId, orderId, input, key, fingerprint);
    });
  } };
}
