import type { QueryExecutor } from "../../core/database.ts";

/** Called inside the business transaction; dispatch is performed by the existing outbox worker. */
export async function enqueueAfterSaleReply(tx: QueryExecutor, input: {
  readonly requestId: string; readonly messageId: string; readonly senderId: string; readonly audience: string;
}): Promise<void> {
  if (input.audience !== "participants") return;
  // Keep private conversation text out of notification projections. Internal notes never reach buyers.
  await tx.query(`insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
    select 'after-sale-reply:'||$2::text||':'||recipient.id::text,'after_sale.message','after_sale',r.id,recipient.id,
      jsonb_build_object('type','after_sale','title','售后沟通有新回复','body','请打开售后详情查看并回复',
        'data',jsonb_build_object('after_sale_id',r.id,'order_id',r.order_id,'after_sale_message_id',$2::text))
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
  const body = input.status === "succeeded" ? "退款处理结果已更新，请打开售后详情查看" : "请打开售后详情查看最新处理进度";
  await tx.query(`insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
    select $1,'after_sale.refund_outcome','after_sale',r.id,r.user_id,
      jsonb_build_object('type','after_sale','title',$3::text,'body',$4::text,
        'data',jsonb_build_object('after_sale_id',r.id,'order_id',r.order_id,'refund_id',$5::text,'status',$6::text))
    from after_sale_requests r where r.id=$2::uuid on conflict(event_key) do nothing`,
  [`after-sale-refund:${input.refundId}:${input.status}`, input.requestId, title, body, input.refundId, input.status]);
}
