export type AuthenticatorAssuranceLevel = "aal1" | "aal2" | null;

export type MfaRequirement =
  | { type: "ready" }
  | { type: "enroll" }
  | { type: "verify"; factorId: string };

export function isPlatformAdmin(appMetadata: Record<string, unknown> | undefined) {
  return appMetadata?.role === "admin";
}

export function resolveMfaRequirement({
  admin,
  currentLevel,
  verifiedTotpFactorIds,
}: {
  admin: boolean;
  currentLevel: AuthenticatorAssuranceLevel;
  verifiedTotpFactorIds: string[];
}): MfaRequirement {
  if (currentLevel === "aal2") return { type: "ready" };

  const verifiedFactorId = verifiedTotpFactorIds[0];
  if (verifiedFactorId) {
    return { type: "verify", factorId: verifiedFactorId };
  }

  return admin ? { type: "enroll" } : { type: "ready" };
}
