import {
  normalizePaymentQueryLeaseSeconds,
  normalizePaymentQueryWorkerId,
  normalizeVerifiedPaymentFact,
  paymentError,
  type PaymentGateway,
  type PaymentQueryRunResult,
  type PaymentRepository,
} from "../context/payment.ts";

function errorDetails(error:unknown):{readonly code:string;readonly message:string;readonly retryable:boolean}{
  if(error instanceof Error){
    const details=error as Error&{readonly code?:unknown;readonly retryable?:unknown};
    return{code:String(details.code||"PAYMENT_QUERY_PROCESSING_FAILED").slice(0,120),message:error.message||"Payment query processing failed",retryable:details.retryable!==false};
  }
  return{code:"PAYMENT_QUERY_PROCESSING_FAILED",message:"Payment query processing failed",retryable:true};
}

function delaySeconds(attemptCount:number,providerPending:boolean):number{
  const base=providerPending?15:30,ceiling=providerPending?300:1_800;
  return Math.min(ceiling,base*(2**Math.max(0,Math.min(attemptCount-1,6))));
}

export type PaymentQueryGateway = Pick<PaymentGateway, "configured" | "state" | "supports" | "queryPayment">;

export function createPaymentQueryScheduler(repository:PaymentRepository,gateway:PaymentQueryGateway){
  return{
    async processNext(workerIdValue:unknown,leaseSecondsValue:unknown=60):Promise<PaymentQueryRunResult>{
      if(!gateway.configured||!gateway.state.configured)return{gatewayConfigured:false,claimed:false,jobId:null,status:null,outcome:null,errorCode:null};
      const providers=[...new Set(gateway.state.providers.map(provider=>String(provider).trim().toLowerCase()).filter(provider=>provider&&gateway.supports(provider)))];
      if(providers.length===0)return{gatewayConfigured:true,claimed:false,jobId:null,status:null,outcome:null,errorCode:"PAYMENT_QUERY_PROVIDER_NOT_AVAILABLE"};
      const workerId=normalizePaymentQueryWorkerId(workerIdValue),leaseSeconds=normalizePaymentQueryLeaseSeconds(leaseSecondsValue),job=await repository.claimQueryJob(workerId,leaseSeconds,providers);
      if(!job)return{gatewayConfigured:true,claimed:false,jobId:null,status:null,outcome:null,errorCode:null};
      if(!providers.includes(job.provider)||!gateway.supports(job.provider)){
        const error=paymentError("支付查单任务渠道未在当前 Worker 开放",503,"PAYMENT_QUERY_PROVIDER_NOT_AVAILABLE");
        const failed=await repository.failQueryJob(job.id,workerId,job.attemptCount,errorDetails(error),delaySeconds(job.attemptCount,false));
        return{gatewayConfigured:true,claimed:true,jobId:job.id,status:failed.status,outcome:null,errorCode:"PAYMENT_QUERY_PROVIDER_NOT_AVAILABLE"};
      }
      try{
        const fact=normalizeVerifiedPaymentFact(await gateway.queryPayment({localPaymentId:job.paymentId,orderId:job.orderId,provider:job.provider,providerPaymentId:job.providerPaymentId,amountMinor:job.amountMinor,currency:job.currency}),job.provider);
        if(fact.verificationMethod!=="provider_query")throw paymentError("服务端查单没有返回可信查询事实",502,"PAYMENT_QUERY_FACT_INVALID");
        if(fact.providerPaymentId!==job.providerPaymentId)throw paymentError("服务端查单返回了不属于当前支付意图的渠道流水",502,"PAYMENT_QUERY_REFERENCE_MISMATCH");
        const result=await repository.applyProviderFact(fact),updated=await repository.completeQueryJob(job.id,workerId,job.attemptCount,result.outcome,delaySeconds(job.attemptCount,result.outcome==="pending"));
        return{gatewayConfigured:true,claimed:true,jobId:job.id,status:updated.status,outcome:result.outcome,errorCode:null};
      }catch(error){
        const details=errorDetails(error),updated=await repository.failQueryJob(job.id,workerId,job.attemptCount,details,delaySeconds(job.attemptCount,false));
        return{gatewayConfigured:true,claimed:true,jobId:job.id,status:updated.status,outcome:null,errorCode:details.code};
      }
    },
  };
}

export type PaymentQueryScheduler=ReturnType<typeof createPaymentQueryScheduler>;
