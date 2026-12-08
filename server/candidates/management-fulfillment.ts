import type {Database} from "../core/database.ts";
import {assertMerchantAction,commerceError,ORDER_TRACKING_UPDATE_WINDOW_HOURS,type CommerceRepository} from "../context/commerce.ts";
import {fulfillmentMutationResponse} from "../storage/postgres/commerce-repository.ts";

export function fulfillmentOperations(db:Database):Pick<CommerceRepository,"transitionMerchant"|"findMerchantFulfillments"> {
  return {
    async findMerchantFulfillments(_actor,fulfillmentIds){
      if(!fulfillmentIds.length)return [];
      const rows=(await db.query<Record<string,unknown>>(
        "select * from ido_management_ops.merchant_fulfillments_by_ids($1::uuid[])",[fulfillmentIds])).rows;
      return rows.map(fulfillmentMutationResponse);
    },
    async transitionMerchant(_actor,target,input,fingerprint){
      const row=(await db.query<{outcome:string;item:Record<string,unknown>|null;replayed:boolean}>(
        "select * from ido_management_ops.change_fulfillment($1,$2::jsonb,$3)",[target,input,fingerprint])).rows[0];
      if(row?.outcome==="ok" && row.item)return {status:200,item:fulfillmentMutationResponse(row.item),replayed:row.replayed};
      switch(row?.outcome){
        case "denied":throw commerceError("当前账号没有商家权限",403,"MERCHANT_ROLE_REQUIRED");
        case "missing":throw commerceError("店铺订单不存在",404,"FULFILLMENT_NOT_FOUND");
        case "conflict":throw commerceError("该操作标识已用于其他内容，请刷新后重试",409,"ORDER_ACTION_IDEMPOTENCY_CONFLICT");
        case "state":throw commerceError("订单状态已经变化，请刷新后重试",409,"ORDER_ACTION_STATE_CONFLICT");
        case "cancellation":throw commerceError("买家已申请取消或退款，不能开始生产或发货，请先处理售后申请",409,"FULFILLMENT_CANCELLATION_PENDING");
        case "tracking":throw commerceError("发货或修改运单时请填写物流公司和有效运单号",400,"ORDER_TRACKING_REQUIRED");
        case "tracking_window":throw commerceError(`发货超过 ${ORDER_TRACKING_UPDATE_WINDOW_HOURS} 小时后不支持自助修改运单号`,409,"ORDER_TRACKING_UPDATE_WINDOW_EXPIRED");
        case "buyer":assertMerchantAction("shipped","complete");break;
        case "invalid":throw commerceError("商家订单处理动作不正确",400,"ORDER_ACTION_INVALID");
      }
      throw commerceError("商家履约操作失败",500,"FULFILLMENT_OPERATION_FAILED");
    },
  };
}
