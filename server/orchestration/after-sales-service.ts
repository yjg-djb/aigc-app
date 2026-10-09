import { requirePlatformAdmin,type IdentityPrincipal } from "../context/account.ts";
import { createRefundFinanceAuthorizer, type RefundFinanceRepository } from "./refund-finance-authorizer.ts";
import { createRefundInventoryAuthorizer } from "./refund-inventory-authorizer.ts";
import { afterSaleError,afterSaleFingerprint,assertAfterSaleApprovedAmount,normalizeAfterSaleAction,normalizeAfterSaleCreate,normalizeAfterSaleListQuery,normalizeAfterSaleMessage,normalizeAfterSaleMessageListQuery,normalizeAfterSaleMessageRead,normalizeRefundInventoryCompensation,normalizeRefundInventoryCompensationAction,normalizeRefundInventoryOperationsQuery,normalizeRefundInventoryPendingSlaMinutes,normalizeRefundInventoryWindowDays,requireAfterSaleUuid,type AfterSaleActionInput,type AfterSaleRequest,type AfterSaleRole,type AfterSalesRepository,type RefundGateway } from "../context/after-sales.ts";

function publicRequest(item:AfterSaleRequest):Readonly<Record<string,unknown>>{
  // Keep the consumer projection explicit. It includes the dates needed to render
  // the lifecycle without exposing actor IDs, provider IDs, event payloads, or
  // internal platform notes.
  return {
    id:item.id,request_no:item.request_no,order_id:item.order_id,fulfillment_id:item.fulfillment_id,
    request_type:item.request_type,status:item.status,reason:String(item.reason??""),
    requested_amount:item.requested_amount,approved_amount:item.approved_amount,version:item.version,
    created_at:item.created_at,updated_at:item.updated_at,response_due_at:item.response_due_at??null,
    return_due_at:item.return_due_at??null,refund_due_at:item.refund_due_at??null,
    refund_confirmed_at:item.refund_confirmed_at??null,resolved_at:item.resolved_at??null,
    store_name:item.store_name??null,fulfillment_status:item.fulfillment_status??null,
  };
}

