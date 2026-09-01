export interface TelemetryBatch<T>{readonly idempotencyKey:string;readonly events:readonly T[];}
export type TelemetryFlushResult={readonly status:"accepted";readonly accepted:number}|{readonly status:"deferred";readonly error:unknown}|{readonly status:"idle"};

export function createTelemetryBatchBuffer<T>(configuration:{readonly batchSize:number;readonly maxQueue:number;createIdempotencyKey():string;send(batch:TelemetryBatch<T>):Promise<{accepted:number}>;onFailure(error:unknown):void;onOverflow(droppedCount:number):void}){
  const queue:T[]=[];
  let pending:TelemetryBatch<T>|null=null,inFlight:Promise<TelemetryFlushResult>|null=null,generation=0;
  function enqueue(event:T):void{queue.push(event);const protectedCount=pending?.events.length??0,overflow=queue.length-configuration.maxQueue;if(overflow>0){queue.splice(protectedCount,overflow);configuration.onOverflow(overflow);}}
  function clear():void{generation++;queue.splice(0);pending=null;}
  function queuedCount():number{return queue.length;}
  function flush():Promise<TelemetryFlushResult>{
    if(inFlight)return inFlight;
    if(!pending&&queue.length)pending={idempotencyKey:configuration.createIdempotencyKey(),events:queue.slice(0,configuration.batchSize)};
    if(!pending)return Promise.resolve({status:"idle"});
    const attempt=pending,attemptGeneration=generation;
    inFlight=(async()=>{try{const result=await configuration.send(attempt);if(result.accepted!==0&&result.accepted!==attempt.events.length)throw new Error("观测批次回执数量不一致");if(generation===attemptGeneration&&pending===attempt){queue.splice(0,attempt.events.length);pending=null;}return{status:"accepted" as const,accepted:result.accepted};}catch(error){configuration.onFailure(error);return{status:"deferred" as const,error};}finally{inFlight=null;}})();
    return inFlight;
  }
  return{enqueue,clear,flush,queuedCount};
}
