import { createHash } from "node:crypto";
import { privateResultId } from "./ai-private-result.ts";
import { requireAgentScope } from "./creative-agent-submission.ts";
import { displaySubmissionError, type DisplaySubmissionCommand } from "./display-agent-submission.ts";
import { captureVehicleProductIntent, type VehicleProductIntent } from "./vehicle-product-display.ts";

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("INVALID_RECORD");
  return value as Record<string, unknown>;
};
function image(value: unknown): void {
  const ref = record(value);
  if (Object.keys(ref).sort().join(",") !== "mime_type,url" || typeof ref.url !== "string" || ref.url.length > 8192
    || !["image/jpeg", "image/png", "image/webp"].includes(String(ref.mime_type))) throw Error("INVALID_IMAGE");
  const url = new URL(ref.url); if (url.protocol !== "https:" || url.username || url.password || url.hash) throw Error("INVALID_IMAGE");
}
/** Validate persisted bytes. Server authority independently checks both referenced assets. */
export function validateVehicleProductSubmission(command: DisplaySubmissionCommand, userId: string): VehicleProductIntent {
  try {
    requireAgentScope(command.scopeHash); privateResultId(command.idempotencyKey); privateResultId(userId);
    if (typeof command.intentJson !== "string" || Buffer.byteLength(command.intentJson) > 16384
      || typeof command.requestBody !== "string" || Buffer.byteLength(command.requestBody) > 512 * 1024
      || !Number.isFinite(Date.parse(command.designReferenceExpiresAt))) throw Error("INVALID_COMMAND");
    const intent = captureVehicleProductIntent(JSON.parse(command.intentJson));
    if (JSON.stringify(intent) !== command.intentJson || createHash("sha256").update(command.requestBody).digest("hex") !== command.requestFingerprint)
      throw Error("COMMAND_CHANGED");
    const body = record(JSON.parse(command.requestBody));
    if (Object.keys(body).sort().join(",") !== "options,project_id,user_id,vehicle_catalog_film,vehicle_transfer"
      || body.user_id !== userId || body.project_id !== intent.projectId) throw Error("INVALID_OWNER");
    const film = record(body.vehicle_catalog_film), vehicle = record(body.vehicle_transfer), options = record(body.options);
    if (Object.keys(film).sort().join(",") !== "content_sha256,contract_version,image,item_id"
      || film.contract_version !== "vehicle_catalog_film_v1" || !/^[a-f0-9]{64}$/u.test(String(film.content_sha256))) throw Error("INVALID_FILM");
    privateResultId(film.item_id); image(film.image);
    if (Object.keys(vehicle).sort().join(",") !== "asset,content_sha256,contract_version"
      || vehicle.contract_version !== "vehicle_transfer_v1" || vehicle.content_sha256 !== intent.vehicle.sha256) throw Error("INVALID_VEHICLE");
    image(vehicle.asset);
    if (Object.keys(options).sort().join(",") !== "auto_select_outputs,generate_model_display,generate_poster,generate_scene,scene_description"
      || options.auto_select_outputs !== false || options.generate_model_display !== false || options.generate_poster !== false
      || options.generate_scene !== true || options.scene_description !== intent.scene) throw Error("INVALID_OPTIONS");
    return intent;
  } catch { throw displaySubmissionError("AI_VEHICLE_STORED_COMMAND_INVALID"); }
}