export interface AfterSaleRefundActions {
  /** False only when this bridge does not own the payment channel. Errors must
   * propagate, including uncertain results; never try another channel then. */
  prepare(principal:IdentityPrincipal,id:string,input:AfterSaleActionInput):Promise<boolean>;
}
export function createAfterSalesService(repository:AfterSalesRepository,gateway:RefundGateway,platform?:RefundFinanceRepository,refundActions?:AfterSaleRefundActions){
  async function prepare(principal:IdentityPrincipal):Promise<void>{await repository.ensurePrincipal(principal);}
  function role(principal:IdentityPrincipal,requested:AfterSaleRole):void{if(requested==="platform")requirePlatformAdmin(principal);else if(requested==="merchant"&&principal.role!=="merchant"&&principal.role!=="admin")throw afterSaleError("当前账号没有商家权限",403,"MERCHANT_REQUIRED");}
  return{
    get refundConfigured(){return gateway.configured||Boolean(refundActions);},
    async refundEligibility(principal:IdentityPrincipal,idValue:unknown){const id=requireAfterSaleUuid(idValue,"履约单");await prepare(principal);const result=await repository.refundEligibility(principal.accountId,id);if(!result)throw afterSaleError("履约单不存在或无权访问",404,"AFTER_SALE_NOT_FOUND");return result;},
    async list(principal:IdentityPrincipal,requested:AfterSaleRole,query:{readonly status:unknown;readonly orderId:unknown;readonly cursor:unknown;readonly limit:unknown}){await prepare(principal);role(principal,requested);const page=await repository.list(principal.accountId,requested,normalizeAfterSaleListQuery(query,principal.accountId,requested));return{items:page.items.map(publicRequest),next_cursor:page.nextCursor};},
    async get(principal:IdentityPrincipal,requested:AfterSaleRole,idValue:unknown){await prepare(principal);role(principal,requested);const item=await repository.get(principal.accountId,requested,requireAfterSaleUuid(idValue,"售后单"));if(!item)throw afterSaleError("售后申请不存在或当前账号无权读取",404,"AFTER_SALE_NOT_FOUND");return publicRequest(item);},
    async getActionReceipt(principal:IdentityPrincipal,requested:AfterSaleRole,idValue:unknown,keyValue:unknown){role(principal,requested);if(requested==="consumer")throw afterSaleError("当前入口不支持读取处理回执",403,"AFTER_SALE_ACTION_RECEIPT_FORBIDDEN");const id=requireAfterSaleUuid(idValue,"售后单"),key=requireAfterSaleUuid(keyValue,"操作幂等键");await prepare(principal);const item=await repository.getActionReceipt(principal.accountId,requested,id,key);if(!item)throw afterSaleError("未找到当前账号的售后处理回执",404,"AFTER_SALE_ACTION_RECEIPT_NOT_FOUND");if(item.kind==="refund_command")await createRefundFinanceAuthorizer(platform)(principal,"manage");return item;},
    async create(principal:IdentityPrincipal,body:unknown,headerKey:unknown){await prepare(principal);const input=normalizeAfterSaleCreate(body,headerKey),result=await repository.create(principal.accountId,input,afterSaleFingerprint(input));return{...result,item:publicRequest(result.item)};},
    async transition(principal:IdentityPrincipal,requested:AfterSaleRole,idValue:unknown,body:unknown,headerKey:unknown){await prepare(principal);role(principal,requested);const id=requireAfterSaleUuid(idValue,"售后单"),input=normalizeAfterSaleAction(body,headerKey);assertAfterSaleApprovedAmount(requested,input);const fingerprint=afterSaleFingerprint({id,requested,...input});if(requested==="platform"&&["prepare_refund","retry_refund"].includes(input.action)){await createRefundFinanceAuthorizer(platform)(principal,"manage");
      if(refundActions&&await refundActions.prepare(principal,id,input)){
        const item=await repository.get(principal.accountId,"platform",id);
        if(!item)throw afterSaleError("售后申请不存在或当前账号无权读取",404,"AFTER_SALE_NOT_FOUND");
        return{item:publicRequest(item),replayed:null};
      }
      if(!gateway.configured)throw afterSaleError("真实退款渠道尚未配置，不能创建或重试退款",503,"REFUND_PROVIDER_NOT_CONFIGURED");return{item:publicRequest(await repository.prepareRefund(principal.accountId,id,input,fingerprint)),replayed:null};}const result=await repository.transition(principal.accountId,requested,id,input,fingerprint);return{...result,item:publicRequest(result.item)};},
    async listMessages(principal:IdentityPrincipal,requested:AfterSaleRole,idValue:unknown,query:{readonly cursor:unknown;readonly limit:unknown}){await prepare(principal);role(principal,requested);const requestId=requireAfterSaleUuid(idValue,"售后单"),page=await repository.listMessages(principal.accountId,requested,requestId,normalizeAfterSaleMessageListQuery(query,principal.accountId,requested,requestId));return{items:page.items,next_cursor:page.nextCursor};},
    async getMessage(principal:IdentityPrincipal,requested:AfterSaleRole,idValue:unknown,messageIdValue:unknown){await prepare(principal);role(principal,requested);const id=requireAfterSaleUuid(idValue,"售后单"),messageId=requireAfterSaleUuid(messageIdValue,"售后消息"),item=await repository.getMessage(principal.accountId,requested,id,messageId);if(!item)throw afterSaleError("售后消息不存在或当前账号无权读取",404,"AFTER_SALE_MESSAGE_NOT_FOUND");return item;},
    async createMessage(principal:IdentityPrincipal,requested:AfterSaleRole,idValue:unknown,body:unknown,headerKey:unknown){await prepare(principal);role(principal,requested);const id=requireAfterSaleUuid(idValue,"售后单"),input=normalizeAfterSaleMessage(body,requested,headerKey);return repository.createMessage(principal.accountId,requested,id,input,afterSaleFingerprint({id,...input}));},
    async getReadState(principal:IdentityPrincipal,requested:AfterSaleRole,idValue:unknown){await prepare(principal);role(principal,requested);const id=requireAfterSaleUuid(idValue,"售后单"),state=await repository.getReadState(principal.accountId,requested,id);if(!state)throw afterSaleError("售后申请不存在或当前账号无权读取",404,"AFTER_SALE_NOT_FOUND");return state;},
    async markRead(principal:IdentityPrincipal,requested:AfterSaleRole,idValue:unknown,body:unknown,headerKey:unknown){await prepare(principal);role(principal,requested);const id=requireAfterSaleUuid(idValue,"售后单"),input=normalizeAfterSaleMessageRead(body,headerKey);return repository.markRead(principal.accountId,requested,id,input,afterSaleFingerprint({id,requested,...input}));},
    async refundInventorySummary(principal:IdentityPrincipal,windowDaysValue:unknown,pendingSlaMinutesValue:unknown){await createRefundInventoryAuthorizer(platform)(principal,"read");await prepare(principal);return repository.refundInventorySummary(normalizeRefundInventoryWindowDays(windowDaysValue),normalizeRefundInventoryPendingSlaMinutes(pendingSlaMinutesValue));},
    async refundInventoryEffects(principal:IdentityPrincipal,query:{readonly outcome:unknown;readonly remediation:unknown;readonly pendingSlaMinutes:unknown;readonly cursor:unknown;readonly limit:unknown}){await createRefundInventoryAuthorizer(platform)(principal,"read");await prepare(principal);const page=await repository.listRefundInventoryEffects(normalizeRefundInventoryOperationsQuery(query,principal.accountId));return{as_of:page.asOf,items:page.items,next_cursor:page.nextCursor};},
    async refundInventoryEffectDetail(principal:IdentityPrincipal,refundIdValue:unknown){await createRefundInventoryAuthorizer(platform)(principal,"read");await prepare(principal);const refundId=requireAfterSaleUuid(refundIdValue,"退款记录"),detail=await repository.refundInventoryEffectDetail(refundId);if(!detail)throw afterSaleError("退款库存效果不存在",404,"REFUND_INVENTORY_EFFECT_NOT_FOUND");return detail;},
    async createRefundInventoryCompensation(principal:IdentityPrincipal,refundIdValue:unknown,body:unknown){await createRefundInventoryAuthorizer(platform)(principal,"manage");await prepare(principal);const refundId=requireAfterSaleUuid(refundIdValue,"退款记录"),input=normalizeRefundInventoryCompensation(body);return repository.createRefundInventoryCompensation(principal.accountId,refundId,input,afterSaleFingerprint({refundId,...input}));},
    async transitionRefundInventoryCompensation(principal:IdentityPrincipal,idValue:unknown,body:unknown){await createRefundInventoryAuthorizer(platform)(principal,"manage");await prepare(principal);const id=requireAfterSaleUuid(idValue,"库存补偿申请"),input=normalizeRefundInventoryCompensationAction(body);return repository.transitionRefundInventoryCompensation(principal.accountId,id,input,afterSaleFingerprint({id,...input}));},
    async getRefundInventoryCompensationReceipt(principal:IdentityPrincipal,refundIdValue:unknown,keyValue:unknown){await createRefundInventoryAuthorizer(platform)(principal,"read");const refundId=requireAfterSaleUuid(refundIdValue,"退款记录"),key=requireAfterSaleUuid(keyValue,"补偿操作幂等键");await prepare(principal);const result=await repository.getRefundInventoryCompensationReceipt(principal.accountId,refundId,key);if(!result)throw afterSaleError("未找到当前账号的库存补偿操作回执",404,"REFUND_INVENTORY_COMPENSATION_RECEIPT_NOT_FOUND");return result;},
    async webhook(rawBody:Buffer,signature:unknown){const verified=gateway.verifyWebhook(rawBody,signature);if(verified.ignored||!verified.result)return{received:true,ignored:true};await repository.applyProviderResult(verified.result);return{received:true};},
  };
}
export type AfterSalesService=ReturnType<typeof createAfterSalesService>;
