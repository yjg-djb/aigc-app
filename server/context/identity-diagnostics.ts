/** Fixed server-log categories only. Never attach claims, credentials or key identifiers. */
export const identityFailureReasons = [
  "missing_bearer", "malformed_jwt", "unsupported_header", "verification_key_unavailable",
  "signature_invalid", "issuer_mismatch", "audience_mismatch", "subject_invalid",
  "expiration_invalid", "expired", "not_before_invalid", "not_yet_valid",
  "issued_at_invalid", "issued_in_future",
] as const;

export type IdentityFailureReason = typeof identityFailureReasons[number];

export function isIdentityFailureReason(value: unknown): value is IdentityFailureReason {
  return typeof value === "string" && identityFailureReasons.some(reason => reason === value);
}
