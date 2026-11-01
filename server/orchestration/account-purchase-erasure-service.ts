import { AccountErasureError, type AccountErasureClaim } from "../context/account-erasure.ts";
import type { AccountPurchaseErasureRepository, UnusedDesignerCopyCleaner } from "../context/account-purchase-erasure.ts";
import { captureDesignerDeliveryCopy } from "../context/designer-delivery-copy.ts";

export function createAccountPurchaseErasureService(repository: AccountPurchaseErasureRepository,
  stores: ReadonlyMap<string, UnusedDesignerCopyCleaner>) {
  const fail = (code: string) => new AccountErasureError("ACCOUNT_ERASURE_PURCHASE_" + code);
  return {
    async runBatch(claim: AccountErasureClaim, external: AbortSignal) {
      const signal = AbortSignal.any([external, AbortSignal.timeout(45_000)]);
      signal.throwIfAborted();
      const identities = [...stores].map(([id, store]) => {
        if (store.storageIdentity !== id || !/^(oss|s3)-v1:[a-f0-9]{64}$/u.test(id)) throw fail("ORIGINAL_STORE_REQUIRED"); return id;
      });
      const before = await repository.prepare(claim, identities);
      if (before.complete) return before;
      const objects = await repository.pending(claim);
      if (objects.length > 3) throw fail("BATCH_INVALID");
      // Validate the whole I/O batch before deleting even its first object.
      const work = objects.map(object => {
        const copy = captureDesignerDeliveryCopy(object.copy), store = stores.get(copy.storageIdentity);
        if (copy.objectKey !== object.copy.objectKey || copy.userId !== claim.userId
          || object.sourceSha256 !== copy.sourceSha256) throw fail("BINDING_INVALID");
        if (!store || store.storageIdentity !== copy.storageIdentity) throw fail("ORIGINAL_STORE_REQUIRED");
        return { object, copy, store };
      });
      for (const { object, copy, store } of work) {
        signal.throwIfAborted();
        const receipt = await store.removeUnusedDesignerCopy(copy, signal);
        if (receipt.outcome !== "absence_observed" || receipt.objectKey !== copy.objectKey) throw fail("DELETE_UNCONFIRMED");
        await repository.acknowledge(claim, object);
      }
      signal.throwIfAborted();
      return repository.finish(claim);
    },
  };
}
