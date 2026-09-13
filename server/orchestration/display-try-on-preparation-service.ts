import { captureTryOnIntent, captureTryOnMedia, tryOnError, type TryOnIntent, type TryOnMediaPorts, type TryOnSourceRepository } from "../context/display-try-on.ts";
import { privateResultId } from "../context/ai-private-result.ts";

export function createTryOnPreparationService(sources: TryOnSourceRepository, media: TryOnMediaPorts, v2 = false) {
  return {
    async assertModelAccess(userId: string, modelId: string) { captureTryOnMedia(await media.resolveModel(privateResultId(userId), privateResultId(modelId))); },
    async prepare(user: string, generation: string, input: TryOnIntent, signal?: AbortSignal) {
      const userId = privateResultId(user), generationId = privateResultId(generation), intent = captureTryOnIntent(input);
      if (!v2 && intent.items.some(item => item.slot === "outerwear_bottom")) throw tryOnError("AI_TRY_ON_VERSION_REQUIRED", 409);
      signal?.throwIfAborted();
      const admitted = await sources.admitted(userId, generationId);
      if (admitted.length !== intent.items.length || admitted.some((value, index) => value.source !== intent.items[index]!.source || value.id !== intent.items[index]!.id || value.slot !== intent.items[index]!.slot)) throw tryOnError("AI_TRY_ON_ADMISSION_REQUIRED", 409);
      const model = captureTryOnMedia(await media.resolveModel(userId, intent.modelId, signal));
      const garments = [], expiries = [Date.parse(model.expiresAt)];
      for (const source of admitted) {
        signal?.throwIfAborted();
        const reference = captureTryOnMedia(await media.materialize(userId, source, signal));
        if (source.asset.kind === "private_result" && (reference.sha256 !== source.asset.record.sha256 || reference.contentType !== source.asset.record.contentType)) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
        const current = await sources.resolve(userId, { source: source.source, id: source.id, slot: source.slot });
        if (current.snapshotJson !== source.snapshotJson) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
        expiries.push(Date.parse(reference.expiresAt));
        garments.push({ item_id: source.garmentKey, slot: source.slot, asset: { url: reference.url, mime_type: reference.contentType }, content_sha256: reference.sha256,
          ...(source.designBrief ? { design_brief: source.designBrief } : {}) });
      }
      // Re-authorize all sources and the person after the last image read, before committing dispatch bytes.
      await sources.admitted(userId, generationId); signal?.throwIfAborted();
      const currentModel = captureTryOnMedia(await media.resolveModel(userId, intent.modelId, signal));
      if (currentModel.sha256 !== model.sha256 || currentModel.contentType !== model.contentType) throw tryOnError("AI_TRY_ON_MODEL_CHANGED", 409);
      const expiresAt = new Date(Math.min(...expiries)).toISOString();
      if (Date.parse(expiresAt) <= Date.now()) throw tryOnError("AI_TRY_ON_MEDIA_UNAVAILABLE", 404);
      return { body: JSON.stringify({ user_id: userId, project_id: intent.projectId, try_on: { ...(v2 ? { contract_version: "try_on_v2" } : {}), person: { asset: { url: model.url, mime_type: model.contentType }, content_sha256: model.sha256 }, garments },
        options: { auto_select_outputs: false, generate_model_display: true, generate_scene: false, generate_poster: false, max_auto_refine: 1, scene_description: intent.scene } }), designReferenceExpiresAt: expiresAt };
    },
  };
}
