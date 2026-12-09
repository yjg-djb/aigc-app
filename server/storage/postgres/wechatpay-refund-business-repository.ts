import { afterSaleError, afterSaleFingerprint, assertAfterSaleAction, type AfterSaleRequest, type AfterSaleStatus } from "../../context/after-sales.ts";
import type { WechatpayRefundBusinessRepository, WechatpayRefundProjection } from "../../context/wechatpay-refund-business.ts";
import type { WechatpayRefundPrepared } from "../../context/wechatpay-refund-command.ts";
import type { WechatpayRefundObservation } from "../../integrations/wechatpay-refund.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { bindRefundInventoryAuthority, insertRefundInventoryAuthorityItems, loadRefundInventoryAuthority, applyRefundInventoryEffect } from "./refund-inventory-effects.ts";
import { prepareWechatpayRefundCommandTx } from "./wechatpay-refund-command-repository.ts";
import { lockRefundOrderProjection, projectSuccessfulRefundOrder } from "./refund-order-projection.ts";
import { afterSaleStatusNotificationPayload } from "./after-sale-notifications.ts";

type Row = Record<string, unknown>;
const fail = (code = "WECHATPAY_REFUND_BUSINESS_CONFLICT") => afterSaleError("微信退款授权或业务证据不可用，请核对权威状态", 409, code);
async function activeAdmin(tx: QueryExecutor, actorId: string) {
  const rows = (await tx.query(`select p.id from profiles p join account_roles r on r.user_id=p.id
    where p.id=$1::uuid and p.account_status='active' and r.role='admin' and r.active=true for share of p,r`, [actorId])).rows;
  if (rows.length !== 1) throw fail("WECHATPAY_REFUND_APPROVAL_UNAVAILABLE");
}
async function notify(tx: QueryExecutor, sale: Row, key: string, status: string) {
  const rawAmount = sale.approved_amount ?? sale.requested_amount;
  const approvedAmount = rawAmount == null ? null : Number(rawAmount);
  const payload = afterSaleStatusNotificationPayload({
    afterSaleId: String(sale.id),
    orderId: sale.order_id ? String(sale.order_id) : null,
    requestNo: sale.request_no ? String(sale.request_no) : null,
    status,
    approvedAmount: approvedAmount != null && Number.isFinite(approvedAmount) ? approvedAmount : null,
  });
  await tx.query(`insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
    values($1,'after_sale.updated','after_sale',$2::uuid,$3::uuid,$4::jsonb)`,
  [key, sale.id, sale.user_id, JSON.stringify(payload)]);
}

