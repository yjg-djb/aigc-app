import { privateResultId, privateResultKey } from "../context/ai-private-result.ts";
import { tryOnError } from "../context/display-try-on.ts";
import type { WearablePreparationMedia } from "./wearable-preparation-service.ts";
import type { createAgentMediaService } from "./agent-app-media-service.ts";
import type { createWearableMediaService } from "./try-on-media-service.ts";

/** Reuse the existing ownership-checked private-result grant for the accepted overall image. */
export function createWearablePreparationMedia(
  sourceMedia: ReturnType<typeof createWearableMediaService>,
  agentMedia: ReturnType<typeof createAgentMediaService>,
): WearablePreparationMedia {
  return {
    model: (user, id, signal) => sourceMedia.resolveModel(user, id, signal),
    source: (user, item, signal) => sourceMedia.materialize(user, item, signal),
    async overall(user, asset, signal) {
      signal?.throwIfAborted();
      if (privateResultId(user) !== asset.userId || privateResultKey(asset) !== asset.objectKey)
        throw tryOnError("AI_WEARABLE_ANCHOR_CHANGED", 409);
      const grant = await agentMedia.issuer.issue(asset);
      signal?.throwIfAborted();
      return { ...grant, sha256: asset.sha256, contentType: asset.contentType };
    },
  };
}
