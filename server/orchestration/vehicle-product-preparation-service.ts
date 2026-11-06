import { privateResultId } from "../context/ai-private-result.ts";
import { captureTryOnMedia, tryOnError, type TryOnMediaReference } from "../context/display-try-on.ts";
import { captureVehicleProductIntent, type VehicleProductIntent, type VehicleDisplaySource } from "../context/vehicle-product-display.ts";
import type { createDisplayVehicleReferenceService } from "./display-vehicle-reference-service.ts";

export interface VehicleProductPreparationSources {
  /** The immutable snapshot bound to this user's admitted task. */
  admitted(userId: string, generationId: string): Promise<VehicleDisplaySource>;
  resolve(userId: string, item: VehicleProductIntent["item"]): Promise<VehicleDisplaySource>;
}
export interface VehicleProductPreparationMedia {
  /** Must materialize only server-authorized bytes and issue a bounded private grant. */
  source(userId: string, item: VehicleDisplaySource, signal?: AbortSignal): Promise<TryOnMediaReference>;
}

/** No provider call: bind an already admitted source and vehicle to dispatch bytes. */
export function createVehicleProductPreparationService(sources: VehicleProductPreparationSources,
  media: VehicleProductPreparationMedia, vehicles: Pick<ReturnType<typeof createDisplayVehicleReferenceService>, "prepare" | "assertCurrent">,
  now = Date.now) {
  return {
    async assertVehicleAccess(user: string, selection: VehicleProductIntent["vehicle"], signal?: AbortSignal) {
      await vehicles.assertCurrent(privateResultId(user), selection, signal);
    },
    async prepare(user: string, generation: string, raw: VehicleProductIntent, signal?: AbortSignal) {
      const userId = privateResultId(user), generationId = privateResultId(generation), intent = captureVehicleProductIntent(raw);
      signal?.throwIfAborted();
      const admitted = await sources.admitted(userId, generationId);
      if (admitted.source !== intent.item.source || admitted.id !== intent.item.id) throw tryOnError("AI_VEHICLE_ADMISSION_REQUIRED", 409);
      privateResultId(admitted.productKey);
      const current = await sources.resolve(userId, intent.item);
      if (current.snapshotJson !== admitted.snapshotJson || current.productKey !== admitted.productKey)
        throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
      const image = captureTryOnMedia(await media.source(userId, admitted, signal), now());
      if (admitted.asset.kind === "private_result" && (image.sha256 !== admitted.asset.record.sha256
        || image.contentType !== admitted.asset.record.contentType)) throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
      const vehicle = await vehicles.prepare(userId, intent.vehicle.id, signal);
      if (vehicle.reference.sha256 !== intent.vehicle.sha256 || vehicle.reference.revision !== intent.vehicle.revision)
        throw tryOnError("AI_DISPLAY_VEHICLE_UNAVAILABLE", 409);
      if ((await sources.resolve(userId, intent.item)).snapshotJson !== admitted.snapshotJson
        || (await sources.admitted(userId, generationId)).snapshotJson !== admitted.snapshotJson)
        throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
      await vehicles.assertCurrent(userId, intent.vehicle, signal);
      signal?.throwIfAborted();
      const expiry = Math.min(Date.parse(image.expiresAt), Date.parse(vehicle.expiresAt));
      if (!Number.isFinite(expiry) || expiry <= now()) throw tryOnError("AI_TRY_ON_MEDIA_UNAVAILABLE", 404);
      return Object.freeze({ designReferenceExpiresAt: new Date(expiry).toISOString(), body: JSON.stringify({
        user_id: userId, project_id: intent.projectId,
        vehicle_catalog_film: { contract_version: "vehicle_catalog_film_v1", item_id: admitted.productKey,
          image: { url: image.url, mime_type: image.contentType }, content_sha256: image.sha256 },
        vehicle_transfer: { contract_version: "vehicle_transfer_v1", asset: { url: vehicle.url, mime_type: vehicle.reference.mimeType },
          content_sha256: vehicle.reference.sha256 },
        options: { auto_select_outputs: false, generate_model_display: false, generate_scene: true, generate_poster: false,
          scene_description: intent.scene },
      }) });
    },
  };
}
