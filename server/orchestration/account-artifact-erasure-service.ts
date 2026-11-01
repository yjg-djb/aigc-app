import { AccountErasureError, type AccountErasureClaim } from "../context/account-erasure.ts";
import type { AccountArtifactRepository } from "../context/account-artifact-erasure.ts";
import type { MaterialObjectCleaner } from "../context/creative-material.ts";
import type { PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";

export function createAccountArtifactErasureService(repository: AccountArtifactRepository, stores: {
  readonly materials: ReadonlyMap<string,MaterialObjectCleaner>;
  readonly privateResults: ReadonlyMap<string,PrivateObjectCleaner>;
}, limit=3) {
  if(!Number.isSafeInteger(limit)||limit<1||limit>3) throw new AccountErasureError("ACCOUNT_ERASURE_ARTIFACT_BATCH_INVALID");
  const materials=new Map(stores.materials), results=new Map(stores.privateResults);
  return { async runBatch(claim: AccountErasureClaim, external: AbortSignal) {
    try {
      const signal=AbortSignal.any([external,AbortSignal.timeout(45_000)]);signal.throwIfAborted();
      for(const [id,store] of [...materials,...results]) if(store.storageIdentity!==id) throw new AccountErasureError("ACCOUNT_ERASURE_ARTIFACT_STORAGE_UNBOUND");
      const before=await repository.prepare(claim,{materials:[...materials.keys()],privateResults:[...results.keys()]});if(before.complete) return before;
      const sources=await repository.pending(claim,limit);
      // Bind every original destination in the batch before the first external mutation.
      const work=sources.map(source=>{
        if(source.kind==="material") {
          const store=materials.get(source.storageIdentity);
          if(!store || store.storageIdentity!==source.storageIdentity) throw new AccountErasureError("ACCOUNT_ERASURE_ARTIFACT_STORAGE_UNBOUND");
          return async()=>store.removeMaterial({...source,state:"revoked"},signal);
        }
        const store=results.get(source.storageIdentity);
        if(!store || store.storageIdentity!==source.storageIdentity) throw new AccountErasureError("ACCOUNT_ERASURE_ARTIFACT_STORAGE_UNBOUND");
        return async()=>store.remove(source.objectKey,signal,source.storageIdentity);
      });
      const outcomes=await Promise.allSettled(work.map(async(run,index)=>{
        signal.throwIfAborted();const result=await run(),source=sources[index]!;
        if(result.outcome!=="absence_observed" || result.objectKey!==source.objectKey) throw new AccountErasureError("ACCOUNT_ERASURE_ARTIFACT_DELETE_UNCONFIRMED");
        signal.throwIfAborted();await repository.acknowledge(claim,source);
      }));
      if(outcomes.some(outcome=>outcome.status==="rejected")) throw new AccountErasureError("ACCOUNT_ERASURE_ARTIFACT_DELETE_UNCONFIRMED");
      signal.throwIfAborted();return await repository.finish(claim);
    } catch(cause) {
      if(cause instanceof AccountErasureError && /^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(cause.code)) throw cause;
      throw new AccountErasureError("ACCOUNT_ERASURE_ARTIFACT_STEP_UNCONFIRMED");
    }
  } };
}
