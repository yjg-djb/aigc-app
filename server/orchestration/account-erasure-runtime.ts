import {createAccountErasureAdmissionPulse} from "../storage/postgres/account-erasure-admission.ts";
import {createPostgresAccountProofRetention} from "../storage/postgres/account-proof-retention.ts";
import {createPostgresAccountCaseErasure} from "../storage/postgres/account-case-erasure.ts";
import {createPostgresAccountOperationalRetention} from "../storage/postgres/account-operational-retention.ts";
import {createPostgresAccountErasureRestore} from "../storage/postgres/account-erasure-restore.ts";
import type { Database } from "../core/database.ts";
import type { AccountIdentityEraser } from "../context/account-erasure.ts";
import {AccountErasureError} from "../context/account-erasure.ts";
import type { PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";
import type { PrivateResultReader } from "../context/ai-private-result.ts";
import type { MaterialObjectCleaner } from "../context/creative-material.ts";
import type { UnusedDesignerCopyCleaner } from "../context/account-purchase-erasure.ts";
import type { AccountErasureJournal } from "../storage/account-erasure-journal.ts";
import { createPostgresAccountErasureCoordinator } from "../storage/postgres/account-erasure-coordinator.ts";
import { createPostgresAccountErasureObjectPlan } from "../storage/postgres/account-erasure-object-plan.ts";
import { createPostgresAccountPhotoErasureRepository } from "../storage/postgres/account-photo-erasure-repository.ts";
import { createPostgresAccountArtifactRepository } from "../storage/postgres/account-artifact-erasure-repository.ts";
import { createPostgresAccountPurchaseErasureRepository } from "../storage/postgres/account-purchase-erasure-repository.ts";
import { createPostgresAccountTradeRetentionRepository } from "../storage/postgres/account-trade-retention-repository.ts";
import { createPostgresAccountHistoryEraser } from "../storage/postgres/account-history-erasure.ts";
import { createPostgresAccountPersonalDataEraser } from "../storage/postgres/account-personal-data-erasure.ts";
import { createPostgresAccountContentEraser } from "../storage/postgres/account-content-erasure.ts";
import { createPostgresAccountDatabaseEraser } from "../storage/postgres/account-database-erasure.ts";
import { createPostgresAccountAuxiliaryEraser } from "../storage/postgres/account-auxiliary-erasure.ts";
import { createPostgresAccountSecurityErasure } from "../storage/postgres/account-security-erasure.ts";
import { createPostgresRetentionExpiryRepository } from "../storage/postgres/account-retention-expiry-repository.ts";
import { createAccountDataErasurePipeline } from "./account-data-erasure-pipeline.ts";
import { createAccountErasureObjectPlanService } from "./account-erasure-object-plan-service.ts";
import { createAccountErasureWorker } from "./account-erasure-worker.ts";
import { createAccountPhotoErasureService } from "./account-photo-erasure-service.ts";
import { createAccountArtifactErasureService } from "./account-artifact-erasure-service.ts";
import { createAccountPurchaseErasureService } from "./account-purchase-erasure-service.ts";
import { createAccountTradeRetentionService } from "./account-trade-retention-service.ts";
import { createAccountRetentionExpiryService } from "./account-retention-expiry-service.ts";

export interface AccountErasureRuntimeDependencies {
 /** Dedicated, NOINHERIT login with only the listed eraser capabilities. Never the API DB. */
 readonly database:Database;
 readonly identity:AccountIdentityEraser;
 readonly journal:AccountErasureJournal;
 /** Internal closed-entry restore only; narrows claiming, never broadens authority. */
 readonly onlyRequestId?:string;
 readonly stores:{
  readonly photos:ReadonlyMap<string,PrivateObjectCleaner>;
  readonly materials:ReadonlyMap<string,MaterialObjectCleaner>;
  readonly privateResults:ReadonlyMap<string,PrivateObjectCleaner&PrivateResultReader&UnusedDesignerCopyCleaner>;
 };
}
/** Concrete server-only assembly. Every coverage operation is fixed; no caller-supplied
 * "verify() {}", schema migration, HTTP route, automatic admission or API startup side effect.
 * The independent journal must live outside the business database and its restore paths. */
export function createAccountErasureRuntime(d:AccountErasureRuntimeDependencies){
 const db=d.database,stores={photos:new Map(d.stores.photos),materials:new Map(d.stores.materials),privateResults:new Map(d.stores.privateResults)};
 const admission=createAccountErasureAdmissionPulse(db);
 const proofs=createPostgresAccountProofRetention(db);
 const cases=createPostgresAccountCaseErasure(db),content=createPostgresAccountContentEraser(db);
 const repository=createPostgresAccountErasureCoordinator(db,d.onlyRequestId),security=createPostgresAccountSecurityErasure(db),operational=createPostgresAccountOperationalRetention(db),restore=createPostgresAccountErasureRestore(db);
 const plan=createAccountErasureObjectPlanService(createPostgresAccountErasureObjectPlan(db),d.journal,stores);
 const pipeline=createAccountDataErasurePipeline({
  coverage:{async preflight(c,s){await repository.preflight(c,s);if(c.nextStep==='private_data')await cases.capture(c,s);},
   async prepareObjectPlan(c,s){const captured=await operational.capture(c,s);if(!captured.complete)return captured;const result=await plan.prepare(c,s);if(result.complete){const sealed=await d.journal.objectPlan({requestId:c.requestId,userId:c.userId});s.throwIfAborted();await repository.recordObjectPlan(c,sealed,s);if(await restore.waiting(c.requestId))return {complete:false};}return result;},
   verifyPrivateAbsence:(c,s)=>repository.verifyPrivate(c,s),verifyDatabaseClosure:(c,s)=>repository.verifyClosed(c,s)},
  trade:createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(db),stores.privateResults),
  unusedPurchases:createAccountPurchaseErasureService(createPostgresAccountPurchaseErasureRepository(db),stores.privateResults),
  photos:createAccountPhotoErasureService(createPostgresAccountPhotoErasureRepository(db),stores.photos),
  artifacts:createAccountArtifactErasureService(createPostgresAccountArtifactRepository(db),stores),
  auxiliary:createPostgresAccountAuxiliaryEraser(db),content:{capture:(c,s)=>content.capture(c,s),async runBatch(c,s){const p=await cases.runBatch(c,s);if(!p.complete)return p;return content.runBatch(c,s);}},
  history:createPostgresAccountHistoryEraser(db),personal:createPostgresAccountPersonalDataEraser(db),
  database:createPostgresAccountDatabaseEraser(db),security,
 });
 const worker=createAccountErasureWorker({repository,data:pipeline,identity:d.identity,journal:d.journal});
 const expiry=createAccountRetentionExpiryService(createPostgresRetentionExpiryRepository(db),stores.privateResults);
 let running=false;
 return {
  /** One exact request, no unrelated maintenance during an isolated restore. */
  async runAccountPhase(signal:AbortSignal){if(running)throw Error('ACCOUNT_ERASURE_RUNTIME_ALREADY_RUNNING');running=true;try{return await worker.runOnce(signal);}finally{running=false;}},
  /** One bounded account phase and one bounded due-retention batch. No overlap or blind
   * retry loop. Caller schedules the next invocation using the returned next-check time. */
  async runOnce(signal:AbortSignal){
   if(running)throw Error('ACCOUNT_ERASURE_RUNTIME_ALREADY_RUNNING');running=true;
   try{
    const safe=async<T>(work:()=>Promise<T>)=>{try{return await work();}catch(e){signal.throwIfAborted();return {status:'attention_required' as const,code:e instanceof AccountErasureError&&/^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(e.code)?e.code:'ACCOUNT_ERASURE_MAINTENANCE_UNCONFIRMED'};}};
    signal.throwIfAborted();await repository.status();const retention=await safe(()=>expiry.runOnce(signal)),logs=await safe(()=>security.prune(signal)),audits=await safe(()=>operational.prune(signal)),caseRetention=await safe(()=>cases.prune(signal)),proofRetention=await safe(()=>proofs.prune(signal)),journalRetention=await safe(()=>d.journal.prune());
    // A held old order must not starve independent due accounts. Their own fixed preflight
    // still rejects a schema/authority failure before any account or provider mutation.
    signal.throwIfAborted();const account=await worker.runOnce(signal);
    const health=[retention,logs,audits,caseRetention,proofRetention,journalRetention];
    const healthy=health.every(value=>!(typeof value==='object'&&value!==null&&('status' in value&&value.status==='attention_required'||'reviewRequired' in value&&value.reviewRequired===true)));
    if(healthy&&['idle','step_completed','step_pending'].includes(account.status)){await repository.status();await admission.pulse(signal);}
    return {account,retention,security:logs,operational:audits,cases:caseRetention,proofs:proofRetention,journal:journalRetention};
   }
   finally{running=false;}
  },
  status:()=>repository.status(),requeue:(request:string,code:string,evidenceSha256:string)=>repository.requeue(request,code,evidenceSha256),
  /** Reconcile a crash AFTER DB completion but BEFORE independent completion sealing.
   * Does not replay a pre-deletion database or authorize reopening an entry point. */
  async repairCompletionRecords(snapshotCreatedAt:string,signal:AbortSignal){
   if(running)throw Error('ACCOUNT_ERASURE_RUNTIME_ALREADY_RUNNING');running=true;
   try{const works=await d.journal.restoreWork(snapshotCreatedAt);let repaired=0,pending=0;
    for(const work of works){signal.throwIfAborted();if(work.state==='completed')continue;const state=await d.journal.objectPlanState(work);
     if(!state.sealed){pending++;continue;}const plan=await d.journal.objectPlan(work);
     if(!await repository.completionProven(work,plan.sha256,signal)){pending++;continue;}
     await d.journal.complete(work);signal.throwIfAborted();repaired++;
    }return {status:'completion-records-reconciled' as const,repaired,pendingRequests:pending,admissionOpened:false as const};
   }finally{running=false;}
  },
 };
}
