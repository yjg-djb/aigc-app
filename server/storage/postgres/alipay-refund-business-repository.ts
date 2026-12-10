import { lockRefundActor } from "./alipay-refund-actor.ts";
import { publicAfterSaleRequest,afterSaleError, afterSaleFingerprint, assertAfterSaleAction, assertAfterSaleApprovedAmount, normalizeAfterSaleAction, resolvePaymentDirectRefundLimitFen, type AfterSaleActionInput, type AfterSaleRequest, type AfterSaleProjectionRow, type AfterSaleStatus } from "../../context/after-sales.ts";
import type { AlipayRefundBusinessRepository, AlipayRefundProjection } from "../../context/alipay-refund-business.ts";
import type { AlipayRefundPolicy, AlipayRefundPrepared } from "../../context/alipay-refund-command.ts";
import type { AlipayRefundObservation } from "../../integrations/alipay-refund.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { bindRefundInventoryAuthority, insertRefundInventoryAuthorityItems, loadRefundInventoryAuthority, applyRefundInventoryEffect } from "./refund-inventory-effects.ts";
import { prepareAlipayRefundCommandTx } from "./alipay-refund-command-repository.ts";
import { readAlipayAfterSaleActionReceipt } from "./after-sale-action-receipt.ts";
import { lockRefundOrderProjection, projectSuccessfulRefundOrder } from "./refund-order-projection.ts";

import { validateAlipayRefundObservation } from "../../context/alipay-refund-observation.ts";
import { afterSaleStatusNotificationPayload } from "./after-sale-notifications.ts";

type Row = Record<string, unknown>;
const fail = (code = "ALIPAY_REFUND_BUSINESS_CONFLICT") => afterSaleError("支付宝退款授权或业务证据不可用，请核对权威状态", 409, code);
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

async function actionItem(tx:QueryExecutor, afterSaleId:string) {
  const {rows}=await tx.query<AfterSaleProjectionRow>(`select a.id,a.request_no,a.order_id,a.fulfillment_id,a.request_type,
    a.status,a.reason,a.reason_code,a.requested_amount::float8 as requested_amount,a.approved_amount::float8 as approved_amount,
    a.version,a.created_at,a.updated_at,a.response_due_at,a.return_due_at,a.refund_due_at,a.refund_confirmed_at,a.resolved_at,
    f.store_name,f.status as fulfillment_status
    from after_sale_requests a join order_fulfillments f on f.id=a.fulfillment_id and f.order_id=a.order_id
    where a.id=$1::uuid`,[afterSaleId]);
  if(!rows[0])throw fail("AFTER_SALE_NOT_FOUND");
  return publicAfterSaleRequest(rows[0]);
}

/** Follow-up for the existing management UI. Only the original actor's verified action unlocks this sale. */
export async function readIsolatedAlipayAction(database:Database,actorId:string,afterSaleId:string,key:string|null) {
  return database.run(async tx=>{
    // A different action or a sale that has never been handled here stays with the ordinary authorizer.
    const {rows}=await tx.query<{idempotency_key:string}>(`select idempotency_key from payment_refund_events
      where after_sale_id=$1::uuid and actor_id=$2::uuid and provider='alipay'
      and event_type='alipay_after_sale_action_authorized' and ($3::uuid is null or idempotency_key=$3::uuid)
      limit 2`,[afterSaleId,actorId,key]);
    if(!rows.length)return null;
    if(rows.length!==1 || !rows[0]?.idempotency_key)throw fail("REFUND_COMMAND_RECEIPT_INCOMPLETE");
    if(!await lockRefundActor(tx,actorId,true))throw afterSaleError("退款操作权限已撤销",403,"PLATFORM_PERMISSION_DENIED");
    const proof=await readAlipayAfterSaleActionReceipt(tx,actorId,afterSaleId,rows[0].idempotency_key,true);
    if(!proof)throw fail("REFUND_COMMAND_RECEIPT_INCOMPLETE");
    return key ? proof.receipt : actionItem(tx,afterSaleId);
  });
}

