import type { QueryExecutor } from "../../core/database.ts";

export const AFTER_SALE_EVIDENCE_CLOSED_STATUSES = new Set([
  "refund_processing",
  "refund_confirmed",
  "resolved",
  "rejected",
  "withdrawn",
]);

export function afterSaleStatusNotificationPayload(input: {
  readonly afterSaleId: string;
  readonly orderId?: string | null;
  readonly orderNo?: string | null;
  readonly requestNo?: string | null;
  readonly status: string;
  readonly approvedAmount?: number | null;
  readonly refundCommandId?: string | null;
}) {
  const amountText = input.approvedAmount != null && Number.isFinite(input.approvedAmount) && input.approvedAmount > 0
    ? `¥${input.approvedAmount.toFixed(2)}`
    : null;
  const copyByStatus: Record<string, { readonly title: string; readonly body: string }> = {
    awaiting_consumer: { title: "售后需补充信息", body: "商家需要您补充照片或说明，请及时处理" },
    awaiting_consumer_return: { title: "商家已同意退货", body: "请按退货地址寄回商品并填写物流单号" },
    merchant_rejected: { title: "售后申请未通过", body: "商家未同意本次售后，可查看原因或申请平台介入" },
    replacement_shipped: { title: "换货/补发商品已寄出", body: "商家已为您寄出商品，请注意查收确认" },
    approved_pending_refund: { title: "商家已同意退款", body: amountText ? `商家已同意退款 ${amountText}，正在为您安排退款` : "商家已同意您的退款申请，正在为您安排退款" },
    refund_processing: { title: "退款处理中", body: amountText ? `正在为您办理原路退款 ${amountText}，预计 1–3 个工作日到账` : "正在为您办理原路退款，预计 1–3 个工作日到账" },
    refund_confirmed: { title: "退款已到账", body: amountText ? `${amountText} 已原路退回您的支付账户，请注意查收` : "退款已原路退回您的支付账户，请注意查收" },
    refund_failed: { title: "退款处理失败", body: "退款未能原路退回，我们正在人工核实处理" },
    resolved: { title: "售后已完成", body: "您的售后申请已处理完成" },
    rejected: { title: "售后申请未通过", body: "平台已审结本次售后，可打开详情查看说明" },
    pending_platform: { title: "售后已转平台核实", body: "平台正在核实处理您的售后申请，请耐心等待" },
    withdrawn: { title: "售后申请已撤回", body: "该售后申请已撤回" },
  };
  const copy = copyByStatus[input.status] ?? { title: "售后进度已更新", body: "请打开售后详情查看最新进度" };
  return {
    type: "after_sale",
    title: copy.title,
    body: copy.body,
    data: {
      after_sale_id: input.afterSaleId,
      status: input.status,
      ...(input.orderId ? { order_id: input.orderId } : {}),
      ...(input.orderNo ? { order_no: input.orderNo } : {}),
      ...(input.requestNo ? { request_no: input.requestNo } : {}),
      ...(input.approvedAmount != null && Number.isFinite(input.approvedAmount) ? { approved_amount: input.approvedAmount } : {}),
      ...(input.refundCommandId ? { refund_command_id: input.refundCommandId } : {}),
    },
  };
}

/** Called inside the business transaction; dispatch is performed by the existing outbox worker. */
export async function enqueueAfterSaleReply(tx: QueryExecutor, input: {
  readonly requestId: string; readonly messageId: string; readonly senderId: string; readonly audience: string;
}): Promise<void> {
  if (input.audience !== "participants") return;
  // Keep private conversation text out of notification projections. Internal notes never reach buyers.
  await tx.query(`insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
    select 'after-sale-reply:'||$2::text||':'||recipient.id::text,'after_sale.message','after_sale',r.id,recipient.id,
      jsonb_build_object('type','after_sale','title','售后沟通有新回复','body','请打开售后详情查看并回复',
        'data',jsonb_build_object('after_sale_id',r.id,'order_id',r.order_id,'request_no',r.request_no,'after_sale_message_id',$2::text))
    from after_sale_requests r join stores s on s.id=r.store_id
    cross join lateral (select r.user_id as id union select s.owner_id) recipient
    join profiles p on p.id=recipient.id and p.account_status='active'
    where r.id=$1::uuid and recipient.id<>$3::uuid on conflict(event_key) do nothing`,
  [input.requestId, input.messageId, input.senderId]);
}

export async function enqueueRefundOutcome(tx: QueryExecutor, input: {
  readonly requestId: string; readonly refundId: string; readonly status: "succeeded" | "failed";
}): Promise<void> {
  const title = input.status === "succeeded" ? "退款已完成" : "退款处理失败";
  const body = input.status === "succeeded" ? "您的退款已原路退回支付账户，请注意查收" : "退款未能原路退回，我们正在人工核实处理";
  await tx.query(`insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
    select $1,'after_sale.refund_outcome','after_sale',r.id,r.user_id,
      jsonb_build_object('type','after_sale','title',$3::text,'body',$4::text,
        'data',jsonb_build_object('after_sale_id',r.id,'order_id',r.order_id,'request_no',r.request_no,'refund_id',$5::text,'status',$6::text,'approved_amount',coalesce(r.approved_amount,r.requested_amount)))
    from after_sale_requests r where r.id=$2::uuid on conflict(event_key) do nothing`,
  [`after-sale-refund:${input.refundId}:${input.status}`, input.requestId, title, body, input.refundId, input.status]);
}
