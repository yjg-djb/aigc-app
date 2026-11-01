import { AccountErasureError,type AccountDataEraser,type AccountErasureClaim,type AccountErasurePhaseOutcome } from "../context/account-erasure.ts";

interface BatchProgress {readonly complete:boolean;readonly nextCheckAt?:string|null;}
interface BatchStage {runBatch(claim:AccountErasureClaim,signal:AbortSignal):Promise<BatchProgress>;}
interface CaptureStage extends BatchStage {capture(claim:AccountErasureClaim,signal:AbortSignal):Promise<unknown>;}
export interface AccountErasurePipelineDependencies {
 readonly coverage:{
  /** Concrete production assembly must check every observed data domain and all original
   * storage bindings here, before metadata capture or irreversible provider work. */
  preflight(claim:AccountErasureClaim,signal:AbortSignal):Promise<void>;
  prepareObjectPlan(claim:AccountErasureClaim,signal:AbortSignal):Promise<{readonly complete:boolean}>;
  verifyPrivateAbsence(claim:AccountErasureClaim,signal:AbortSignal):Promise<void>;
  verifyDatabaseClosure(claim:AccountErasureClaim,signal:AbortSignal):Promise<void>;
 };
 readonly security:BatchStage;
 readonly trade:BatchStage&{prepare(claim:AccountErasureClaim,signal:AbortSignal):Promise<{readonly planReady:boolean}>};
 readonly unusedPurchases:BatchStage;
 readonly photos:BatchStage;
 readonly artifacts:BatchStage;
 readonly auxiliary:CaptureStage;
 readonly content:CaptureStage;
 readonly history:BatchStage;
 readonly personal:BatchStage;
 readonly database:BatchStage&{preflight(claim:AccountErasureClaim,signal:AbortSignal):Promise<void>};
}
const fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_PIPELINE_"+s);
const pending=(progress:BatchProgress):Extract<AccountErasurePhaseOutcome,{outcome:"pending"}>=>{
 const now=Date.now();let next=now+10_000;
 if(progress.nextCheckAt!=null){const value=Date.parse(progress.nextCheckAt);if(!Number.isFinite(value)||value>now+86_400_000)throw fail("NEXT_CHECK_INVALID");next=Math.max(now+1_000,value);}
 return {outcome:"pending",nextCheckAt:new Date(next).toISOString()};
};

/** Internal stage composition only. No HTTP route, permissive coverage implementation,
 * worker startup, schema installation or admission switch. The production factory must bind
 * concrete verified repositories and stores; isolated protocol tests are not that acceptance. */
export function createAccountDataErasurePipeline(d:AccountErasurePipelineDependencies):AccountDataEraser {
 const prepared=new WeakMap<AccountErasureClaim,string>();
 const binding=(c:AccountErasureClaim)=>JSON.stringify([c.requestId,c.userId,c.token,c.nextStep,c.identity.issuer,c.identity.subject]);
 const privateStages=[d.trade,d.unusedPurchases,d.photos,d.artifacts];
 // Capture legacy ownership before file deletion; purge it before projects disappear. Project
 // ownership must remain until content/knowledge cleanup, before the remaining AI graph.
 const databaseStages=[d.history,d.auxiliary,d.personal,d.content,d.database,d.security];
 function requirePrepared(c:AccountErasureClaim,phase:"private_data"|"database",s:AbortSignal){s.throwIfAborted();const proof=prepared.get(c);prepared.delete(c);if(c.nextStep!==phase||proof!==binding(c))throw fail("PREFLIGHT_REQUIRED");}
 async function batches(stages:readonly BatchStage[],c:AccountErasureClaim,s:AbortSignal):Promise<AccountErasurePhaseOutcome>{
  const original=binding(c);
  for(const stage of stages){s.throwIfAborted();if(binding(c)!==original)throw fail("CLAIM_CHANGED");const p=await stage.runBatch(c,s);s.throwIfAborted();if(binding(c)!==original)throw fail("CLAIM_CHANGED");if(!p||typeof p.complete!=="boolean")throw fail("PROGRESS_UNCONFIRMED");if(!p.complete)return pending(p);}
  return {outcome:"complete"};
 }
 return {
  async preflight(c,s){
   prepared.delete(c);const original=binding(c),unchanged=()=>{s.throwIfAborted();if(binding(c)!==original)throw fail("CLAIM_CHANGED");};
   unchanged();await d.coverage.preflight(c,s);unchanged();
   try{await d.database.preflight(c,s);}catch(cause){
    unchanged();
    // Only the metadata-plan prerequisite is resumable here. Writers, money, licences,
    // unknown schemas or any other failure remain hard holds before native IO.
    if(c.nextStep!=="private_data"||!(cause instanceof AccountErasureError)||cause.code!=="ACCOUNT_ERASURE_DATABASE_TRADE_RETENTION_REQUIRED")throw cause;
    const plan=await d.trade.prepare(c,s);unchanged();if(!plan||typeof plan.planReady!=="boolean")throw fail("PROGRESS_UNCONFIRMED");
    return pending({complete:false});
   }
   unchanged();
   if(c.nextStep==="private_data"){
    const plan=await d.trade.prepare(c,s);unchanged();if(!plan||typeof plan.planReady!=="boolean")throw fail("PROGRESS_UNCONFIRMED");
    if(!plan.planReady)return pending({complete:false});
    await d.auxiliary.capture(c,s);unchanged();await d.content.capture(c,s);unchanged();
    const objects=await d.coverage.prepareObjectPlan(c,s);unchanged();if(!objects||typeof objects.complete!=="boolean")throw fail("PROGRESS_UNCONFIRMED");
    if(!objects.complete)return pending({complete:false});
   }else await d.coverage.verifyPrivateAbsence(c,s);
   unchanged();prepared.set(c,original);
  },
  async erasePrivateData(c,s){
   requirePrepared(c,"private_data",s);const result=await batches(privateStages,c,s);
   if(result.outcome==="complete"){await d.coverage.verifyPrivateAbsence(c,s);s.throwIfAborted();}
   return result;
  },
  async eraseDatabase(c,s){
   requirePrepared(c,"database",s);const result=await batches(databaseStages,c,s);
   if(result.outcome==="complete"){await d.coverage.verifyDatabaseClosure(c,s);s.throwIfAborted();}
   return result;
  },
 };
}