export function createPostgresAlipayRefundBusinessRepository(database: Database, isolated = false): AlipayRefundBusinessRepository {
    // In-memory secondary cooldown so a poisoned direct-refund candidate can never starve
    // healthy candidates behind it even if persisting auto_prepare_refund_failed fails.
    const fallbackCooldowns = new Map<string, { untilMs: number; attempts: number }>();
    function activeFallbackExclusions(nowMs: number): string[] {
      const excluded: string[] = [];
      for (const [id, entry] of fallbackCooldowns.entries()) {
        // Keep attempt history across 15-minute cooldown windows so repeated DB-persist
        // failures progress 1 -> 2 -> 3 (permanent manual-review pause) instead of resetting to 1.
        if (entry.attempts >= 3 || entry.untilMs > nowMs) excluded.push(id);
      }
      if (fallbackCooldowns.size > 1000) {
        for (const [id, entry] of fallbackCooldowns.entries()) {
          if (fallbackCooldowns.size <= 1000) break;
          if (entry.attempts < 3 && entry.untilMs <= nowMs) fallbackCooldowns.delete(id);
        }
      }
      return excluded;
    }
    function authorize(actorId: string, afterSaleId: string, idempotencyKey: string, policyInput: AlipayRefundPolicy, action?: AfterSaleActionInput) {
      const policy = structuredClone(policyInput), scope = action ? `action:${afterSaleId}` : `alipay-refund:${afterSaleId}`;
      const fingerprint = action ? afterSaleFingerprint({ id: afterSaleId, requested: "platform", ...action })
        : afterSaleFingerprint({ actorId, afterSaleId, policy, action: "prepare_alipay_refund" });
      return database.run(async tx => {
        async function completed(refundId:string, replayed:boolean) {
          const result = {refundId,afterSaleId,replayed};
          if (!isolated || !action) return result;
          return {...result,actionItem:await actionItem(tx,afterSaleId)};
        }
        if (!await lockRefundActor(tx, actorId, isolated)) throw fail("ALIPAY_REFUND_APPROVAL_UNAVAILABLE");
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`after-sale:intent:${actorId}:${idempotencyKey}`]);
        const receipts = (await tx.query<Row>("select * from after_sale_idempotency where actor_id=$1::uuid and idempotency_key=$2::uuid limit 2", [actorId, idempotencyKey])).rows;
        if (receipts.length) {
          const receipt = receipts[0]!;
          if (receipts.length !== 1 || receipt.scope !== scope || receipt.request_fingerprint !== fingerprint) throw fail("AFTER_SALE_IDEMPOTENCY_CONFLICT");
          if (action) {
            const proof = await readAlipayAfterSaleActionReceipt(tx, actorId, afterSaleId, idempotencyKey, isolated);
            if (!proof || proof.receipt.request_fingerprint !== fingerprint) throw fail("REFUND_COMMAND_RECEIPT_INCOMPLETE");
            if (proof.policyFingerprint !== afterSaleFingerprint(policy)) throw fail("ALIPAY_REFUND_COMMAND_CONFLICT");
            return completed(proof.refundId,true);
          }
          const refund = (await tx.query<Row>("select id from payment_refunds where id=$1::uuid and after_sale_id=$2::uuid and requested_by=$3::uuid and provider='alipay'", [receipt.response_id, afterSaleId, actorId])).rows[0];
          if (!refund) throw fail();
          return { refundId: String(refund.id), afterSaleId, replayed: true };
        }
        const sale = (await tx.query<Row>("select * from after_sale_requests where id=$1::uuid for update", [afterSaleId])).rows[0];
        if (!sale) throw fail("AFTER_SALE_NOT_FOUND");
        assertAfterSaleAction("platform", sale.status as AfterSaleStatus, sale.request_type as AfterSaleRequest["request_type"], "prepare_refund");
        const payments = (await tx.query<Row>("select * from payments where order_id=$1::uuid and status in('succeeded','partially_refunded') order by created_at,id limit 2 for update", [sale.order_id])).rows;
        if (payments.length !== 1 || payments[0]!.provider !== "alipay") throw fail("ALIPAY_REFUND_PAYMENT_SOURCE_UNAVAILABLE");
        const payment = payments[0]!, amount = Number(sale.approved_amount);
        if (!Number.isFinite(amount) || amount <= 0 || amount > Number(sale.requested_amount)) throw fail("REFUND_AMOUNT_INVALID");
        if ((await tx.query("select id from payment_refunds where after_sale_id=$1::uuid for update", [afterSaleId])).rows.length) throw fail("REFUND_RECORD_ALREADY_EXISTS");
        const inventory = await bindRefundInventoryAuthority(tx, sale, amount);
        await tx.query(`update after_sale_requests set status='refund_processing',refund_requested_at=now(),refund_due_at=now()+interval '24 hours',
          platform_decision=case when $2::text is null then platform_decision else $2 end,version=version+1,updated_at=now() where id=$1::uuid`, [afterSaleId, action?.note ?? null]);
        const refund = (await tx.query<Row>(`insert into payment_refunds(refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,requested_by,
          inventory_action,inventory_scope_kind,inventory_scope_order_item_id,inventory_scope_amount,inventory_expected_item_count,inventory_decision_reason,fulfillment_refund_complete,inventory_scope_fingerprint)
          values('RF'||to_char(clock_timestamp(),'YYYYMMDD')||lpad(nextval('refund_number_sequence')::text,10,'0'),$1::uuid,$2::uuid,$3::uuid,'alipay',$4,'CNY','processing',$5::uuid,$6,$7,$8::uuid,$9,$10,$11,$12,$13) returning *`,
        [afterSaleId, sale.order_id, payment.id, sale.approved_amount, actorId, inventory.action, inventory.scopeKind, inventory.orderItemId, inventory.scopeAmount, inventory.expectedItemCount, inventory.reason, inventory.fulfillmentRefundComplete, inventory.fingerprint])).rows[0]!;
        const refundId = String(refund.id);
        await insertRefundInventoryAuthorityItems(tx, refundId, inventory);
        // Same transaction: missing signed collection fact or oversubscribed amount rolls back every authorization write.
        const checkpoint = await prepareAlipayRefundCommandTx(tx, refundId, policy, isolated);
        await tx.query(`insert into after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id) values($1::uuid,$2,$3::uuid,$4,$5::uuid)`, [actorId, scope, idempotencyKey, fingerprint, action ? afterSaleId : refundId]);
        if (action) await tx.query(`insert into payment_refund_events(refund_id,after_sale_id,source_event_key,event_type,provider,payload_hash,signature_verified,occurred_at,metadata,actor_id,idempotency_key,request_fingerprint)
          values($1::uuid,$2::uuid,$3,'alipay_after_sale_action_authorized','alipay',$4,false,now(),$5::jsonb,$6::uuid,$7::uuid,$4)`,
        [refundId, afterSaleId, `alipay-after-sale-action:${actorId}:${idempotencyKey}`, fingerprint,
          JSON.stringify({ input: action, preparedFingerprint: checkpoint.prepared.fingerprint }), actorId, idempotencyKey]);
        await tx.query(`insert into after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
          values($1::uuid,$2::uuid,'platform','prepare_refund',$3,'refund_processing',$4,$5::jsonb,$6)`,
        [afterSaleId, actorId, sale.status, action?.note ?? policy.reason, JSON.stringify(action?.evidence ?? {}),
          action ? `after-sale:action:${actorId}:${idempotencyKey}` : `alipay-refund-authorized:${refundId}`]);
        await notify(tx, sale, `alipay-refund-authorized:${refundId}`, "refund_processing");
        return completed(refundId,false);
      });
    }
  return {
    authorize,
    async handlesAction(actorId, afterSaleId, value) {
      const input = normalizeAfterSaleAction(value, value.idempotencyKey);
      assertAfterSaleApprovedAmount("platform", input);
      if (!["prepare_refund", "retry_refund"].includes(input.action)) throw fail("AFTER_SALE_TRANSITION_CONFLICT");
      return database.run(async tx => {
        if (!await lockRefundActor(tx, actorId, isolated)) throw fail("ALIPAY_REFUND_APPROVAL_UNAVAILABLE");
        const receipts = (await tx.query<Row>("select scope,request_fingerprint from after_sale_idempotency where actor_id=$1::uuid and idempotency_key=$2::uuid limit 2", [actorId, input.idempotencyKey])).rows;
        if (receipts.length && (receipts.length !== 1 || receipts[0]!.scope !== `action:${afterSaleId}`
          || receipts[0]!.request_fingerprint !== afterSaleFingerprint({ id: afterSaleId, requested: "platform", ...input }))) throw fail("AFTER_SALE_IDEMPOTENCY_CONFLICT");
        // A completed refund keeps its original channel even after the payment is fully refunded.
        const refunds = (await tx.query<Row>("select provider from payment_refunds where after_sale_id=$1::uuid limit 2", [afterSaleId])).rows;
        if (refunds.length > 1) throw fail("ALIPAY_REFUND_PAYMENT_SOURCE_UNAVAILABLE");
        if (refunds.length === 1) return refunds[0]!.provider === "alipay";
        const payments = (await tx.query<Row>(`select p.provider from payments p join after_sale_requests a on a.order_id=p.order_id
          where a.id=$1::uuid and p.status in('succeeded','partially_refunded') order by p.created_at,p.id limit 2`, [afterSaleId])).rows;
        if (payments.length !== 1) throw fail("ALIPAY_REFUND_PAYMENT_SOURCE_UNAVAILABLE");
        return payments[0]!.provider === "alipay";
      });
    },
    authorizeAction(actorId, afterSaleId, value, policy) {
      const input = normalizeAfterSaleAction(structuredClone(value), value.idempotencyKey);
      assertAfterSaleApprovedAmount("platform", input);
      if (input.action !== "prepare_refund") throw fail("ALIPAY_REFUND_RETRY_REQUIRES_RECHECK");
      return authorize(actorId, afterSaleId, input.idempotencyKey, policy, input);
    },
    async authorizeNextDirectMerchantRefund(policyInput, maxYuan) {
      const policy = structuredClone(policyInput), maxFen = resolvePaymentDirectRefundLimitFen(maxYuan);
      if (maxFen <= 0) return null;
      const limitYuan = maxFen / 100;
      let selectedAfterSaleId: string | null = null;
      let previousFailureCount = 0;
      const excludedIds = activeFallbackExclusions(Date.now());
      try {
        return await database.run(async tx => {
          const settledCheck = isolated
            ? "not ido_alipay_runtime.fulfillment_has_sale_entry(a.fulfillment_id)"
            : "not exists(select 1 from store_settlement_entries se where se.source_event_key='sale:'||a.fulfillment_id::text)";
          const candidate = (await tx.query<Row>(`
            select a.*, e.actor_id as approved_actor_id, p.id as payment_id,
              (select greatest(
                  count(*)::integer,
                  coalesce(max(case when split_part(fe.source_event_key, ':', 3) ~ '^[0-9]+$' then split_part(fe.source_event_key, ':', 3)::integer else 0 end), 0)
                ) from after_sale_events fe
                where fe.request_id = a.id and fe.actor_role = 'system' and fe.action = 'auto_prepare_refund_failed') as failed_attempts
            from after_sale_requests a
            join payments p on p.order_id = a.order_id and p.provider = 'alipay' and p.status in ('succeeded', 'partially_refunded')
            join lateral (
              select actor_id from after_sale_events ev
              where ev.request_id = a.id
                and ev.to_status = 'approved_pending_refund'
                and ((ev.actor_role = 'merchant' and ev.action in ('accept', 'approve_inspection'))
                  or (ev.actor_role = 'system' and ev.action = 'auto_approve'))
              order by ev.created_at desc limit 1
            ) e on true
            where a.status = 'approved_pending_refund'
              and a.request_type in ('cancel_refund', 'refund_only', 'return_refund')
              and a.approved_amount is not null
              and round(a.approved_amount * 100)::bigint > 0
              and round(a.approved_amount * 100)::bigint <= $1::bigint
              and not (a.id = any($2::uuid[]))
              and not exists(select 1 from payment_refunds r where r.after_sale_id = a.id)
              and not exists(
                select 1 from after_sale_events fe
                where fe.request_id = a.id and fe.actor_role = 'system' and fe.action = 'auto_prepare_refund_failed'
                  and fe.created_at > now() - interval '15 minutes'
              )
              and (
                select greatest(
                  count(*)::integer,
                  coalesce(max(case when split_part(fe.source_event_key, ':', 3) ~ '^[0-9]+$' then split_part(fe.source_event_key, ':', 3)::integer else 0 end), 0)
                ) from after_sale_events fe
                where fe.request_id = a.id and fe.actor_role = 'system' and fe.action = 'auto_prepare_refund_failed'
              ) < 3
              and ${settledCheck}
            order by a.updated_at asc, a.id asc
            limit 1
            for update of a skip locked
          `, [maxFen, excludedIds])).rows[0];
          if (!candidate) return null;
          const afterSaleId = String(candidate.id), amount = Number(candidate.approved_amount);
          selectedAfterSaleId = afterSaleId;
          previousFailureCount = Number(candidate.failed_attempts ?? 0);
          const payments = (await tx.query<Row>("select * from payments where order_id=$1::uuid and status in('succeeded','partially_refunded') order by created_at,id limit 2 for update", [candidate.order_id])).rows;
          if (payments.length !== 1 || payments[0]!.provider !== "alipay") {
            throw fail("ALIPAY_REFUND_PAYMENT_SOURCE_UNAVAILABLE");
          }
          const payment = payments[0]!;
          if ((await tx.query("select id from payment_refunds where after_sale_id=$1::uuid for update", [afterSaleId])).rows.length) return null;
          const inventory = await bindRefundInventoryAuthority(tx, candidate, amount);
          await tx.query("update after_sale_requests set status='refund_processing',refund_requested_at=now(),refund_due_at=now()+interval '24 hours',version=version+1,updated_at=now() where id=$1::uuid and status='approved_pending_refund'", [afterSaleId]);
          const refund = (await tx.query<Row>(`insert into payment_refunds(refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,requested_by,
            inventory_action,inventory_scope_kind,inventory_scope_order_item_id,inventory_scope_amount,inventory_expected_item_count,inventory_decision_reason,fulfillment_refund_complete,inventory_scope_fingerprint)
            values('RF'||to_char(clock_timestamp(),'YYYYMMDD')||lpad(nextval('refund_number_sequence')::text,10,'0'),$1::uuid,$2::uuid,$3::uuid,'alipay',$4,'CNY','processing',$5::uuid,$6,$7,$8::uuid,$9,$10,$11,$12,$13) returning *`,
          [afterSaleId, candidate.order_id, payment.id, candidate.approved_amount, candidate.approved_actor_id ?? null, inventory.action, inventory.scopeKind, inventory.orderItemId, inventory.scopeAmount, inventory.expectedItemCount, inventory.reason, inventory.fulfillmentRefundComplete, inventory.fingerprint])).rows[0]!;
          const refundId = String(refund.id);
          await insertRefundInventoryAuthorityItems(tx, refundId, inventory);
          await tx.query(`insert into after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
            values($1::uuid,$2::uuid,'system','auto_prepare_refund','approved_pending_refund','refund_processing',$3,$4::jsonb,$5) on conflict(source_event_key) do nothing`,
          [afterSaleId, candidate.approved_actor_id ?? null, "符合商家直退规则（未结算且单笔不超限额），系统已自动发起支付宝原路退款",
            JSON.stringify({ rule: "merchant_direct_le_limit_unsettled", max_yuan: limitYuan, max_fen: maxFen }), `alipay-direct-refund-authorized:${refundId}`]);
          await prepareAlipayRefundCommandTx(tx, refundId, policy, isolated);
          await notify(tx, candidate, `alipay-direct-refund-authorized:${refundId}`, "refund_processing");
          fallbackCooldowns.delete(afterSaleId);
          return { refundId, afterSaleId, replayed: false };
        });
      } catch (error) {
        if (selectedAfterSaleId) {
          const priorFallback = fallbackCooldowns.get(selectedAfterSaleId)?.attempts ?? 0;
          const attempt = Math.max(previousFailureCount, priorFallback) + 1;
          const errorCode = error && typeof error === "object" && "code" in error ? String(error.code) : "ALIPAY_DIRECT_REFUND_PREP_FAILED";
          const needsManualReview = attempt >= 3;
          fallbackCooldowns.set(selectedAfterSaleId, {
            untilMs: needsManualReview ? Number.POSITIVE_INFINITY : Date.now() + 15 * 60_000,
            attempts: attempt,
          });
          try {
            await database.run(async tx => {
              await tx.query(`insert into after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
                values($1::uuid,null,'system','auto_prepare_refund_failed','approved_pending_refund','approved_pending_refund',$2,$3::jsonb,$4)
                on conflict(source_event_key) do nothing`,
              [
                selectedAfterSaleId,
                needsManualReview
                  ? `直通退款自动准备连续失败 ${attempt} 次（${errorCode}），已暂停自动重试并等待人工核对`
                  : `直通退款自动准备失败（${errorCode}），15 分钟后重试（第 ${attempt}/3 次）`,
                JSON.stringify({ error_code: errorCode, attempt, max_attempts: 3, retry_after_minutes: needsManualReview ? null : 15, needs_manual_review: needsManualReview }),
                `alipay-direct-prep-fail:${selectedAfterSaleId}:${attempt}`,
              ]);
            });
            // Durable DB row now owns the attempt counter & 15-minute cooldown.
            fallbackCooldowns.delete(selectedAfterSaleId);
          } catch (persistError) {
            throw Object.assign(
              new Error("直通退款自动准备失败且退避记录持久化失败，已启用内存退避避免队列饥饿"),
              { code: "ALIPAY_DIRECT_REFUND_BACKOFF_PERSIST_FAILED", cause: persistError },
            );
          }
          return null;
        }
        throw error;
      }
    },
    applyLatest(refundId) {
      return database.run(async tx => {
        const pointer = (await tx.query<Row>("select after_sale_id,payment_id from payment_refunds where id=$1::uuid", [refundId])).rows[0];
        if (!pointer) throw fail("ALIPAY_REFUND_RECORD_NOT_FOUND");
        const { sale, refund } = await lockRefundOrderProjection(tx, refundId, pointer);
        if (refund.provider !== "alipay") throw fail();
        const projected = (await tx.query<Row>("select metadata from payment_refund_events where refund_id=$1::uuid and source_event_key=$2", [refundId, `alipay-refund-applied:${refundId}`])).rows[0];
        if (projected) {
          if (refund.status !== "succeeded" || sale.status !== "refund_confirmed") throw fail();
          await projectSuccessfulRefundOrder(tx, String(sale.order_id), String(refund.payment_id));
          return { ...(projected.metadata as AlipayRefundProjection), replayed: true };
        }
        const prepared = (await tx.query<Row>("select metadata from payment_refund_events where refund_id=$1::uuid and source_event_key=$2", [refundId, `alipay-refund-v1:${refundId}:prepared`])).rows[0]?.metadata as AlipayRefundPrepared | undefined;
        if (!prepared || prepared.refundId !== refundId) throw fail();
        // Revalidate original payment/approval bindings under the same lock order, even for waiting observations.
        const checkpoint = await prepareAlipayRefundCommandTx(tx, refundId, prepared.policy, isolated);
        const event = (await tx.query<Row>(`select * from payment_refund_events where refund_id=$1::uuid and provider='alipay'
          and event_type='alipay_candidate_observation' order by (metadata->>'revision')::bigint desc limit 1`, [refundId])).rows[0];
        const metadata = event?.metadata as { kind: string; revision: number; observation: AlipayRefundObservation } | undefined;
        const observation = metadata?.observation;
        const waiting: AlipayRefundProjection = { refundId, status: "waiting", replayed: false, inventoryDecision: null };
        if (!observation || metadata?.kind !== "observed") return waiting;
        if (!checkpoint.dispatched || event?.signature_verified !== true || observation.payloadHash !== event.payload_hash || metadata.revision !== checkpoint.revision) throw fail();
        validateAlipayRefundObservation(prepared, "observed", observation);
        // Alipay may omit gmt_refund_pay. Record our confirmation time separately from provider time.
        const completedAt = observation.succeededAt ?? observation.observedAt;
        const completionTimeSource = observation.succeededAt === null ? "server_query_confirmation" : "provider_refund_time";
        await loadRefundInventoryAuthority(tx, sale, refund);
        const sourceKey = `alipay-refund-applied:${refundId}`;
        const effect = await applyRefundInventoryEffect(tx, refund, sale, { providerEventId: sourceKey });
        await tx.query("update payment_refunds set status='succeeded',provider_refund_id=$2,completed_at=$3::timestamptz,updated_at=now() where id=$1::uuid", [refundId, observation.outRequestNo, completedAt]);
        await tx.query("update after_sale_requests set status='refund_confirmed',refund_confirmed_at=now(),resolved_at=now(),version=version+1,updated_at=now() where id=$1::uuid", [sale.id]);
        if (refund.fulfillment_refund_complete) await tx.query("update order_fulfillments set status='refunded',refunded_at=coalesce(refunded_at,now()),updated_at=now() where id=$1::uuid", [sale.fulfillment_id]);
        await tx.query(`update payments set status=case when (select coalesce(sum(amount),0) from payment_refunds where payment_id=$1::uuid and status='succeeded')>=amount then 'refunded' else 'partially_refunded' end,updated_at=now() where id=$1::uuid`, [refund.payment_id]);
        // Numeric arithmetic stays in Postgres; only write refund settlement entries when this fulfillment was already credited with a sale entry.
        const ledger = isolated
          ? await tx.query<{ added: number }>("select ido_alipay_runtime.append_confirmed_refund_entries($1::uuid) added", [refundId])
          : await (async () => {
              const orig = (await tx.query<{ sale_amount: string; comm_amount: string; rate: string }>(
                `select s.amount::text as sale_amount, abs(c.amount)::text as comm_amount,
                  coalesce(s.metadata->>'commission_rate', case when s.amount>0 then round(abs(c.amount)/s.amount,6)::text else '0' end) as rate
                 from store_settlement_entries s
                 join store_settlement_entries c on c.source_event_key='commission:'||$1::text
                 where s.source_event_key='sale:'||$1::text`,
                [sale.fulfillment_id],
              )).rows[0];
              if (!orig) return { rows: [], settled: false } as const;
              const inserted = await tx.query(`
                with prior as (
                  select
                    coalesce(sum(abs(amount)) filter(where entry_type='refund'), 0) as prev_refunded,
                    coalesce(sum(amount) filter(where entry_type='commission_refund'), 0) as prev_comm_reversed
                  from store_settlement_entries
                  where fulfillment_id=$3::uuid and payment_refund_id is distinct from $4::uuid
                ),
                calc as (
                  select
                    $6::numeric as orig_sale,
                    $7::numeric as orig_comm,
                    $8::numeric as orig_rate,
                    greatest(0, least(
                      $7::numeric - p.prev_comm_reversed,
                      (case when p.prev_refunded + $5::numeric >= $6::numeric then $7::numeric
                            when $6::numeric > 0 then least($7::numeric, round($7::numeric * (p.prev_refunded + $5::numeric) / $6::numeric, 2))
                            else 0 end) - p.prev_comm_reversed
                    )) as comm_refund
                  from prior p
                )
                insert into store_settlement_entries(store_id,order_id,fulfillment_id,payment_refund_id,entry_type,amount,currency,available_at,source_event_key,metadata)
                select $1::uuid,$2::uuid,$3::uuid,$4::uuid,v.kind,v.amount,'CNY',now(),v.source,
                  jsonb_build_object('commission_rate',c.orig_rate,'basis','original_sale_entry','original_sale_amount',c.orig_sale,'original_commission_amount',c.orig_comm)
                from calc c
                cross join lateral(values('refund',round(-$5::numeric,2),'refund:'||($4::uuid)::text),('commission_refund',round(c.comm_refund,2),'commission-refund:'||($4::uuid)::text)) v(kind,amount,source)
                returning id`,
                [sale.store_id, sale.order_id, sale.fulfillment_id, refundId, refund.amount, orig.sale_amount, orig.comm_amount, orig.rate]);
              return { rows: inserted.rows, settled: true } as const;
            })();
        if (isolated) {
          const added = Number((ledger as { rows: readonly { added: number }[] }).rows[0]?.added);
          if (added !== 0 && added !== 2) throw fail("ALIPAY_REFUND_SETTLEMENT_WRITE_FAILED");
        } else if ((ledger as { settled: boolean; rows: readonly unknown[] }).settled && ledger.rows.length !== 2) {
          throw fail("ALIPAY_REFUND_SETTLEMENT_WRITE_FAILED");
        }
        const result: AlipayRefundProjection = { refundId, status: "succeeded", replayed: false, inventoryDecision: String(effect.decision_reason) };
        await tx.query(`insert into payment_refund_events(refund_id,after_sale_id,source_event_key,event_type,provider,signature_verified,payload_hash,occurred_at,metadata)
          values($1::uuid,$2::uuid,$3,'alipay_business_applied','alipay',true,$4,$5::timestamptz,$6::jsonb)`,
        [refundId, sale.id, sourceKey, observation.payloadHash, completedAt, JSON.stringify({ ...result, completionTimeSource, providerSucceededAt: observation.succeededAt, confirmedAt: observation.observedAt, observationRevision: metadata.revision, observationEventId: event!.id })]);
        await tx.query(`insert into after_sale_events(request_id,actor_role,action,from_status,to_status,source_event_key) values($1::uuid,'provider','provider_succeeded','refund_processing','refund_confirmed',$2)`, [sale.id, sourceKey]);
        await projectSuccessfulRefundOrder(tx, String(sale.order_id), String(refund.payment_id));
        await notify(tx, sale, sourceKey, "refund_confirmed");
        return result;
      });
    },
  };
}
