import {createHash} from "node:crypto";
import {AccountErasureError} from "../context/account-erasure.ts";
import {captureErasureObject,type AccountErasureObjectSnapshot} from "../context/account-erasure-object-plan.ts";
import type {AccountErasureRestoreWork} from "../storage/account-erasure-journal.ts";
import {createPostgresAccountErasureRestore,type RestoreOwner} from "../storage/postgres/account-erasure-restore.ts";
import {createPostgresAccountErasureCoordinator} from "../storage/postgres/account-erasure-coordinator.ts";
import {createAccountErasureRuntime,type AccountErasureRuntimeDependencies} from "./account-erasure-runtime.ts";
const fail=(s:string)=>new AccountErasureError('ACCOUNT_ERASURE_RESTORE_'+s);
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function replayId(snapshot:string,owner:string){const s=hash(['ido-account-restore-request-v1',snapshot,owner]);return `${s.slice(0,8)}-${s.slice(8,12)}-5${s.slice(13,16)}-a${s.slice(17,20)}-${s.slice(20,32)}`;}
type Page={work:AccountErasureRestoreWork;index:number;start:number;length:number};
interface OwnerPlan {readonly owner:RestoreOwner;readonly pages:readonly Page[];readonly sources:readonly AccountErasureRestoreWork[];}
/** Explicit offline replay. No guessed identities/buckets, successful-DELETE assumption,
 * reset of old proofs, naked DML, automatic retries or admission-opening capability. */
