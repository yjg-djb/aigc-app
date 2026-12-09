import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";

/**
 * Explicit additive overlay allowing `buyer_cancelled` in `public.order_lifecycle_events`
 * without altering the frozen 0093/0149 migration ledger.
 * Restricted deployments apply this same block inside `ops/consumer-web-runtime-20261206/install-web-consumer-checkout.sql`.
 */
export const orderCancelLifecycleOverlaySql = `
DO $lifecycle_constraint$
DECLARE
  rec record;
BEGIN
  IF to_regclass('public.order_lifecycle_events') IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.order_lifecycle_events'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%buyer_cancelled%'
  ) THEN
    FOR rec IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.order_lifecycle_events'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%event_type%'
    LOOP
      EXECUTE format('ALTER TABLE public.order_lifecycle_events DROP CONSTRAINT %I', rec.conname);
    END LOOP;
    ALTER TABLE public.order_lifecycle_events
      ADD CONSTRAINT order_lifecycle_events_event_type_check
      CHECK (event_type IN ('pending_payment_expired','buyer_cancelled'));
  END IF;
END $lifecycle_constraint$;
`;

export const orderCancelLifecycleOverlayChecksum = createHash("sha256").update(orderCancelLifecycleOverlaySql).digest("hex");

export async function verifyOrderCancelLifecycleOverlay(database: Database | QueryExecutor): Promise<void> {
  const row = (await database.query<{ ready: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = to_regclass('public.order_lifecycle_events')
        AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%buyer_cancelled%'
    ) AS ready
  `)).rows[0];
  if (row?.ready !== true) {
    throw Object.assign(
      new Error("订单取消生命周期约束尚未升级，请先运行 order-cancel-lifecycle-schema 安装"),
      { statusCode: 503, code: "ORDER_CANCEL_LIFECYCLE_SCHEMA_REQUIRED", expose: true },
    );
  }
}

export async function installOrderCancelLifecycleOverlay(database: Database | QueryExecutor): Promise<void> {
  await database.query(orderCancelLifecycleOverlaySql);
}
