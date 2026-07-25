export type AuthenticatorAssuranceLevel = "aal1" | "aal2" | null;
export type AccountRole = "demo" | "unknown" | "consumer" | "merchant" | "admin";
export type StoreIdentityStatus = "loading" | "ready" | "unavailable";

export const ACCOUNT_ROLE_LABELS: Record<AccountRole, string> = {
  demo: "演示账号",
  unknown: "身份待确认",
  consumer: "消费者",
  merchant: "认证店主",
  admin: "平台管理员",
};

export type MfaRequirement =
  | { type: "ready" }
  | { type: "enroll" }
  | { type: "verify"; factorId: string };

export function isPlatformAdmin(appMetadata: Record<string, unknown> | undefined) {
  return appMetadata?.role === "admin";
}

export function resolveAccountRole({
  demo,
  appMetadata,
  hasActiveStore,
  storeStatus,
}: {
  demo: boolean;
  appMetadata?: Record<string, unknown>;
  hasActiveStore: boolean;
  storeStatus: StoreIdentityStatus;
}): AccountRole {
  if (demo) return "demo";
  if (isPlatformAdmin(appMetadata)) return "admin";
  if (storeStatus !== "ready") return "unknown";
  return hasActiveStore ? "merchant" : "consumer";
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
