import { displayResultError } from "../context/display-agent-result.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { captureVehicleProductIntent, type VehicleProductIntent } from "../context/vehicle-product-display.ts";

const obj = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw displayResultError();
  return value as Record<string, unknown>;
};
function sameImage(expected: unknown, actual: unknown): void {
  const a = obj(expected), b = obj(actual);
  if (typeof a.url !== "string" || a.url !== b.url || a.mime_type !== b.mime_type
    || !["image/png", "image/jpeg", "image/webp"].includes(String(a.mime_type))) throw displayResultError();
}
/** Publication compares the returned original references and the independent visual evidence. */
export function verifyVehicleProductArtifact(intentValue: VehicleProductIntent, submissionBody: string, resultValue: unknown, reviewValue: unknown): void {
  const intent = captureVehicleProductIntent(intentValue), body = obj(JSON.parse(submissionBody)), result = obj(resultValue);
  const expectedFilm = obj(body.vehicle_catalog_film), film = obj(result.vehicle_catalog_film);
  const expectedVehicle = obj(body.vehicle_transfer), vehicle = obj(result.vehicle_transfer), plan = obj(result.plan);
  if (body.project_id !== intent.projectId || expectedFilm.contract_version !== "vehicle_catalog_film_v1"
    || film.contract_version !== expectedFilm.contract_version || privateResultId(film.item_id) !== privateResultId(expectedFilm.item_id)
    || film.content_sha256 !== expectedFilm.content_sha256 || expectedVehicle.contract_version !== "vehicle_transfer_v1"
    || vehicle.contract_version !== expectedVehicle.contract_version || vehicle.content_sha256 !== intent.vehicle.sha256
    || vehicle.content_sha256 !== expectedVehicle.content_sha256 || plan.product_family !== "vehicle_wrap" || plan.subcategory !== "body_wrap")
    throw displayResultError();
  sameImage(expectedFilm.image, film.image); sameImage(expectedFilm.image, result.source);
  sameImage(expectedVehicle.asset, vehicle.asset);
  const proof = obj(obj(reviewValue).vehicle_transfer);
  if (Object.keys(proof).sort().join(",") !== "film_design_preserved,film_placement_valid,same_vehicle,vehicle_reference_sufficient"
    || Object.values(proof).some(value => value !== true)) throw displayResultError();
}
