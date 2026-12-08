import {afterSaleError,type AfterSalesRepository} from "../context/after-sales.ts";
import type {Database} from "../core/database.ts";
import {loadCompensation} from "../storage/postgres/refund-inventory-compensation-repository.ts";

export function refundInventoryWrites(db:Database):Pick<AfterSalesRepository,"createRefundInventoryCompensation"|"transitionRefundInventoryCompensation">{
  const change=(target:string,action:string,items:readonly string[],note:string,key:string,fingerprint:string)=>db.run(async tx=>{
    const row=(await tx.query<{outcome:string;compensation_id:string|null}>(
      "select * from ido_refund_inventory.change_compensation($1,$2,$3,$4,$5,$6)",[target,action,items,note,key,fingerprint])).rows[0];
    if(row?.outcome==="ok" && row.compensation_id)return loadCompensation(tx,row.compensation_id);
    switch(row?.outcome){
      case "forbidden":throw afterSaleError("当前岗位没有售后处理权限",403,"PLATFORM_PERMISSION_DENIED");
      case "invalid":throw afterSaleError("库存补偿参数无效",400,"REFUND_INVENTORY_COMPENSATION_INPUT_INVALID");
      case "missing":throw afterSaleError("库存补偿申请不存在",404,"REFUND_INVENTORY_COMPENSATION_NOT_FOUND");
      case "effect_missing":throw afterSaleError("退款库存效果不存在",404,"REFUND_INVENTORY_EFFECT_NOT_FOUND");
      case "same_actor":throw afterSaleError("库存补偿须由另一位管理员复核",409,"REFUND_INVENTORY_COMPENSATION_SELF_APPROVAL_FORBIDDEN");
      case "items":throw afterSaleError("所选订单项与退款记录不匹配",409,"REFUND_INVENTORY_COMPENSATION_ITEM_INELIGIBLE");
      case "ineligible":throw afterSaleError("该退款库存效果不属于可补偿的技术性失败",409,"REFUND_INVENTORY_COMPENSATION_EFFECT_INELIGIBLE");
      case "restored":throw afterSaleError("库存已由其他流程恢复",409,"REFUND_INVENTORY_COMPENSATION_ITEM_ALREADY_RESTORED");
      case "active":throw afterSaleError("已有待复核或已批准的补偿申请",409,"REFUND_INVENTORY_COMPENSATION_ALREADY_ACTIVE");
      case "authority":throw afterSaleError("原退款的逐项库存证据无法核对",409,"REFUND_INVENTORY_COMPENSATION_AUTHORITY_INVALID");
      case "limit":throw afterSaleError("已达到补偿尝试上限",409,"REFUND_INVENTORY_COMPENSATION_ATTEMPT_LIMIT");
      case "state":throw afterSaleError("补偿状态已变化，请刷新",409,"REFUND_INVENTORY_COMPENSATION_STATE_CONFLICT");
      case "conflict":throw afterSaleError("重复请求的内容不同",409,"REFUND_INVENTORY_COMPENSATION_IDEMPOTENCY_CONFLICT");
      default:throw afterSaleError("库存补偿结果无法确认",503,"REFUND_INVENTORY_COMPENSATION_WRITE_FAILED");
    }
  });
  return {
    createRefundInventoryCompensation(_actor,id,input,fingerprint){return change(id,"create",input.orderItemIds,input.reason,input.idempotencyKey,fingerprint);},
    transitionRefundInventoryCompensation(_actor,id,input,fingerprint){return change(id,input.action,[],input.note,input.idempotencyKey,fingerprint);}
  };
}
