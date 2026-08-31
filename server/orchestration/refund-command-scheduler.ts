import {
  afterSaleError,
  normalizeRefundCommandLeaseSeconds,
  normalizeRefundCommandWorkerId,
  type AfterSalesRepository,
  type ProviderRefundResult,
  type RefundCommandRunResult,
  type RefundGateway,
} from "../context/after-sales.ts";

function errorDetails(error:unknown):{readonly code:string;readonly message:string;readonly retryable:boolean}{
  if(error instanceof Error){
    const details=error as Error&{readonly code?:unknown;readonly retryable?:unknown};
    return{code:String(details.code||"REFUND_COMMAND_PROCESSING_FAILED").slice(0,120),message:error.message||"Refund command processing failed",retryable:details.retryable!==false};
  }
  return{code:"REFUND_COMMAND_PROCESSING_FAILED",message:"Refund command processing failed",retryable:true};
}

function retryDelaySeconds(attemptCount:number):number{return Math.min(1_800,30*(2**Math.max(0,Math.min(attemptCount-1,6))));}

export function createRefundCommandScheduler(repository:AfterSalesRepository,gateway:RefundGateway){
  return{
    async processNext(workerIdValue:unknown,leaseSecondsValue:unknown=60):Promise<RefundCommandRunResult>{
      if(!gateway.configured)return{gatewayConfigured:false,claimed:false,commandId:null,status:null,providerStatus:null,errorCode:null};
      const workerId=normalizeRefundCommandWorkerId(workerIdValue),leaseSeconds=normalizeRefundCommandLeaseSeconds(leaseSecondsValue),command=await repository.claimRefundCommand(workerId,leaseSeconds,gateway.provider);
      if(!command)return{gatewayConfigured:true,claimed:false,commandId:null,status:null,providerStatus:null,errorCode:null};
      if(command.provider!==gateway.provider){
        const error=afterSaleError("退款命令渠道未在当前 Worker 开放",503,"REFUND_COMMAND_PROVIDER_NOT_AVAILABLE");
        Object.assign(error,{retryable:false});
        const failed=await repository.failRefundCommand(command.id,workerId,command.attemptCount,errorDetails(error),retryDelaySeconds(command.attemptCount));
        return{gatewayConfigured:true,claimed:true,commandId:command.id,status:failed.status,providerStatus:null,errorCode:"REFUND_COMMAND_PROVIDER_NOT_AVAILABLE"};
      }
      let result:ProviderRefundResult;
      try{
        result=await gateway.requestRefund({localRefundId:command.refundId,providerPaymentId:command.providerPaymentId,amount:command.amount,currency:command.currency,idempotencyKey:command.providerIdempotencyKey});
      }catch(error){
        const details=errorDetails(error),failed=await repository.failRefundCommand(command.id,workerId,command.attemptCount,details,retryDelaySeconds(command.attemptCount));
        return{gatewayConfigured:true,claimed:true,commandId:command.id,status:failed.status,providerStatus:null,errorCode:details.code};
      }
      try{
        const completed=await repository.completeRefundCommand(command.id,workerId,command.attemptCount,result);
        return{gatewayConfigured:true,claimed:true,commandId:command.id,status:completed.status,providerStatus:result.status,errorCode:null};
      }catch(error){
        const details=errorDetails(error);
        if(details.code==="REFUND_COMMAND_LEASE_LOST"){
          await repository.applyProviderResult(result);
          return{gatewayConfigured:true,claimed:true,commandId:command.id,status:null,providerStatus:result.status,errorCode:details.code};
        }
        const failed=await repository.failRefundCommand(command.id,workerId,command.attemptCount,details,retryDelaySeconds(command.attemptCount));
        return{gatewayConfigured:true,claimed:true,commandId:command.id,status:failed.status,providerStatus:null,errorCode:details.code};
      }
    },
  };
}

export type RefundCommandScheduler=ReturnType<typeof createRefundCommandScheduler>;
