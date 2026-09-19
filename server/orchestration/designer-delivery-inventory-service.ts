import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import type { PrivateResultReader } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import type { DesignerDeliveryInventory } from "../context/designer-delivery-inventory.ts";

type Observation = "skipped_active" | "present_verified" | "storage_mismatch" | "content_mismatch" | "read_unverified" | "task_changed";
const safeCodes = new Set(["AI_PRIVATE_RESULT_CONTENT_INVALID", "AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID", "AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE",
  "AI_PRIVATE_RESULT_TIMEOUT", "AI_PRIVATE_RESULT_STOPPED", "AI_OSS_CONFIGURATION_INVALID", "AI_OSS_RESPONSE_INVALID", "AI_OSS_REQUEST_STOPPED"]);
function failureCode(cause: unknown): string {
  return cause && typeof cause === "object" && "code" in cause && typeof cause.code === "string" && safeCodes.has(cause.code) ? cause.code : "UNCLASSIFIED_READ_FAILURE";
}
/** No deletion, state mutation, absence claim or access grant. Even a verified
 * observation can become stale immediately (including an expired writer's IO).
 * Reader must be the private, bounded, privacy-checking storage adapter.
 */
export function createDesignerDeliveryInventoryService(inventory: DesignerDeliveryInventory, reader: PrivateResultReader) {
  return {
    async inspect(after: string | undefined, limit: number, external: AbortSignal) {
      const signal = AbortSignal.any([external, AbortSignal.timeout(15000)]);
      signal.throwIfAborted();
      const page = await inventory.page(after, limit);
      const items: { designVersionId: string; attempt: number; state: string; observation: Observation; failureCode?: string }[] = [];
      for (const entry of page.items) {
        signal.throwIfAborted();
        let observation: Observation = "skipped_active";
        let code: string | undefined;
        if (!entry.activeLease) {
          const before = await inventory.current(entry.copy.designVersionId);
          signal.throwIfAborted();
          if (!before || before.revision !== entry.revision || before.activeLease) {
            items.push(Object.freeze({ designVersionId: entry.copy.designVersionId, attempt: entry.attempt, state: entry.state, observation: "task_changed" }));
            continue;
          }
          try { assertPrivateStorageIdentity(entry.copy.storageIdentity, reader.storageIdentity); }
          catch { observation = "storage_mismatch"; }
          if (observation !== "storage_mismatch") {
            try {
              const bytes = await reader.read(entry.copy.objectKey, { signal, maxBytes: entry.copy.byteLength, storageIdentity: entry.copy.storageIdentity });
              signal.throwIfAborted();
              observation = isUint8Array(bytes) && bytes.byteLength === entry.copy.byteLength && createHash("sha256").update(bytes).digest("hex") === entry.copy.sha256
                ? "present_verified" : "content_mismatch";
            } catch (cause) {
              signal.throwIfAborted(); code = failureCode(cause);
              observation = code === "AI_PRIVATE_RESULT_CONTENT_INVALID" ? "content_mismatch" : "read_unverified";
            }
          }
          // A changed task invalidates observations, including failed reads. Never
          // turn a read error or an expired lease into an absence/delete decision.
          const current = await inventory.current(entry.copy.designVersionId);
          if (!current || current.revision !== entry.revision || current.activeLease) { observation = "task_changed"; code = undefined; }
        }
        signal.throwIfAborted();
        items.push(Object.freeze({ designVersionId: entry.copy.designVersionId, attempt: entry.attempt, state: entry.state, observation, ...(code ? { failureCode: code } : {}) }));
      }
      signal.throwIfAborted();
      return Object.freeze({ items: Object.freeze(items), nextCursor: page.nextCursor });
    },
  };
}
