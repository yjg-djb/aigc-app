import type { Database } from "../core/database.ts";
import type { DesignerDeliveryCopyStore } from "../context/designer-delivery-copy.ts";
import { createDesignerPurchaseVersionRepository } from "../storage/postgres/designer-purchase-version-repository.ts";
import { createDesignerDeliveryJobsRepository } from "../storage/postgres/designer-delivery-jobs-repository.ts";
import { createDesignerDeliveryCopyService } from "../orchestration/designer-delivery-copy-service.ts";

/** Explicit test candidate. No runtime registration or purchase/read authority. */
export function createDesignerDeliveryJobsService(database: Database, storage: DesignerDeliveryCopyStore) {
  const jobs = createDesignerDeliveryJobsRepository(database), versions = createDesignerPurchaseVersionRepository(database);
  return {
    async stage(userId: string, designVersionId: string, signal: AbortSignal) {
      signal.throwIfAborted();
      const attempt = await jobs.begin(userId, designVersionId);
      let writeStarted = false;
      const copier = createDesignerDeliveryCopyService(versions, {
        storageIdentity: storage.storageIdentity, read: (key, options) => storage.read(key, options),
        writeDesignerDeliveryCopy(copy, bytes, options) { writeStarted = true; return storage.writeDesignerDeliveryCopy(copy, bytes, options); },
      });
      try {
        const copy = await copier.stage(userId, designVersionId, signal);
        signal.throwIfAborted();
        return await jobs.complete(attempt, copy);
      } catch (cause) {
        try { await jobs.fail(attempt, writeStarted ? "uncertain" : "failed"); }
        catch (bookkeeping) { throw new AggregateError([cause, bookkeeping], "DESIGNER_DELIVERY_ATTEMPT_RECORDING_FAILED", { cause: bookkeeping }); }
        throw cause;
      }
    },
  };
}
