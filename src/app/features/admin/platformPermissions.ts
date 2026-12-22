import type { AuthSession } from "../../services/identity";

/** Checks whether the platform permission list grants a single permission (including wildcard "*"). */
export function hasPlatformPermission(
  permissions: readonly string[] | null | undefined,
  permission: string,
): boolean {
  return Boolean(permissions?.includes("*") || permissions?.includes(permission));
}

/** Checks whether the platform permission list grants at least one of the required permissions. */
export function hasAnyPlatformPermission(
  permissions: readonly string[] | null | undefined,
  required: readonly string[],
): boolean {
  if (!permissions || permissions.length === 0) return false;
  if (permissions.includes("*")) return true;
  return required.some(permission => permissions.includes(permission));
}

export type PlatformPanelAccessResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: "mfa_required" | "permission_denied" };

/**
 * Unified client-side authorization check for sensitive platform admin panels.
 *
 * - Always requires an active session with secondary verification (`aal2`).
 * - When `permissions` is provided from `/api/admin/access`, checks the authoritative
 *   database-backed permission set rather than hardcoded `app_metadata.role === "admin"`,
 *   allowing scoped platform roles (`finance_operator`, `ai_operator`, `order_operator`, `auditor`).
 * - When mounted standalone without `permissions`, falls back to the IdP admin role check.
 */
export function canOpenPlatformPanel(
  session: AuthSession | null,
  options: {
    readonly permissions?: readonly string[] | null;
    readonly requiredPermissions: readonly string[];
  },
): PlatformPanelAccessResult {
  if (!session || session.assuranceLevel !== "aal2") {
    return { allowed: false, reason: "mfa_required" };
  }
  if (options.permissions !== undefined) {
    return hasAnyPlatformPermission(options.permissions, options.requiredPermissions)
      ? { allowed: true }
      : { allowed: false, reason: "permission_denied" };
  }
  return session.user.app_metadata.role === "admin"
    ? { allowed: true }
    : { allowed: false, reason: "mfa_required" };
}

/** Produces a stable memo/effect key for an optional permission list. */
export function permissionsEffectKey(permissions: readonly string[] | null | undefined): string {
  if (permissions === undefined) return "__standalone__";
  if (permissions === null) return "__null__";
  if (permissions.length === 0) return "__empty__";
  return [...permissions].sort().join("\u0000");
}

/** Reconstructs the permission list from `permissionsEffectKey` inside an effect without ref mutations during render. */
export function parsePermissionsEffectKey(key: string): readonly string[] | null | undefined {
  if (key === "__standalone__") return undefined;
  if (key === "__null__") return null;
  if (key === "__empty__" || key === "") return [];
  return key.split("\u0000");
}
