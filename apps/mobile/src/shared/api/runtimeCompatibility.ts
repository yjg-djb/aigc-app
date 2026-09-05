/** Reviewed client target, not an automatically inherited server "latest" version.
 * Changes require cross-end health/payload contracts and a new compatibility review.
 * This local policy is neither deployment nor native/binary release authorization.
 */
export const MOBILE_RUNTIME_COMPATIBILITY = Object.freeze({
  apiContractVersion: "2026-09-05-b80",
  databaseSchemaVersion: "0093_ai_generation_job_state_authority",
} as const);
