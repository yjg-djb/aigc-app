import { AccountErasureError,type AccountErasureClaim } from "../context/account-erasure.ts";
import { captureErasureObject,type AccountErasureObjectSnapshot } from "../context/account-erasure-object-plan.ts";
import { erasureObjectCursor } from "../storage/postgres/account-erasure-object-plan.ts";
import type { AccountErasureJournal } from "../storage/account-erasure-journal.ts";
type Store={readonly storageIdentity?:string};
/** Metadata-only bounded preparation. The pipeline cannot start any provider deletion until
 * every exact original destination has been resolved and the independent plan is sealed. */
export function createAccountErasureObjectPlanService(repository:{page(c:AccountErasureClaim,after:string,s:AbortSignal):Promise<readonly AccountErasureObjectSnapshot[]>},journal:Pick<AccountErasureJournal,"objectPlanState"|"pendingObjectPage"|"appendObjectPage"|"sealObjectPlan"|"objectPlan"|"objectPage">,stores:{readonly photos:ReadonlyMap<string,Store>;readonly materials:ReadonlyMap<string,Store>;readonly privateResults:ReadonlyMap<string,Store>}){
 const frozen={photos:new Map(stores.photos),materials:new Map(stores.materials),privateResults:new Map(stores.privateResults)};
 const bind=(o:AccountErasureObjectSnapshot,owner:string)=>{const item=captureErasureObject(o,owner),family=item.kind.startsWith("photo_")?frozen.photos:item.kind==="material"?frozen.materials:frozen.privateResults;const storage=family.get(item.storageIdentity);
  if(!storage||storage.storageIdentity!==item.storageIdentity)throw new AccountErasureError("ACCOUNT_ERASURE_OBJECT_PLAN_ORIGINAL_STORE_REQUIRED");return item;};
 const verifyAll=async(work:{requestId:string;userId:string},s:AbortSignal)=>{const plan=await journal.objectPlan(work);for(let i=0;i<plan.pageCount;i++){s.throwIfAborted();for(const object of await journal.objectPage(work,i))bind(object,work.userId);}s.throwIfAborted();};
 return {async prepare(c:AccountErasureClaim,s:AbortSignal):Promise<{complete:boolean}>{
  s.throwIfAborted();if(c.nextStep!=="private_data")throw new AccountErasureError("ACCOUNT_ERASURE_OBJECT_PLAN_PHASE_INVALID");
  const work={requestId:c.requestId,userId:c.userId},state=await journal.objectPlanState(work);
  if(state.sealed){await verifyAll(work,s);return {complete:true};}
  let cursor="";if(state.pageCount){const previous=await journal.pendingObjectPage(work,state.pageCount-1);if(!previous.length)throw new AccountErasureError("ACCOUNT_ERASURE_OBJECT_PLAN_PAGE_INVALID");cursor=erasureObjectCursor(previous[previous.length-1]!);}
  const next=await repository.page(c,cursor,s);s.throwIfAborted();if(next.length>100)throw new AccountErasureError("ACCOUNT_ERASURE_OBJECT_PLAN_PAGE_INVALID");
  const exact=next.map(o=>bind(o,c.userId));
  if(exact.length){await journal.appendObjectPage(work,state.pageCount,exact);s.throwIfAborted();return {complete:false};}
  await journal.sealObjectPlan(work,state.pageCount);await verifyAll(work,s);return {complete:true};
 }};
}
