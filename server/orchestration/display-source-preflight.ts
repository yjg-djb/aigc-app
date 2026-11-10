import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { AI_PRIVATE_RESULT_MAX_BYTES } from "../context/ai-private-result.ts";
import { tryOnError, type DisplaySourceProof, type TryOnSource } from "../context/display-try-on.ts";

type Item = { readonly source: TryOnSource; readonly id: string; readonly slot: string };
type Source = Item & { readonly snapshotJson: string };
/** Read each selected image once, without issuing media grants or reserving credits.
 * The admission transaction compares these snapshots with its freshly locked sources. */
export function createDisplaySourcePreflight<T extends Source>(ports: {
  resolve(user: string, item: Item): Promise<T>;
  readSource(user: string, source: TryOnSource, id: string, signal: AbortSignal): Promise<{
    readonly bytes: Uint8Array; readonly sha256: string; readonly expiresAt: string; readonly source: T;
  }>;
}) {
  return async (user: string, items: readonly Item[]): Promise<readonly DisplaySourceProof[]> => {
    const controller = new AbortController();
    const timeout = tryOnError("AI_TRY_ON_SOURCE_CHECK_TIMEOUT", 503);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { controller.abort(timeout); reject(timeout); }, 5000);
    });
    const check = async () => {
      const proofs: DisplaySourceProof[] = [];
      // At most two bounded (8 MiB) image reads at a time; do not download duplicates.
      if (new Set(items.map(item => `${item.source}:${item.id}`)).size !== items.length)
        throw tryOnError("AI_TRY_ON_DUPLICATE_GARMENT", 409);
      for (let index = 0; index < items.length; index += 2) {
        controller.signal.throwIfAborted();
        proofs.push(...await Promise.all(items.slice(index, index + 2).map(async item => {
          const before = await ports.resolve(user, item); controller.signal.throwIfAborted();
          if (before.source !== item.source || before.id !== item.id || before.slot !== item.slot)
            throw tryOnError("AI_TRY_ON_SLOT_CHANGED", 409);
          const read = await ports.readSource(user, item.source, item.id, controller.signal);
          controller.signal.throwIfAborted();
          if (!isUint8Array(read.bytes) || read.bytes.byteLength < 16 || read.bytes.byteLength > AI_PRIVATE_RESULT_MAX_BYTES
            || createHash("sha256").update(read.bytes).digest("hex") !== read.sha256)
            throw tryOnError("AI_TRY_ON_IMAGE_UNAVAILABLE", 409);
          if (read.source.source !== item.source || read.source.id !== item.id || read.source.snapshotJson !== before.snapshotJson
            || !Number.isFinite(Date.parse(read.expiresAt)) || Date.parse(read.expiresAt) <= Date.now())
            throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
          return Object.freeze({ source: item.source, id: item.id, snapshotJson: before.snapshotJson });
        })));
      }
      return Object.freeze(proofs);
    };
    try { return await Promise.race([check(), deadline]); }
    catch (cause) {
      controller.abort(cause);
      if (cause && typeof cause === "object" && "code" in cause && typeof cause.code === "string"
        && cause.code.startsWith("AI_TRY_ON_")) throw cause;
      throw Object.assign(tryOnError("AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE", 503), { cause });
    } finally { clearTimeout(timer); }
  };
}

/** The confirmed-work scene/poster path uses the same bounded private-image reader.
 * Immutable confirmation identity is checked here and again in the admission transaction. */
export function createConfirmedDisplaySourcePreflight(ports: {
  find(user: string, confirmation: string): Promise<{ readonly user_id: string; readonly project_id: string;
    readonly generation_id: string; readonly task_id: string; readonly task_version: number;
    readonly identity_sha256: string; readonly asset_sha256: string } | null>;
  read(user: string, generation: string): Promise<{ readonly bytes: Uint8Array }>;
}) {
  return async (user: string, intent: import("../context/display-agent-submission.ts").ConfirmedDisplayAgentIntent) => {
    const choice = intent.selection, row = await ports.find(user, choice.confirmationId);
    if (!row || row.user_id !== user || row.project_id !== intent.projectId || row.task_id !== choice.sourceTaskId
      || row.task_version !== choice.sourceTaskVersion || row.identity_sha256 !== choice.identityFingerprintSha256)
      throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404);
    try {
      const read = await ports.read(user, row.generation_id);
      if (createHash("sha256").update(read.bytes).digest("hex") !== row.asset_sha256)
        throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
    } catch (cause) {
      if (cause && typeof cause === "object" && "code" in cause) {
        if (typeof cause.code === "string" && cause.code.startsWith("AI_TRY_ON_")) throw cause;
        if (cause.code === "AI_PRIVATE_RESULT_TIMEOUT") throw Object.assign(tryOnError("AI_TRY_ON_SOURCE_CHECK_TIMEOUT", 503), { cause });
        if ("statusCode" in cause && (cause.statusCode === 403 || cause.statusCode === 404 || cause.statusCode === 410))
          throw Object.assign(tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404), { cause });
      }
      throw Object.assign(tryOnError("AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE", 503), { cause });
    }
  };
}
