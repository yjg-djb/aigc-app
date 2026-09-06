import { afterSaleFingerprint } from "../../context/after-sales.ts";
import type { WechatpayRefundNotificationRepository } from "../../context/wechatpay-refund-notification.ts";
import type { WechatpayRefundPrepared } from "../../context/wechatpay-refund-command.ts";
import type { WechatpayRefundNotification } from "../../integrations/wechatpay-refund-notification.ts";
import type { WechatpayRefundObservation } from "../../integrations/wechatpay-refund.ts";
import type { Database } from "../../core/database.ts";

type Row = Record<string, unknown>;
const fail = () => Object.assign(new Error("微信退款通知与本地权威记录不一致"), { code: "WECHATPAY_REFUND_NOTIFICATION_CONFLICT", statusCode: 409, expose: true });
function fingerprint(value: WechatpayRefundNotification) {
  const semantic = Object.fromEntries(Object.entries(value).filter(([key]) => !["signedAt", "payloadHash", "signatureKeyId"].includes(key)));
  return afterSaleFingerprint(semantic);
}
/** Durable notification inbox in immutable financial events; no callback-driven financial projection. */
export function createPostgresWechatpayRefundNotificationRepository(database: Database): WechatpayRefundNotificationRepository {
  return {
    record(input) {
      const notification = structuredClone(input), refundId = notification.localRefundId;
      const source = `wechatpay-refund-notification:${notification.merchantId}:${notification.eventId}`, hash = fingerprint(notification);
      return database.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [source]);
        const pointer = (await tx.query<Row>("select after_sale_id,payment_id from payment_refunds where id=$1::uuid", [refundId])).rows[0];
        if (!pointer) throw fail();
        const sale = (await tx.query<Row>("select * from after_sale_requests where id=$1::uuid for update", [pointer.after_sale_id])).rows[0];
        const payment = (await tx.query<Row>("select * from payments where id=$1::uuid for update", [pointer.payment_id])).rows[0];
        const refund = (await tx.query<Row>("select * from payment_refunds where id=$1::uuid for update", [refundId])).rows[0];
        const prepared = (await tx.query<Row>("select metadata from payment_refund_events where refund_id=$1::uuid and source_event_key=$2", [refundId, `wechatpay-refund-v1:${refundId}:prepared`])).rows[0]?.metadata as WechatpayRefundPrepared | undefined;
        if (!sale || !payment || !refund || !prepared || prepared.refundId !== refundId || refund.provider !== "wechatpay" || payment.provider !== "wechatpay"
          || refund.after_sale_id !== sale.id || refund.payment_id !== payment.id || refund.order_id !== sale.order_id || payment.order_id !== sale.order_id
          || !["processing", "succeeded"].includes(String(refund.status)) || !["refund_processing", "refund_confirmed"].includes(String(sale.status))
          || refund.currency !== "CNY" || payment.currency !== "CNY") throw fail();
        const request = prepared.request;
        const { fingerprint: savedFingerprint, ...content } = prepared;
        if (afterSaleFingerprint(content) !== savedFingerprint || prepared.policy.merchantId !== notification.merchantId
          || request.localRefundId !== refundId || request.localPaymentId !== payment.id || request.orderId !== sale.order_id
          || request.providerPaymentId !== notification.providerPaymentId || payment.provider_payment_id !== notification.providerPaymentId
          || request.transactionId !== notification.transactionId || request.totalMinor !== notification.totalMinor || Number(payment.amount_minor) !== notification.totalMinor
          || request.refundMinor !== notification.refundMinor || Number(String(refund.amount).replace(".", "")) !== notification.refundMinor
          || (refund.provider_refund_id && refund.provider_refund_id !== notification.providerRefundId)) throw fail();
        if (!(await tx.query("select id from payment_refund_events where refund_id=$1::uuid and source_event_key=$2", [refundId, `wechatpay-refund-v1:${refundId}:dispatched`])).rows.length) throw fail();
        const latest = (await tx.query<Row>("select metadata from payment_refund_events where refund_id=$1::uuid and event_type='wechatpay_candidate_observation' order by (metadata->>'revision')::bigint desc limit 1", [refundId])).rows[0]?.metadata as { observation: WechatpayRefundObservation } | undefined;
        if (latest && latest.observation.providerRefundId !== notification.providerRefundId) throw fail();
        const other = (await tx.query<Row>("select metadata->'notification'->>'providerRefundId' as provider_refund_id from payment_refund_events where refund_id=$1::uuid and event_type='wechatpay_refund_notification' limit 1", [refundId])).rows[0];
        if (other && other.provider_refund_id !== notification.providerRefundId) throw fail();
        const replay = (await tx.query<Row>("select refund_id,metadata from payment_refund_events where source_event_key=$1", [source])).rows[0];
        const terminal = refund.status === "succeeded";
        if (replay) {
          if (replay.refund_id !== refundId || (replay.metadata as Row).fingerprint !== hash) throw fail();
          return { refundId, replayed: true, terminal };
        }
        await tx.query(`insert into payment_refund_events(refund_id,after_sale_id,source_event_key,event_type,provider,provider_event_id,signature_verified,payload_hash,occurred_at,metadata)
          values($1::uuid,$2::uuid,$3,'wechatpay_refund_notification','wechatpay',$4,true,$5,$6::timestamptz,$7::jsonb)`,
        [refundId, sale.id, source, notification.eventId, notification.payloadHash, notification.createdAt, JSON.stringify({ fingerprint: hash, notification, receivedAfterSettlement: terminal })]);
        return { refundId, replayed: false, terminal };
      });
    },
    async pending(merchantId, limit) {
      if (!/^[0-9]{1,32}$/u.test(merchantId) || !Number.isInteger(limit) || limit < 1 || limit > 50) throw fail();
      const rows = (await database.query<Row>(`select e.refund_id,min(e.received_at) as first_received from payment_refund_events e
        join payment_refunds r on r.id=e.refund_id where e.event_type='wechatpay_refund_notification' and e.provider='wechatpay'
        and e.signature_verified=true and e.metadata->'notification'->>'merchantId'=$1 and r.status='processing'
        group by e.refund_id order by first_received,e.refund_id limit $2`, [merchantId, limit])).rows;
      return rows.map(row => String(row.refund_id));
    },
  };
}
