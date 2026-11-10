const policyRejections: Readonly<Record<string, number>> = {
  AI_AGENT_INPUT_REVIEW_REQUIRED: 422, AI_AGENT_PRICE_POLICY_CONFLICT: 409,
  AI_OPERATIONS_PAUSED: 503, AI_OPERATIONS_MONTHLY_LIMIT: 429,
};
const sourceRejections: Readonly<Record<string, number>> = {
  ...policyRejections,
  AI_TRY_ON_SOURCE_UNAVAILABLE: 404, AI_TRY_ON_SLOT_UNAVAILABLE: 409, AI_TRY_ON_SLOT_CHANGED: 409,
  AI_TRY_ON_IMAGE_UNAVAILABLE: 409, AI_TRY_ON_VARIANT_REQUIRED: 409, AI_TRY_ON_DUPLICATE_GARMENT: 409,
  AI_TRY_ON_SOURCE_CHANGED: 409, AI_TRY_ON_SOURCE_TOO_LARGE: 413, AI_TRY_ON_MEDIA_UNAVAILABLE: 404,
  AI_TRY_ON_IMAGE_INVALID: 409, AI_TRY_ON_IMAGE_ORIGIN_UNAVAILABLE: 409, AI_TRY_ON_IMAGE_TOO_LARGE: 413,
  AI_PERSON_PHOTO_UNAVAILABLE: 404, AI_PERSON_PHOTO_STORAGE_CHANGED: 409, AI_PERSON_PHOTO_CONTENT_INVALID: 422,
  AI_PRIVATE_RESULT_UNAVAILABLE: 404,
};
const wearableRejections: Readonly<Record<string, number>> = {
  ...sourceRejections, AI_WEARABLE_INPUT_INVALID: 400, AI_WEARABLE_ITEM_CONFLICT: 409, AI_WEARABLE_ANCHOR_CHANGED: 409,
  AI_TRY_ON_SOURCE_CHECK_TIMEOUT: 503, AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE: 503,
};
const tryOnRejections: Readonly<Record<string, number>> = {
  ...sourceRejections, AI_TRY_ON_SOURCE_CHECK_TIMEOUT: 503, AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE: 503,
};
const vehicleRejections: Readonly<Record<string, number>> = {
  ...policyRejections, AI_VEHICLE_INPUT_INVALID: 400, AI_VEHICLE_SOURCE_UNSUPPORTED: 409,
  AI_DISPLAY_VEHICLE_UNAVAILABLE: 409, AI_TRY_ON_SOURCE_UNAVAILABLE: 404,
  AI_TRY_ON_SOURCE_CHANGED: 409, AI_TRY_ON_VARIANT_REQUIRED: 409,
  AI_TRY_ON_IMAGE_UNAVAILABLE: 409, AI_TRY_ON_SOURCE_TOO_LARGE: 413,
};
const workRejections: Readonly<Record<string, number>> = {
  ...policyRejections, AI_DISPLAY_DESIGN_UNAVAILABLE: 404, AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE: 404,
  AI_TRY_ON_SOURCE_UNAVAILABLE: 404, AI_TRY_ON_SOURCE_CHANGED: 409,
  AI_TRY_ON_SOURCE_CHECK_TIMEOUT: 503, AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE: 503,
};

/** Only use on a direct submit response with no earlier uncertain attempt for that key.
 * These exact route responses precede admission or roll its transaction back. A later GET
 * error or an unrecognized HTTP status cannot establish that no task exists. */
export function displayAdmissionRejected(error: unknown, mode: "try_on" | "wearable" | "vehicle" | "work") {
  if (!error || typeof error !== "object") return false;
  const failure = error as { kind?: unknown; code?: unknown; status?: unknown };
  // The confirmed-work path has two distinct pre-admission vehicle checks: missing
  // adapter (503), and a selected reference that changed (409).
  if (mode === "work" && failure.kind === "server" && failure.code === "AI_DISPLAY_VEHICLE_UNAVAILABLE")
    return failure.status === 409 || failure.status === 503;
  const known = mode === "wearable" ? wearableRejections : mode === "vehicle" ? vehicleRejections : mode === "work" ? workRejections : tryOnRejections;
  return failure.kind === "server" && typeof failure.code === "string" && Object.hasOwn(known, failure.code)
    && failure.status === known[failure.code];
}
