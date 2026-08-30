import { requirePlatformAdmin,type IdentityPrincipal } from "../context/account.ts";
import {
  normalizePaymentAnomalyQuery,normalizePaymentAnomalyWindowDays,normalizePaymentIntent,normalizePaymentOrphanQuery,normalizePaymentQueryBacklogQuery,normalizePaymentQueryJobQuery,normalizePaymentQueryStaleMinutes,normalizeProviderIntentResult,normalizeVerifiedPaymentFact,paymentError,paymentFingerprint,paymentGatewayError,
  requirePaymentIdempotencyKey,requirePaymentUuid,type PaymentGateway,type PaymentMutationResult,type PaymentRepository,
} from "../context/payment.ts";

interface Maintenance { expirePendingOrders(limit:number,userId?:string):Promise<number>;dispatchOutbox(limit:number):Promise<number>; }

export function createPaymentService(repository:PaymentRepository,gateway:PaymentGateway,maintenance?:Maintenance){
  async function prepare(principal:IdentityPrincipal):Promise<void>{await repository.ensurePrincipal(principal);if(maintenance){const expired=await maintenance.expirePendingOrders(50,principal.accountId);if(expired>0)await maintenance.dispatchOutbox(20);}}
  async function prepareAdmin(principal:IdentityPrincipal):Promise<void>{requirePlatformAdmin(principal);await repository.ensurePrincipal(principal);}
  function assertGateway(provider:string):void{if(!gateway.state.configured||!gateway.configured)throw paymentError("支付网关尚未配置，订单只能保持待支付状态",503,"PAYMENT_NOT_CONFIGURED");if(!gateway.supports(provider)||!gateway.state.providers.includes(provider))throw paymentError("所选支付渠道尚未开放",503,"PAYMENT_PROVIDER_NOT_AVAILABLE");}
  async function authority(principal:IdentityPrincipal,orderIdValue:unknown){const orderId=requirePaymentUuid(orderIdValue,"订单");await prepare(principal);const found=await repository.authority(principal.accountId,orderId);if(!found)throw paymentError("订单不存在",404,"ORDER_NOT_FOUND");return{...found,gateway:{configured:gateway.state.configured,providers:gateway.state.providers}};}
  return{
    authority,
    async createIntent(principal:IdentityPrincipal,orderIdValue:unknown,body:unknown,keyValue:unknown):Promise<PaymentMutationResult>{
      const orderId=requirePaymentUuid(orderIdValue,"订单"),input=normalizePaymentIntent(body),key=requirePaymentIdempotencyKey(keyValue),fingerprint=paymentFingerprint({orderId,...input});assertGateway(input.provider);await prepare(principal);
      const reservation=await repository.reserveIntent(principal.accountId,orderId,input,key,fingerprint);
      if(reservation.attempt.status==="failed")throw paymentError("该支付意图已明确失败，请重新发起并使用新的幂等键",409,"PAYMENT_INTENT_TERMINAL");
      if(reservation.attempt.providerPaymentId){const item=await repository.authority(principal.accountId,orderId);if(!item)throw paymentError("支付权威状态读取失败",409,"PAYMENT_AUTHORITY_READ_FAILED");return{status:200,item,replayed:true};}
      const request={localPaymentId:reservation.attempt.id,orderId,orderNo:reservation.order.orderNo,provider:input.provider,amountMinor:reservation.order.totalMinor,currency:reservation.order.currency,expiresAt:reservation.order.paymentDueAt,idempotencyKey:key};
      let providerResult;
      try{providerResult=normalizeProviderIntentResult(await gateway.createIntent(request),request);}
      catch(error){const normalized=paymentGatewayError(error),retryable=Boolean((normalized as Error&{retryable?:unknown}).retryable);if(!retryable)await repository.failIntent(principal.accountId,reservation.attempt.id,key,fingerprint,String((normalized as Error&{code?:unknown}).code||"PAYMENT_PROVIDER_REQUEST_FAILED"));throw normalized;}
      await repository.completeIntent(principal.accountId,reservation.attempt.id,key,fingerprint,providerResult);
      const item=await repository.authority(principal.accountId,orderId);if(!item)throw paymentError("支付权威状态读取失败",409,"PAYMENT_AUTHORITY_READ_FAILED");return{status:reservation.created?201:200,item,replayed:!reservation.created};
    },
    async intentByIdempotencyKey(principal:IdentityPrincipal,orderIdValue:unknown,keyValue:unknown){const orderId=requirePaymentUuid(orderIdValue,"订单"),key=requirePaymentIdempotencyKey(keyValue);await prepare(principal);const item=await repository.intentByIdempotencyKey(principal.accountId,orderId,key);if(!item)throw paymentError("未找到该支付意图",404,"PAYMENT_INTENT_NOT_FOUND");return item;},
    async refresh(principal:IdentityPrincipal,orderIdValue:unknown){const orderId=requirePaymentUuid(orderIdValue,"订单");await prepare(principal);const attempt=await repository.latestQueryable(principal.accountId,orderId);if(!attempt)throw paymentError("当前订单没有可由服务端查询的支付意图",409,"PAYMENT_QUERY_TARGET_NOT_FOUND");assertGateway(attempt.provider);const fact=normalizeVerifiedPaymentFact(await gateway.queryPayment({localPaymentId:attempt.id,orderId,provider:attempt.provider,providerPaymentId:attempt.providerPaymentId!,amountMinor:attempt.amountMinor,currency:attempt.currency}),attempt.provider);if(fact.verificationMethod!=="provider_query")throw paymentError("服务端查单没有返回可信查询事实",502,"PAYMENT_QUERY_FACT_INVALID");if(fact.providerPaymentId!==attempt.providerPaymentId)throw paymentError("服务端查单返回了不属于当前支付意图的渠道流水",502,"PAYMENT_QUERY_REFERENCE_MISMATCH");await repository.applyProviderFact(fact);return authority(principal,orderId);},
    async anomalySummary(principal:IdentityPrincipal,windowDaysValue:unknown){await prepareAdmin(principal);return repository.anomalySummary(normalizePaymentAnomalyWindowDays(windowDaysValue));},
    async anomalies(principal:IdentityPrincipal,query:{readonly outcome:unknown;readonly cursor:unknown;readonly limit:unknown}){await prepareAdmin(principal);const page=await repository.listAnomalies(normalizePaymentAnomalyQuery(query));return{items:page.items,next_cursor:page.nextCursor};},
    async anomalyDetail(principal:IdentityPrincipal,orderIdValue:unknown){await prepareAdmin(principal);const orderId=requirePaymentUuid(orderIdValue,"订单"),detail=await repository.anomalyDetail(orderId);if(!detail)throw paymentError("支付异常记录不存在",404,"PAYMENT_ANOMALY_NOT_FOUND");return detail;},
    async paymentOperationsSummary(principal:IdentityPrincipal,windowDaysValue:unknown,staleMinutesValue:unknown){await prepareAdmin(principal);return repository.paymentOperationsSummary(normalizePaymentAnomalyWindowDays(windowDaysValue),normalizePaymentQueryStaleMinutes(staleMinutesValue));},
    async orphanedFacts(principal:IdentityPrincipal,query:{readonly provider:unknown;readonly cursor:unknown;readonly limit:unknown}){await prepareAdmin(principal);const page=await repository.listOrphanedFacts(normalizePaymentOrphanQuery(query));return{items:page.items,next_cursor:page.nextCursor};},
    async queryBacklog(principal:IdentityPrincipal,query:{readonly provider:unknown;readonly staleMinutes:unknown;readonly cursor:unknown;readonly limit:unknown}){await prepareAdmin(principal);const page=await repository.listQueryBacklog(normalizePaymentQueryBacklogQuery(query));return{as_of:page.asOf,items:page.items,next_cursor:page.nextCursor};},
    async queryJobs(principal:IdentityPrincipal,query:{readonly status:unknown;readonly provider:unknown;readonly cursor:unknown;readonly limit:unknown}){await prepareAdmin(principal);const page=await repository.listQueryJobs(normalizePaymentQueryJobQuery(query));return{items:page.items,next_cursor:page.nextCursor,gateway:{configured:gateway.state.configured,providers:gateway.state.providers}};},
    async webhook(providerValue:unknown,rawBody:Buffer,headers:Readonly<Record<string,string|readonly string[]|undefined>>){const provider=String(providerValue??"").trim().toLowerCase();assertGateway(provider);const fact=normalizeVerifiedPaymentFact(await gateway.verifyWebhook({provider,rawBody,headers}),provider);if(fact.verificationMethod!=="webhook_signature"||!fact.signatureVerified)throw paymentError("支付回调未通过签名验证",401,"PAYMENT_WEBHOOK_SIGNATURE_INVALID");const result=await repository.applyProviderFact(fact);return{accepted:true,applied:result.applied,replayed:result.replayed,outcome:result.outcome};},
  };
}

export type PaymentService=ReturnType<typeof createPaymentService>;