export function createAccountErasureRestoreService(d:AccountErasureRuntimeDependencies){
 const repository=createPostgresAccountErasureRestore(d.database),coordinator=createPostgresAccountErasureCoordinator(d.database);
 const stores={photos:new Map(d.stores.photos),materials:new Map(d.stores.materials),privateResults:new Map(d.stores.privateResults)};
 const bind=(o:AccountErasureObjectSnapshot,owner:string)=>{const exact=captureErasureObject(o,owner),family=exact.kind.startsWith('photo_')?stores.photos:exact.kind==='material'?stores.materials:stores.privateResults;if(family.get(exact.storageIdentity)?.storageIdentity!==exact.storageIdentity)throw fail('ORIGINAL_STORE_REQUIRED');return exact;};
 let plans:readonly OwnerPlan[]|null=null,running=false;
 const runtimes=new Map<string,ReturnType<typeof createAccountErasureRuntime>>();
 async function exclusive<T>(s:AbortSignal,f:()=>Promise<T>){if(running)throw fail('ALREADY_RUNNING');running=true;try{s.throwIfAborted();const r=await f();s.throwIfAborted();return r;}finally{running=false;}}
 return {
  /** Validates EVERY independent plan and original binding before the first freeze.
   * Only page positions/counts are cached; object descriptors are re-read with HMAC on use. */
  prepare(snapshotCreatedAt:string,snapshotSha256:string,s:AbortSignal){return exclusive(s,async()=>{
   if(!/^[a-f0-9]{64}$/u.test(snapshotSha256))throw fail('SNAPSHOT_INVALID');
   await repository.gate();await coordinator.status();
   const works=await d.journal.restoreWork(snapshotCreatedAt);if(works.length>10000)throw fail('BATCH_LIMIT');
   const grouped=new Map<string,AccountErasureRestoreWork[]>();
   for(const w of works){const a=grouped.get(w.userId)??[];if(a.length&&JSON.stringify(a[0]!.identity)!==JSON.stringify(w.identity))throw fail('IDENTITY_CONFLICT');a.push(w);grouped.set(w.userId,a);}
   const prepared:OwnerPlan[]=[];
   for(const [userId,all] of [...grouped].sort(([a],[b])=>a.localeCompare(b))){
    const replayRequestId=replayId(snapshotSha256,userId),sources=all.filter(w=>w.requestId!==replayRequestId).sort((a,b)=>a.requestId.localeCompare(b.requestId));
    if(!sources.length)throw fail('ORIGINAL_ACCEPTANCE_REQUIRED');let expectedObjects=0;
    const pages:Page[]=[],manifest:unknown[]=[];
    for(const work of sources){s.throwIfAborted();const state=await d.journal.objectPlanState(work);if(!state.sealed)throw fail('ORIGINAL_PLAN_UNSEALED');const plan=await d.journal.objectPlan(work);
     manifest.push([work.requestId,work.userId,plan.sha256,plan.pageCount]);
     for(let i=0;i<plan.pageCount;i++){s.throwIfAborted();const objects=await d.journal.objectPage(work,i);if(!objects.length||objects.length>100)throw fail('SOURCE_CHANGED');
      for(const o of objects)bind(o,userId);pages.push({work,index:i,start:expectedObjects,length:objects.length});expectedObjects+=objects.length;if(expectedObjects>409600)throw fail('BATCH_LIMIT');}
    }
    const owner:RestoreOwner={snapshotSha256,userId,replayRequestId,sourceManifestSha256:hash(manifest),expectedObjects,identity:sources[0]!.identity};
    prepared.push({owner,pages,sources});
   }
   for(const p of prepared){s.throwIfAborted();await repository.gate();await repository.prepare(p.owner);}
   plans=prepared;return {status:'restore-prepared' as const,accounts:prepared.length,objects:prepared.reduce((n,p)=>n+p.owner.expectedObjects,0),admissionOpened:false as const};
  });},
  /** At most three native object observations plus one exact account phase. Native
   * absence needs two actual observations separated by five server-clock minutes. */
  runOnce(s:AbortSignal){return exclusive(s,async()=>{
   if(!plans)throw fail('PREPARATION_REQUIRED');await repository.gate();await coordinator.status();
   for(const plan of plans){const w=plan.owner,state=await repository.pending(w);if(state.root_complete)continue;
    if(state.job_state==='attention_required')return {status:'attention_required' as const,code:state.job_error&&/^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(state.job_error)?state.job_error:'ACCOUNT_ERASURE_RESTORE_ACCOUNT_REVIEW_REQUIRED',admissionOpened:false as const};
    let root=runtimes.get(w.replayRequestId);if(!root){root=createAccountErasureRuntime({...d,onlyRequestId:w.replayRequestId});runtimes.set(w.replayRequestId,root);}
    if(state.profile_present){
     const result=await root.runAccountPhase(s);await repository.gate();
     if(result.status==='attention_required'||result.status==='completion_record_pending')return {status:'attention_required' as const,code:'ACCOUNT_ERASURE_RESTORE_ACCOUNT_REVIEW_REQUIRED',account:result,admissionOpened:false as const};
     // A sealed new plan attests that the CURRENT restored DB passed real metadata,
     // writer, financial and evidence checks. Until then old orphan objects cannot move.
     const newState=await d.journal.objectPlanState({userId:w.userId,requestId:w.replayRequestId});
     if(!newState.sealed)return {status:'pending' as const,nextCheckAt:new Date(Date.now()+10000).toISOString(),admissionOpened:false as const};
    }
    if(!state.objects_complete){
     if(state.next_check_at.getTime()>Date.now())return {status:'pending' as const,nextCheckAt:state.next_check_at.toISOString(),admissionOpened:false as const};
     let cursor=state.scan_cursor,observed=0;
     while(cursor<w.expectedObjects&&observed<3){
      const page=plan.pages.find(p=>cursor>=p.start&&cursor<p.start+p.length);if(!page)throw fail('SOURCE_CHANGED');
      const objects=await d.journal.objectPage(page.work,page.index),object=bind(objects[cursor-page.start]!,w.userId);s.throwIfAborted();
      const objectSha=hash([page.work.requestId,page.index,cursor-page.start,object]);let retainUntil:string|null=null;
      if(object.copy){
       const current=await repository.retainedCopy(w,object),original=object.retainUntil;
       retainUntil=[current,original].filter((v):v is string=>!!v&&Date.parse(v)>Date.now()).sort((a,b)=>Date.parse(b)-Date.parse(a))[0]??null;
       if(retainUntil){
        // An older DB that predates the order cannot prove its financial/evidence closure.
        if(!current||Date.parse(current)<Date.parse(retainUntil))throw fail('FINANCIAL_RECONCILIATION_REQUIRED');
        await repository.gate();const native=stores.privateResults.get(object.storageIdentity)!;
        const bytes=await native.read(object.objectKey,{signal:s,maxBytes:object.copy.byteLength,storageIdentity:object.storageIdentity});s.throwIfAborted();await repository.gate();
        if(bytes.byteLength!==object.copy.byteLength||createHash('sha256').update(bytes).digest('hex')!==object.copy.sha256)throw fail('RETAINED_COPY_UNCONFIRMED');
       }
      }
      if(!retainUntil){
       await repository.gate();let receipt:{outcome:'absence_observed';objectKey:string};
       if(object.copy)receipt=await stores.privateResults.get(object.storageIdentity)!.removeUnusedDesignerCopy(object.copy,s);
       else if(object.kind==='material'){
        const extension=object.objectKey.split('.').at(-1),types:{[k:string]:'image/png'|'image/jpeg'|'image/webp'|'video/mp4'|'video/quicktime'}={png:'image/png',jpg:'image/jpeg',webp:'image/webp',mp4:'video/mp4',mov:'video/quicktime'};
        const contentType=types[extension!];if(!contentType)throw fail('SOURCE_CHANGED');
        receipt=await stores.materials.get(object.storageIdentity)!.removeMaterial({id:object.resourceId,ownerId:w.userId,objectKey:object.objectKey,storageIdentity:object.storageIdentity,contentType,state:'revoked'},s);
       }else receipt=await (object.kind.startsWith('photo_')?stores.photos:stores.privateResults).get(object.storageIdentity)!.remove(object.objectKey,s,object.storageIdentity);
       s.throwIfAborted();await repository.gate();if(receipt.outcome!=='absence_observed'||receipt.objectKey!==object.objectKey)throw fail('NATIVE_PROOF_UNCONFIRMED');
      }
      await repository.observe(w,cursor,objectSha,retainUntil);cursor++;observed++;
     }
     if(cursor===w.expectedObjects)await repository.finishObjects(w);
     const next=await repository.pending(w);if(!next.objects_complete)return {status:'pending' as const,observedObjects:observed,nextCheckAt:next.next_check_at.toISOString(),admissionOpened:false as const};
    }
    if(!state.profile_present){await repository.gate();const result=await d.identity.erase(w.identity,s);s.throwIfAborted();await repository.gate();if(result.outcome!=='absence_observed')throw fail('IDENTITY_UNCONFIRMED');}
    const newPlan=state.profile_present?await d.journal.objectPlan({userId:w.userId,requestId:w.replayRequestId}):null;
    if(!await repository.finishRoot(w,newPlan?.sha256??null))return {status:'pending' as const,nextCheckAt:new Date(Date.now()+10000).toISOString(),admissionOpened:false as const};
    // Accepted work may have crashed before its original DB completion. A complete
    // fresh replay proves the same owner/identity/files; only now seal that acceptance.
    for(const source of plan.sources)if(source.state==='accepted')await d.journal.complete(source);
    return {status:'account-replayed' as const,admissionOpened:false as const};
   }
   await repository.gate();return {status:'restore-replay-verified' as const,accounts:plans.length,admissionOpened:false as const};
  });},
 };
}
