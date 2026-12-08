import type {Database} from "../core/database.ts";
import {commerceError,type CommerceRepository,type OrderRecord} from "../context/commerce.ts";

export function orderOperations(db:Database):Pick<CommerceRepository,"transitionAdmin">{
  return {async transitionAdmin(_actor,target,input,fingerprint){
    const result=(await db.query<{outcome:string;item:OrderRecord|null;replayed:boolean}>(
      "select * from ido_management_ops.change_order($1,$2::jsonb,$3)",[target,input,fingerprint])).rows[0];
    if(result?.outcome==="ok" && result.item)return {status:200,item:result.item,replayed:result.replayed};
    switch(result?.outcome){
      case "denied":throw commerceError("当前岗位不能办理这项订单操作",403,"PLATFORM_PERMISSION_DENIED");
      case "missing":throw commerceError("订单不存在",404,"ORDER_NOT_FOUND");
      case "invalid":throw commerceError("订单参数无效",400,"ORDER_ACTION_INVALID");
      case "tracking":throw commerceError("请填写物流公司和有效运单号",400,"ORDER_TRACKING_REQUIRED");
      case "state":throw commerceError("订单或履约状态已变化，请刷新后处理",409,"ORDER_ACTION_STATE_CONFLICT");
      case "conflict":throw commerceError("该操作标识已用于其他内容",409,"ORDER_ACTION_IDEMPOTENCY_CONFLICT");
      case "cancellation":throw commerceError("买家已申请取消，请先处理取消申请",409,"FULFILLMENT_CANCELLATION_PENDING");
      default:throw commerceError("订单处理结果无法确认",503,"ORDER_OPERATION_UNAVAILABLE");
    }
  }};
}
