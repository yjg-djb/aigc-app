import { AccountErasureError } from "../context/account-erasure.ts";
import type { RetentionExpiryRepository } from "../context/account-retention-expiry.ts";
import type { UnusedDesignerCopyCleaner } from "../context/account-purchase-erasure.ts";
import { captureDesignerDeliveryCopy } from "../context/designer-delivery-copy.ts";
import { privateResultId } from "../context/ai-private-result.ts";

/** Background-only. The typed protected-copy native DELETE+HEAD capability is reused after
 * the separate repository proves expiry; it is never supplied to generic result cleanup or HTTP.
 * A first native absence is NOT completion: the database requires a second observation after
 * five actual minutes. Legal/source holds and three uncertain native attempts need attention. */
export function createAccountRetentionExpiryService(repository:RetentionExpiryRepository,stores:ReadonlyMap<string,UnusedDesignerCopyCleaner>){
 const original=new Map(stores);
 for(const [id,store] of original)if(store.storageIdentity!==id||!/^(oss|s3)-v1:[a-f0-9]{64}$/u.test(id))throw new AccountErasureError("ACCOUNT_ERASURE_RETENTION_ORIGINAL_STORE_REQUIRED");
 return {async runOnce(external:AbortSignal){
  const signal=AbortSignal.any([external,AbortSignal.timeout(45_000)]);signal.throwIfAborted();
  const claims=await repository.claim([...original.keys()]);if(claims.length>3)throw new AccountErasureError("ACCOUNT_ERASURE_RETENTION_BATCH_INVALID");
  // Bind all original stores before the first external mutation in this batch.
  const work=claims.map(c=>{const copy=captureDesignerDeliveryCopy(c.copy);[c.requestId,c.ownerId,c.versionId,c.token].forEach(privateResultId);
   if(copy.userId!==c.ownerId||copy.designVersionId!==c.versionId||JSON.stringify(copy)!==JSON.stringify(c.copy)||!Number.isFinite(Date.parse(c.retainUntil))||Date.parse(c.retainUntil)>Date.now())throw new AccountErasureError("ACCOUNT_ERASURE_RETENTION_BINDING_INVALID");
   const native=original.get(c.copy.storageIdentity);if(!native||native.storageIdentity!==c.copy.storageIdentity)throw new AccountErasureError("ACCOUNT_ERASURE_RETENTION_ORIGINAL_STORE_REQUIRED");return {c:Object.freeze({...c,copy}),native};});
  const results=await Promise.allSettled(work.map(async({c,native})=>{
   try{
    signal.throwIfAborted();
    if(c.needsNativeProof){const receipt=await native.removeUnusedDesignerCopy(c.copy,signal);signal.throwIfAborted();
     if(receipt.outcome!=="absence_observed"||receipt.objectKey!==c.copy.objectKey)throw new AccountErasureError("ACCOUNT_ERASURE_RETENTION_COPY_UNCONFIRMED");await repository.acknowledge(c);
    }
    signal.throwIfAborted();return await repository.finish(c);
   }catch{try{await repository.fail(c);}catch{throw new AccountErasureError("ACCOUNT_ERASURE_RETENTION_CLAIM_UNCONFIRMED");}throw new AccountErasureError("ACCOUNT_ERASURE_RETENTION_COPY_UNCONFIRMED");}
  }));
  signal.throwIfAborted();if(results.some(r=>r.status==='rejected'))throw new AccountErasureError("ACCOUNT_ERASURE_RETENTION_BATCH_UNCONFIRMED");
  const expiredContacts=await repository.expireContacts();signal.throwIfAborted();
  const progress=await repository.status();signal.throwIfAborted();
  return {status:progress.reviewRequired?'attention_required' as const:claims.length?'batch_observed' as const:'idle' as const,claimedCopies:claims.length,expiredCopies:results.filter(r=>r.status==='fulfilled'&&r.value).length,expiredContactRecords:expiredContacts,...progress};
 }};
}
