/** Reviewed client target, not an automatically inherited server "latest" version.
 * Changes require cross-end health/payload contracts and a new compatibility review.
 * This local policy is neither deployment nor native/binary release authorization.
 */
export const MOBILE_RUNTIME_COMPATIBILITY = Object.freeze({
  apiContractVersion: "2026-09-05-b80",
  databaseSchemaVersion: "0093_ai_generation_job_state_authority",
} as const);

/** Explicit additional compatibility review; the default deployment target stays 0093. */
export const MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS = Object.freeze([
  "0093_ai_generation_job_state_authority",
  "0102_ai_private_storage_identity_candidate",
  // Cross-end companion HTTP/account/owned-work contracts: agent-app-api-postgres.test.ts.
  "0115_agent_app_draft_candidate",
  "0116_oss_private_storage_candidate",
  // Designer client/managed Host wire contract plus the companion API schema gate.
  "0117_designer_session_candidate",
  // Complete try-on companion contracts verified in e0af3640; partial 0118 is not ready.
  "0119_display_try_on_candidate",
  "0120_agent_held_adjudication_candidate",
  "0121_display_try_on_v2_candidate",
  // Actual mobile transport + current App host + independent management HTTP contract.
  // See management-app-joint-postgres.test.ts; no automatic schema migration or deployment.
  "0123_management_account_domains",
  // Unified host + actual mobile purchase/readiness clients over isolated PostgreSQL:
  // designer-purchase-source-postgres.test.ts (0138 exact ledger, no intermediate heads).
  "0138_designer_order_intents",
  // 0148 display release (live since 2026-11-08): additive server contracts (message center routes, optional
  // billing/experience fields sent only while an AI experience policy is active, which stays inactive until a
  // client decoding them ships). Cross-end proof: display-release-api-start-postgres.test.ts boots the real API on
  // a 0148 database and this client's readiness repository assesses it ready.
  "0148_display_payload_erasure_candidate",
  // 0149 changes admission only; quota-30 integration exercises the actual mobile decoder and API readiness.
  "0149_ai_experience_admission",
] as const);
