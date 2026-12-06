import {commerceError} from "../../context/commerce.ts";
import type {QueryExecutor} from "../../core/database.ts";

export function consumerReceiptsEnabled(){return process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1";}
export async function ownReceipt<T>(tx:QueryExecutor,action:"confirm"|"mark_read",target:string|readonly string[],key:string,fingerprint:string){
  const query=action==="confirm"?"select * from ido_consumer_receipts.confirm($1::uuid,$2::uuid,$3)":
    "select * from ido_consumer_receipts.mark_read($1::uuid[],$2::uuid,$3)";
  try{
    const result=(await tx.query<{item:T;replayed:boolean}>(query,[target,key,fingerprint])).rows[0];
    if(!result)throw commerceError("未收到操作回执",503,"COMMERCE_RECEIPT_UNAVAILABLE");
    return {status:200 as const,item:result.item,replayed:result.replayed};
  }catch(error){
    const code=(error as {code?:string})?.code;
    if(code==="P4320")throw commerceError("请使用可用的消费者账号",403,"ACCOUNT_CONSUMER_REQUIRED");
    if(code==="P4321")throw commerceError("请选择 1 到 50 条通知标记为已读",400,"NOTIFICATION_READ_IDS_INVALID");
    if(code==="P4322")throw commerceError("该操作标识已用于其他内容，请刷新后重试",409,"NOTIFICATION_IDEMPOTENCY_CONFLICT");
    if(code==="P4324")throw commerceError("该操作标识已用于其他内容，请刷新后重试",409,"COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT");
    if(code==="P4325")throw commerceError("订单不存在",404,"FULFILLMENT_NOT_FOUND");
    if(code==="P4326")throw commerceError("当前订单状态不能确认收货",409,"ORDER_RECEIPT_STATE_CONFLICT");
    throw error;
  }
}
