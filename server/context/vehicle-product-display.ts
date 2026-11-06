import { privateResultId, type PrivateResultRecord } from "./ai-private-result.ts";
import { tryOnError, tryOnSource, type TryOnSource } from "./display-try-on.ts";

/** A selected vehicle is explicit; an original work's car continues to use the work flow. */
export interface VehicleProductIntent {
  readonly mode: "vehicle_product_v1";
  readonly projectId: string;
  readonly item: Readonly<{ source: TryOnSource; id: string }>;
  readonly vehicle: Readonly<{ id: string; sha256: string; revision: string }>;
  readonly scene: string;
}

export interface VehicleDisplaySource {
  readonly source: TryOnSource;
  readonly id: string;
  readonly productKey: string;
  readonly productId: string | null;
  readonly variantId: string | null;
  readonly title: string;
  readonly asset: { readonly kind: "private_result"; readonly record: PrivateResultRecord } | { readonly kind: "catalog"; readonly url: string };
  readonly snapshotJson: string;
}

const invalid = () => tryOnError("AI_VEHICLE_INPUT_INVALID", 400);
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).length !== keys.length || Object.keys(value).some(key => !keys.includes(key))) throw invalid();
  return value as Record<string, unknown>;
}

/** Parsing never proves product rights, ownership, or vehicle access. */
export function captureVehicleProductIntent(value: unknown): VehicleProductIntent {
  const raw = record(value, ["mode", "projectId", "item", "vehicle", "scene"]);
  const item = record(raw.item, ["source", "id"]), vehicle = record(raw.vehicle, ["id", "sha256", "revision"]);
  if (raw.mode !== "vehicle_product_v1" || typeof raw.scene !== "string" || !raw.scene.trim()
    || Array.from(raw.scene).length > 1000 || typeof vehicle.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(vehicle.sha256)
    || typeof vehicle.revision !== "string" || !/^[A-Za-z0-9._:-]{1,120}$/u.test(vehicle.revision)) throw invalid();
  return Object.freeze({ mode: "vehicle_product_v1", projectId: privateResultId(raw.projectId),
    item: Object.freeze({ source: tryOnSource(item.source), id: privateResultId(item.id) }),
    vehicle: Object.freeze({ id: privateResultId(vehicle.id), sha256: vehicle.sha256, revision: vehicle.revision }), scene: raw.scene });
}
