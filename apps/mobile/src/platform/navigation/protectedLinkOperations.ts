import type * as Storage from "../auth/protectedLinkContinuationStore.ts";

type StorageApi = Pick<typeof Storage, "readProtectedLinkContinuation" | "storeProtectedLinkContinuation" | "consumeProtectedLinkContinuation" | "clearProtectedLinkContinuation">;

/** One queue survives account subtree replacement; native storage writes cannot be cancelled. */
export function createProtectedLinkOperations(storage: StorageApi) {
  let tail: Promise<unknown> = Promise.resolve();
  let revision = 0;
  // Until the initial read finishes, secure storage may contain an earlier continuation.
  let mayHaveContinuation = true;
  // A failed native deletion must not make the cancelled intent eligible again on remount.
  let canAdoptStoredContinuation = true;
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation);
    // Errors remain visible to the caller without poisoning subsequent operations.
    tail = result.then(() => undefined, () => undefined);
    return result;
  }
  return {
    revision: () => revision,
    read: () => {
      const expectedRevision = revision;
      return enqueue(async (): Promise<Storage.StoredProtectedLinkReadResult> => {
        if (revision !== expectedRevision) return { status: "none" };
        if (!canAdoptStoredContinuation) {
          if (mayHaveContinuation) await storage.clearProtectedLinkContinuation();
          if (revision === expectedRevision) mayHaveContinuation = false;
          return { status: "none" };
        }
        const result = await storage.readProtectedLinkContinuation();
        if (revision === expectedRevision) mayHaveContinuation = result.status === "ready";
        return result;
      });
    },
    store: (...args: Parameters<StorageApi["storeProtectedLinkContinuation"]>) => {
      const expectedRevision = ++revision;
      mayHaveContinuation = true;
      canAdoptStoredContinuation = false;
      return enqueue(async () => {
        await storage.storeProtectedLinkContinuation(...args);
        if (revision === expectedRevision) canAdoptStoredContinuation = true;
      });
    },
    consume: (active: () => boolean, ...args: Parameters<StorageApi["consumeProtectedLinkContinuation"]>) => {
      const expectedRevision = revision;
      return enqueue(async (): Promise<Storage.StoredProtectedLinkConsumeResult> => {
        if (!active() || revision !== expectedRevision || !canAdoptStoredContinuation) return { status: "stale" };
        const result = await storage.consumeProtectedLinkContinuation(...args);
        if (revision === expectedRevision && result.status !== "stale") mayHaveContinuation = false;
        return result;
      });
    },
    clear: () => {
      const expectedRevision = ++revision;
      const shouldClearStorage = mayHaveContinuation;
      canAdoptStoredContinuation = false;
      return enqueue(async () => {
        if (shouldClearStorage) await storage.clearProtectedLinkContinuation();
        if (revision === expectedRevision) mayHaveContinuation = false;
      });
    },
  };
}
