import { AccountErasureError, type AccountErasureClaim } from "../context/account-erasure.ts";
import type { AccountPhotoErasureRepository } from "../context/account-photo-erasure.ts";
import type { PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";

/** A real data-domain implementation, not a whole-account completion claim. No network call holds a DB transaction. */
export function createAccountPhotoErasureService(repository: AccountPhotoErasureRepository,
  stores: ReadonlyMap<string, PrivateObjectCleaner>, batchSize = 3) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 3) throw new AccountErasureError("ACCOUNT_ERASURE_PHOTO_BATCH_INVALID");
  const originalStores = new Map(stores);
  async function runBatch(claim: AccountErasureClaim, external: AbortSignal) {
      external.throwIfAborted();
      const signal = AbortSignal.any([external, AbortSignal.timeout(45_000)]);
      const ids=[...originalStores].map(([id,store])=>{if(store.storageIdentity!==id||!/^(oss|s3)-v1:[a-f0-9]{64}$/u.test(id))throw new AccountErasureError("ACCOUNT_ERASURE_PHOTO_STORAGE_UNBOUND");return id;});
      const before = await repository.prepare(claim,ids);
      if (before.complete) return before;
      const objects = await repository.pending(claim, batchSize);
      // Resolve all original bindings before deleting anything in this batch. Never guess from current config.
      const bound = objects.map(object => {
        const storage = originalStores.get(object.storageIdentity);
        if (!storage || storage.storageIdentity !== object.storageIdentity) throw new AccountErasureError("ACCOUNT_ERASURE_PHOTO_STORAGE_UNBOUND");
        return { object, storage };
      });
      const results = await Promise.allSettled(bound.map(async ({ object, storage }) => {
        signal.throwIfAborted();
        const removed = await storage.remove(object.objectKey, signal, object.storageIdentity);
        if (removed.objectKey !== object.objectKey || removed.outcome !== "absence_observed") throw new AccountErasureError("ACCOUNT_ERASURE_PHOTO_DELETE_UNCONFIRMED");
        signal.throwIfAborted();
        await repository.acknowledge(claim, object);
      }));
      // Keep confirmed progress from independent objects, but never finish after any uncertain result.
      if (results.some(result => result.status === "rejected")) throw new AccountErasureError("ACCOUNT_ERASURE_PHOTO_DELETE_UNCONFIRMED");
      signal.throwIfAborted();
      return repository.finish(claim);
  }
  return {
    async runBatch(claim: AccountErasureClaim, signal: AbortSignal) {
      try { return await runBatch(claim, signal); }
      catch (cause) {
        if (cause instanceof AccountErasureError && /^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(cause.code)) throw cause;
        throw new AccountErasureError("ACCOUNT_ERASURE_PHOTO_STEP_UNCONFIRMED");
      }
    },
  };
}
