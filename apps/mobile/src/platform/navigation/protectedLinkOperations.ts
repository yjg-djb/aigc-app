import type * as Storage from "../auth/protectedLinkContinuationStore.ts";

type StorageApi = Pick<typeof Storage, "readProtectedLinkContinuation" | "storeProtectedLinkContinuation" | "consumeProtectedLinkContinuation" | "clearProtectedLinkContinuation">;

/** One queue survives account subtree replacement; native storage writes cannot be cancelled. */
export function createProtectedLinkOperations(storage: StorageApi) {
  let tail: Promise<unknown> = Promise.resolve();
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation);
    // Errors remain visible to the caller without poisoning subsequent operations.
    tail = result.then(() => undefined, () => undefined);
    return result;
  }
  return {
    read: () => enqueue(() => storage.readProtectedLinkContinuation()),
    store: (...args: Parameters<StorageApi["storeProtectedLinkContinuation"]>) => enqueue(() => storage.storeProtectedLinkContinuation(...args)),
    consume: (active: () => boolean, ...args: Parameters<StorageApi["consumeProtectedLinkContinuation"]>) => enqueue(() => active()
      ? storage.consumeProtectedLinkContinuation(...args)
      : Promise.resolve<Storage.StoredProtectedLinkConsumeResult>({ status: "stale" })),
    clear: () => enqueue(() => storage.clearProtectedLinkContinuation()),
  };
}
