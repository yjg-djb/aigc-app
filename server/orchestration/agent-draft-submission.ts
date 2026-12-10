import type { AgentAppDraftRepository } from "../context/agent-app-draft.ts";

// Exact errors known to happen before admission or after transaction rollback.
// Generic network errors, submission-outcome-unknown and arbitrary 503s stay durable.
const rejectionStatuses: Readonly<Record<string, readonly number[]>> = {
  AI_WEARABLE_INPUT_INVALID: [400], AI_WEARABLE_ITEM_CONFLICT: [409], AI_WEARABLE_ANCHOR_CHANGED: [409],
  AI_VEHICLE_INPUT_INVALID: [400], AI_VEHICLE_SOURCE_UNSUPPORTED: [409], AI_DISPLAY_VEHICLE_UNAVAILABLE: [409, 503],
  AI_TRY_ON_INPUT_INVALID: [400], AI_TRY_ON_GARMENT_CONFLICT: [400], AI_TRY_ON_DUPLICATE_GARMENT: [409],
  AI_TRY_ON_SOURCE_UNAVAILABLE: [404], AI_TRY_ON_SOURCE_CHANGED: [409], AI_TRY_ON_SLOT_CHANGED: [409],
  AI_TRY_ON_SLOT_UNAVAILABLE: [409], AI_TRY_ON_VARIANT_REQUIRED: [409], AI_TRY_ON_IMAGE_UNAVAILABLE: [409],
  AI_TRY_ON_IMAGE_INVALID: [409], AI_TRY_ON_IMAGE_ORIGIN_UNAVAILABLE: [409], AI_TRY_ON_IMAGE_TOO_LARGE: [413],
  AI_TRY_ON_SOURCE_CHECK_TIMEOUT: [503], AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE: [503],
  AI_PERSON_PHOTO_UNAVAILABLE: [404], AI_PERSON_PHOTO_STORAGE_CHANGED: [409], AI_PERSON_PHOTO_CONTENT_INVALID: [422],
  AI_AGENT_APP_PRICE_CHANGED: [409], AI_CREDITS_EXPIRED: [429], AI_CREDITS_INSUFFICIENT: [429],
  AI_ACTIVE_LIMIT_EXCEEDED: [429], AI_DAILY_QUOTA_EXCEEDED: [429], AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED: [429],
  AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE: [404], AI_DISPLAY_DESIGN_UNAVAILABLE: [404], AI_AGENT_INPUT_REVIEW_REQUIRED: [422],
  AI_TRY_ON_SOURCE_TOO_LARGE: [413], AI_TRY_ON_MEDIA_UNAVAILABLE: [404], AI_PRIVATE_RESULT_UNAVAILABLE: [404],
  AI_AGENT_PRICE_POLICY_CONFLICT: [409], AI_OPERATIONS_PAUSED: [503], AI_OPERATIONS_MONTHLY_LIMIT: [429],
};
export function isDefiniteDraftRejection(value: unknown): boolean {
  return !!value && typeof value === "object" && "code" in value && typeof value.code === "string"
    && "statusCode" in value && typeof value.statusCode === "number"
    && rejectionStatuses[value.code]?.includes(value.statusCode) === true;
}
/** Fences retirement against admission; a concurrent accepted request wins and is replayed. */
export async function submitRecoverableDraft<T>(drafts: Pick<AgentAppDraftRepository, "retireUnadmitted">,
  user: string, id: string, submit: () => Promise<T>, replayAccepted: () => Promise<T>): Promise<T> {
  try { return await submit(); }
  catch (cause) {
    if (!isDefiniteDraftRejection(cause)) throw cause;
    if (await drafts.retireUnadmitted(user, id) === "admitted") return replayAccepted();
    throw cause;
  }
}
