export type AuthenticatorAssuranceLevel = "aal1" | "aal2" | null;

export type MfaRequirement =
  | { type: "ready" }
  | { type: "enroll" }
  | { type: "verify"; factorIds: string[] };

export function isPlatformAdmin(appMetadata: Record<string,unknown> | undefined) {
  return appMetadata?.role === "admin";
}

export function resolveMfaRequirement(input: {
  readonly admin: boolean;
  readonly currentLevel: AuthenticatorAssuranceLevel;
  readonly verifiedTotpFactorIds: string[];
}): MfaRequirement {
  if (input.currentLevel === "aal2") return { type:"ready" };
  if (input.verifiedTotpFactorIds.length) return { type:"verify",factorIds:input.verifiedTotpFactorIds };
  return input.admin ? { type:"enroll" } : { type:"ready" };
}
