import { createJwtIdentityProvider, type IdentityProvider } from "./identity-provider.ts";

export function createManagementIdentityProvider(environment: NodeJS.ProcessEnv): IdentityProvider | null {
  const issuer = environment.MANAGEMENT_OIDC_ISSUER_URL?.trim().replace(/\/+$/u, "");
  const audience = environment.MANAGEMENT_OIDC_AUDIENCE?.trim();
  const authorizedParty = environment.MANAGEMENT_OIDC_CLIENT_ID?.trim();
  const jwksUrl = environment.MANAGEMENT_OIDC_JWKS_URL?.trim();
  if (!issuer && !audience && !authorizedParty && !jwksUrl) return null;
  if (!issuer || !audience || !authorizedParty || audience === (environment.OIDC_AUDIENCE?.trim() || "ido-web")
    || authorizedParty === (environment.OIDC_CLIENT_ID?.trim() || environment.OIDC_AUDIENCE?.trim() || "ido-web")) {
    throw new Error("管理后台需要完整且独立的 OIDC issuer、audience 和 client ID 配置");
  }
  return createJwtIdentityProvider({ issuer, audience, authorizedParty, ...(jwksUrl ? { jwksUrl } : {}) });
}

/** Scope selects a verifier; only its cryptographically verified token grants identity. */
export function requiresManagementIdentity(requestUrl: string | undefined, scope: string | string[] | undefined): boolean {
  const pathname = new URL(requestUrl || "/", "http://api.internal").pathname;
  return pathname === "/api/admin" || pathname.startsWith("/api/admin/") || scope === "management";
}

export async function authenticateManagementIdentity(provider: IdentityProvider | null, authorization: string | string[] | undefined) {
  if (!provider) throw Object.assign(new Error("管理后台独立身份服务尚未配置"), {
    statusCode: 503, code: "MANAGEMENT_IDENTITY_NOT_CONFIGURED", expose: true,
  });
  return provider.authenticate(authorization);
}
