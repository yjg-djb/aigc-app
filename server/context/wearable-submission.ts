import { createHash } from "node:crypto";
import { privateResultId } from "./ai-private-result.ts";
import { displaySubmissionError, type DisplaySubmissionCommand } from "./display-agent-submission.ts";
import { displayIdentityDigest } from "./display-agent-command.ts";
import { requireAgentScope } from "./creative-agent-submission.ts";
import { captureWearableIntent, type WearableIntent } from "./wearable-display.ts";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("INVALID_RECORD");
  return value as Record<string, unknown>;
}
function image(value: unknown): void {
  const ref = record(value);
  if (Object.keys(ref).sort().join(",") !== "content_sha256,mime_type,url" || typeof ref.url !== "string" || ref.url.length > 8192
    || typeof ref.content_sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(ref.content_sha256)
    || !["image/jpeg", "image/png", "image/webp"].includes(String(ref.mime_type))) throw Error("INVALID_IMAGE");
  const url = new URL(ref.url); if (url.protocol !== "https:" || url.username || url.password || url.hash) throw Error("INVALID_IMAGE");
}
/** Validate immutable dispatch bytes; ownership and actual source bytes are rechecked separately. */
export function validateWearableSubmission(command: DisplaySubmissionCommand, userId: string): WearableIntent {
  try {
    requireAgentScope(command.scopeHash); privateResultId(command.idempotencyKey); privateResultId(userId);
    if (typeof command.intentJson !== "string" || Buffer.byteLength(command.intentJson) > 16384
      || typeof command.requestBody !== "string" || Buffer.byteLength(command.requestBody) > 512 * 1024
      || !Number.isFinite(Date.parse(command.designReferenceExpiresAt))) throw Error("INVALID_COMMAND");
    const intent = captureWearableIntent(JSON.parse(command.intentJson));
    if (JSON.stringify(intent) !== command.intentJson || createHash("sha256").update(command.requestBody).digest("hex") !== command.requestFingerprint)
      throw Error("COMMAND_CHANGED");
    const body = record(JSON.parse(command.requestBody));
    if (Object.keys(body).sort().join(",") !== "project_id,user_id,wearable" || body.user_id !== userId || body.project_id !== intent.projectId)
      throw Error("INVALID_OWNER");
    const request = record(body.wearable), required = intent.overallGenerationId ? "contract_version,items,overall_anchor,person,scene,view" : "contract_version,items,person,scene,view";
    if (Object.keys(request).sort().join(",") !== required || request.contract_version !== "wearable_display_v1"
      || request.view !== intent.view || request.scene !== intent.scene || !Array.isArray(request.items) || request.items.length !== intent.items.length)
      throw Error("INVALID_WEARABLE");
    image(request.person); if (intent.overallGenerationId) image(request.overall_anchor);
    const ids = new Set<string>();
    for (const [index, value] of request.items.entries()) {
      const item = record(value), keys = Object.keys(item).sort().join(",");
      if (keys !== "image,item_id,slot" && keys !== "design_brief,image,item_id,slot") throw Error("INVALID_ITEM");
      const id = privateResultId(item.item_id);
      if (ids.has(id) || item.slot !== intent.items[index]!.slot) throw Error("INVALID_ITEM");
      ids.add(id); image(item.image);
      if (item.design_brief !== undefined) displayIdentityDigest(JSON.stringify(record(item.design_brief).identity_fingerprint));
    }
    return intent;
  } catch { throw displaySubmissionError("AI_WEARABLE_STORED_COMMAND_INVALID"); }
}
