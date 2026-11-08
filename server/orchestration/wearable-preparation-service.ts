import { createHash } from "node:crypto";
import { captureTryOnMedia, tryOnError, type TryOnMediaReference, type TryOnResolvedSource } from "../context/display-try-on.ts";
import { privateResultId, privateResultKey, type PrivateResultRecord } from "../context/ai-private-result.ts";
import { captureWearableIntent, verifyWearableOverall, wearableSnapshotSha256,
  type WearableIntent, type WearableOverallRecord, type WearableSlot } from "../context/wearable-display.ts";

export type WearableResolvedSource = Omit<TryOnResolvedSource, "slot"> & { readonly slot: WearableSlot };
export interface WearablePreparationSources {
  /** Rechecks the persisted admission and all locked source snapshots. */
  admitted(userId: string, generationId: string): Promise<readonly WearableResolvedSource[]>;
  resolve(userId: string, item: WearableIntent["items"][number]): Promise<WearableResolvedSource>;
  /** Returns only an owned, unexpired private result with its authoritative parent snapshot. */
  overall(userId: string, generationId: string): Promise<{ readonly record: WearableOverallRecord; readonly asset: PrivateResultRecord }>;
}
export interface WearablePreparationMedia {
  model(userId: string, modelId: string, signal?: AbortSignal): Promise<TryOnMediaReference>;
  source(userId: string, item: WearableResolvedSource, signal?: AbortSignal): Promise<TryOnMediaReference>;
  overall(userId: string, asset: PrivateResultRecord, signal?: AbortSignal): Promise<TryOnMediaReference>;
}

/** Creates dispatch bytes only after authenticated admission; this never calls a model. */
export function createWearablePreparationService(sources: WearablePreparationSources, media: WearablePreparationMedia, now = Date.now) {
  return {
    async assertModelAccess(user: string, model: string, signal?: AbortSignal) {
      const userId = privateResultId(user), modelId = privateResultId(model);
      signal?.throwIfAborted();
      captureTryOnMedia(await media.model(userId, modelId, signal), now());
      signal?.throwIfAborted();
    },
    async prepare(user: string, generation: string, input: WearableIntent, signal?: AbortSignal) {
      const userId = privateResultId(user), generationId = privateResultId(generation), intent = captureWearableIntent(input);
      signal?.throwIfAborted();
      const admitted = await sources.admitted(userId, generationId);
      const assertAdmitted = (values: readonly WearableResolvedSource[]) => {
        if (values.length !== intent.items.length || values.some((item, index) => {
          const expected = intent.items[index]!;
          return item.source !== expected.source || item.id !== expected.id || item.slot !== expected.slot
            || item.snapshotJson !== admitted[index]?.snapshotJson;
        })) throw tryOnError("AI_WEARABLE_ADMISSION_REQUIRED", 409);
      };
      assertAdmitted(admitted);
      const person = captureTryOnMedia(await media.model(userId, intent.modelId, signal), now());
      const refs: Array<{ item_id: string; slot: WearableSlot; image: { url: string; mime_type: string; content_sha256: string };
        design_brief?: Readonly<Record<string, unknown>> }> = [];
      const snapshots: Array<{ source: WearableIntent["items"][number]["source"]; id: string; slot: WearableSlot;
        productKey: string; contentSha256: string; snapshotSha256: string }> = [];
      const expiries = [Date.parse(person.expiresAt)];
      for (const item of admitted) {
        signal?.throwIfAborted();
        const image = captureTryOnMedia(await media.source(userId, item, signal), now());
        if (item.asset.kind === "private_result" && (image.sha256 !== item.asset.record.sha256
          || image.contentType !== item.asset.record.contentType)) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
        if ((await sources.resolve(userId, { source: item.source, id: item.id, slot: item.slot })).snapshotJson !== item.snapshotJson)
          throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
        refs.push({ item_id: item.garmentKey, slot: item.slot,
          image: { url: image.url, mime_type: image.contentType, content_sha256: image.sha256 },
          ...(item.designBrief ? { design_brief: item.designBrief } : {}) });
        snapshots.push({ source: item.source, id: item.id, slot: item.slot, productKey: item.garmentKey,
          contentSha256: image.sha256, snapshotSha256: createHash("sha256").update(item.snapshotJson).digest("hex") });
        expiries.push(Date.parse(image.expiresAt));
      }
      const snapshot = wearableSnapshotSha256(intent, person.sha256, snapshots);
      let overallAnchor: { url: string; mime_type: string; content_sha256: string } | undefined;
      if (intent.overallGenerationId !== null) {
        const parent = await sources.overall(userId, intent.overallGenerationId);
        verifyWearableOverall(intent, userId, parent.record, snapshot);
        if (parent.asset.userId !== userId || parent.asset.generationId !== intent.overallGenerationId
          || parent.asset.sha256 !== parent.record.resultSha256 || privateResultKey(parent.asset) !== parent.asset.objectKey
          || Date.parse(parent.asset.expiresAt) <= now()) throw tryOnError("AI_WEARABLE_ANCHOR_CHANGED", 409);
        const image = captureTryOnMedia(await media.overall(userId, parent.asset, signal), now());
        if (image.sha256 !== parent.asset.sha256 || image.contentType !== parent.asset.contentType)
          throw tryOnError("AI_WEARABLE_ANCHOR_CHANGED", 409);
        overallAnchor = { url: image.url, mime_type: image.contentType, content_sha256: image.sha256 };
        expiries.push(Date.parse(image.expiresAt), Date.parse(parent.asset.expiresAt));
        if (JSON.stringify(await sources.overall(userId, intent.overallGenerationId)) !== JSON.stringify(parent))
          throw tryOnError("AI_WEARABLE_ANCHOR_CHANGED", 409);
      }
      assertAdmitted(await sources.admitted(userId, generationId));
      const currentPerson = captureTryOnMedia(await media.model(userId, intent.modelId, signal), now());
      if (currentPerson.sha256 !== person.sha256 || currentPerson.contentType !== person.contentType)
        throw tryOnError("AI_TRY_ON_MODEL_CHANGED", 409);
      signal?.throwIfAborted();
      const expiresAt = new Date(Math.min(...expiries)).toISOString();
      if (Date.parse(expiresAt) <= now()) throw tryOnError("AI_TRY_ON_MEDIA_UNAVAILABLE", 404);
      return Object.freeze({ sourceSnapshotSha256: snapshot, designReferenceExpiresAt: expiresAt,
        body: JSON.stringify({ user_id: userId, project_id: intent.projectId,
          wearable: { contract_version: "wearable_display_v1",
            person: { url: person.url, mime_type: person.contentType, content_sha256: person.sha256 },
            items: refs, view: intent.view, scene: intent.scene, ...(overallAnchor ? { overall_anchor: overallAnchor } : {}) } }) });
    },
  };
}