export function createPostgresWechatpayRefundBusinessRepository(database: Database): WechatpayRefundBusinessRepository {
  return {
    authorize(actorId, afterSaleId, idempotencyKey, policyInput) {
      const policy = structuredClone(policyInput), scope = `wechatpay-refund:${afterSaleId}`;
      const fingerprint = afterSaleFingerprint({ actorId, afterSaleId, policy, action: "prepare_wechatpay_refund" });
      return database.run(async tx => {
        await activeAdmin(tx, actorId);
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`after-sale:intent:${actorId}:${idempotencyKey}`]);
        const receipts = (await tx.query<Row>("select * from after_sale_idempotency where actor_id=$1::uuid and idempotency_key=$2::uuid limit 2", [actorId, idempotencyKey])).rows;
        if (receipts.length) {
          const receipt = receipts[0]!;
          if (receipts.length !== 1 || receipt.scope !== scope || receipt.request_fingerprint !== fingerprint) throw fail("AFTER_SALE_IDEMPOTENCY_CONFLICT");
          const refund = (await tx.query<Row>("select id from payment_refunds where id=$1::uuid and after_sale_id=$2::uuid and requested_by=$3::uuid and provider='wechatpay'", [receipt.response_id, afterSaleId, actorId])).rows[0];
          if (!refund) throw fail();
          return { refundId: String(refund.id), afterSaleId, replayed: true };
        }
        const sale = (await tx.query<Row>("select * from after_sale_requests where id=$1::uuid for update", [afterSaleId])).rows[0];
        if (!sale) throw fail("AFTER_SALE_NOT_FOUND");
        assertAfterSaleAction("platform", sale.status as AfterSaleStatus, sale.request_type as AfterSaleRequest["request_type"], "prepare_refund");
        const payments = (await tx.query<Row>("select * from payments where order_id=$1::uuid and status in('succeeded','partially_refunded') order by created_at,id limit 2 for update", [sale.order_id])).rows;
        if (payments.length !== 1 || payments[0]!.provider !== "wechatpay") throw fail("WECHATPAY_REFUND_PAYMENT_SOURCE_UNAVAILABLE");
        const payment = payments[0]!, amount = Number(sale.approved_amount);
        if (!Number.isFinite(amount) || amount <= 0 || amount > Number(sale.requested_amount)) throw fail("REFUND_AMOUNT_INVALID");
        if ((await tx.query("select id from payment_refunds where after_sale_id=$1::uuid for update", [afterSaleId])).rows.length) throw fail("REFUND_RECORD_ALREADY_EXISTS");
        const inventory = await bindRefundInventoryAuthority(tx, sale, amount);
        await tx.query("update after_sale_requests set status='refund_processing',refund_requested_at=now(),refund_due_at=now()+interval '24 hours',version=version+1,updated_at=now() where id=$1::uuid", [afterSaleId]);
        const refund = (await tx.query<Row>(`insert into payment_refunds(refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,requested_by,
          inventory_action,inventory_scope_kind,inventory_scope_order_item_id,inventory_scope_amount,inventory_expected_item_count,inventory_decision_reason,fulfillment_refund_complete,inventory_scope_fingerprint)
          values('RF'||to_char(clock_timestamp(),'YYYYMMDD')||lpad(nextval('refund_number_sequence')::text,10,'0'),$1::uuid,$2::uuid,$3::uuid,'wechatpay',$4,'CNY','processing',$5::uuid,$6,$7,$8::uuid,$9,$10,$11,$12,$13) returning *`,
        [afterSaleId, sale.order_id, payment.id, sale.approved_amount, actorId, inventory.action, inventory.scopeKind, inventory.orderItemId, inventory.scopeAmount, inventory.expectedItemCount, inventory.reason, inventory.fulfillmentRefundComplete, inventory.fingerprint])).rows[0]!;
        const refundId = String(refund.id);
        await insertRefundInventoryAuthorityItems(tx, refundId, inventory);
        // Same transaction: missing signed collection fact or oversubscribed amount rolls back every authorization write.
        await prepareWechatpayRefundCommandTx(tx, refundId, policy);
        await tx.query(`insert into after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id) values($1::uuid,$2,$3::uuid,$4,$5::uuid)`, [actorId, scope, idempotencyKey, fingerprint, refundId]);
        await tx.query(`insert into after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,source_event_key)
          values($1::uuid,$2::uuid,'platform','prepare_refund',$3,'refund_processing',$4,$5)`, [afterSaleId, actorId, sale.status, policy.reason, `wechatpay-refund-authorized:${refundId}`]);
        await notify(tx, sale, `wechatpay-refund-authorized:${refundId}`, "refund_processing");
        return { refundId, afterSaleId, replayed: false };
      });
    },
    applyLatest(refundId) {
      return database.run(async tx => {
        const pointer = (await tx.query<Row>("select after_sale_id,payment_id from payment_refunds where id=$1::uuid", [refundId])).rows[0];
        if (!pointer) throw fail("WECHATPAY_REFUND_RECORD_NOT_FOUND");
        const { sale, refund } = await lockRefundOrderProjection(tx, refundId, pointer);
        if (refund.provider !== "wechatpay") throw fail();
        const projected = (await tx.query<Row>("select metadata from payment_refund_events where refund_id=$1::uuid and source_event_key=$2", [refundId, `wechatpay-refund-applied:${refundId}`])).rows[0];
        if (projected) {
          if (refund.status !== "succeeded" || sale.status !== "refund_confirmed") throw fail();
          await projectSuccessfulRefundOrder(tx, String(sale.order_id), String(refund.payment_id));
          return { ...(projected.metadata as WechatpayRefundProjection), replayed: true };
        }
        const prepared = (await tx.query<Row>("select metadata from payment_refund_events where refund_id=$1::uuid and source_event_key=$2", [refundId, `wechatpay-refund-v1:${refundId}:prepared`])).rows[0]?.metadata as WechatpayRefundPrepared | undefined;
        if (!prepared || prepared.refundId !== refundId) throw fail();
        // Revalidate original payment/approval bindings under the same lock order, even for waiting observations.
        const checkpoint = await prepareWechatpayRefundCommandTx(tx, refundId, prepared.policy);
        const event = (await tx.query<Row>(`select * from payment_refund_events where refund_id=$1::uuid and provider='wechatpay'
          and event_type='wechatpay_candidate_observation' order by (metadata->>'revision')::bigint desc limit 1`, [refundId])).rows[0];
        const metadata = event?.metadata as { kind: string; revision: number; observation: WechatpayRefundObservation } | undefined;
        const observation = metadata?.observation;
        const waiting: WechatpayRefundProjection = { refundId, status: "waiting", replayed: false, inventoryDecision: null };
        if (!observation || metadata?.kind !== "observed") return waiting;
        if (!checkpoint.dispatched || event?.signature_verified !== true || observation.payloadHash !== event.payload_hash || metadata.revision !== checkpoint.revision) throw fail();
        if (observation.status === "PROCESSING") return waiting;
        if (observation.status !== "SUCCESS" || observation.channel !== "ORIGINAL") return { ...waiting, status: "reconciliation_required" };
        if (!observation.succeededAt || !Number.isFinite(Date.parse(observation.succeededAt))) throw fail();
        await loadRefundInventoryAuthority(tx, sale, refund);
        const sourceKey = `wechatpay-refund-applied:${refundId}`;
        const effect = await applyRefundInventoryEffect(tx, refund, sale, { providerEventId: sourceKey });
        await tx.query("update payment_refunds set status='succeeded',provider_refund_id=$2,completed_at=$3::timestamptz,updated_at=now() where id=$1::uuid", [refundId, observation.providerRefundId, observation.succeededAt]);
        await tx.query("update after_sale_requests set status='refund_confirmed',refund_confirmed_at=now(),resolved_at=now(),version=version+1,updated_at=now() where id=$1::uuid", [sale.id]);
        if (refund.fulfillment_refund_complete) await tx.query("update order_fulfillments set status='refunded',refunded_at=coalesce(refunded_at,now()),updated_at=now() where id=$1::uuid", [sale.fulfillment_id]);
        await tx.query(`update payments set status=case when (select coalesce(sum(amount),0) from payment_refunds where payment_id=$1::uuid and status='succeeded')>=amount then 'refunded' else 'partially_refunded' end,updated_at=now() where id=$1::uuid`, [refund.payment_id]);
        // Numeric arithmetic stays in Postgres; only write refund settlement entries when this fulfillment was already credited with a sale entry.
        const settled = Boolean((await tx.query<{ settled: boolean }>(
          "select exists(select 1 from store_settlement_entries where source_event_key='sale:'||$1::text) settled",
          [sale.fulfillment_id],
        )).rows[0]?.settled);
        if (settled) {
          const ledger = await tx.query(`insert into store_settlement_entries(store_id,order_id,fulfillment_id,payment_refund_id,entry_type,amount,currency,available_at,source_event_key,metadata)
            select s.id,$2::uuid,$3::uuid,$4::uuid,v.kind,v.amount,'CNY',now(),v.source,jsonb_build_object('commission_rate',s.commission_rate)
            from stores s cross join lateral(values('refund',round(-$5::numeric,2),'refund:'||$4::text),('commission_refund',round($5::numeric*s.commission_rate,2),'commission-refund:'||$4::text)) v(kind,amount,source)
            where s.id=$1::uuid returning id`, [sale.store_id, sale.order_id, sale.fulfillment_id, refundId, refund.amount]);
          if (ledger.rows.length !== 2) throw fail("WECHATPAY_REFUND_SETTLEMENT_WRITE_FAILED");
        }
        const result: WechatpayRefundProjection = { refundId, status: "succeeded", replayed: false, inventoryDecision: String(effect.decision_reason) };
        await tx.query(`insert into payment_refund_events(refund_id,after_sale_id,source_event_key,event_type,provider,signature_verified,payload_hash,occurred_at,metadata)
          values($1::uuid,$2::uuid,$3,'wechatpay_business_applied','wechatpay',true,$4,$5::timestamptz,$6::jsonb)`,
        [refundId, sale.id, sourceKey, observation.payloadHash, observation.succeededAt, JSON.stringify({ ...result, observationRevision: metadata.revision, observationEventId: event!.id })]);
        await tx.query(`insert into after_sale_events(request_id,actor_role,action,from_status,to_status,source_event_key) values($1::uuid,'provider','provider_succeeded','refund_processing','refund_confirmed',$2)`, [sale.id, sourceKey]);
        await projectSuccessfulRefundOrder(tx, String(sale.order_id), String(refund.payment_id));
        await notify(tx, sale, sourceKey, "refund_confirmed");
        return result;
      });
    },
  };
}
