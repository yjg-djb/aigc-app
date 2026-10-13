import { createJwtIdentityProvider, type IdentityProvider } from "./identity-provider.ts";
import { managementAccountError, type ManagementDomain } from "../context/management-account.ts";
export function createManagementIdentityProvider(environment: NodeJS.ProcessEnv, domain: ManagementDomain): IdentityProvider | null {
  const prefix = domain === "store" ? "STORE_OIDC_" : "PLATFORM_OIDC_";
  const read = (suffix: string) => environment[`${prefix}${suffix}`]?.trim();
  const issuer = read("ISSUER_URL")?.replace(/\/+$/u, ""), audience = read("AUDIENCE"), authorizedParty = read("CLIENT_ID"), jwksUrl = read("JWKS_URL");
  if (!issuer && !audience && !authorizedParty && !jwksUrl) return null;
  const others = domain === "store" ? ["OIDC_", "PLATFORM_OIDC_"] : ["OIDC_", "STORE_OIDC_"];
  if (!issuer || !audience || !authorizedParty || others.some(other =>
    issuer === environment[`${other}ISSUER_URL`]?.trim().replace(/\/+$/u, "")
    || audience === (environment[`${other}AUDIENCE`]?.trim() || (other === "OIDC_" ? "ido-web" : ""))
    || authorizedParty === (environment[`${other}CLIENT_ID`]?.trim() || (other === "OIDC_" ? environment.OIDC_AUDIENCE?.trim() || "ido-web" : "")))) {
    throw new Error("用户、店铺、平台必须配置不同的身份 realm、audience 和客户端");
  }
  return createJwtIdentityProvider({ issuer, audience, authorizedParty, accountDomain: domain, ...(jwksUrl ? { jwksUrl } : {}) });
}
export function managementRequestDomain(requestUrl: string | undefined, scope: string | string[] | undefined, method = "GET"): ManagementDomain | null {
  const pathname = new URL(requestUrl || "/", "http://api.internal").pathname;
  const verb = String(method || "GET").toUpperCase();
  const domain = pathname === "/api/admin" || pathname.startsWith("/api/admin/") ? "platform"
    : pathname === "/api/merchant" || pathname.startsWith("/api/merchant/") ? "store"
    : verb === "POST" && ["/api/products", "/api/products/assets", "/api/products/import", "/api/products/import/preflight"].includes(pathname) ? "store"
    : null;
  if (scope !== undefined && scope !== domain) throw managementAccountError("此账号不能访问其他账号体系的接口");
  return domain;
}
export async function authenticateManagementIdentity(provider: IdentityProvider | null, authorization: string | string[] | undefined) {
  if (!provider) throw Object.assign(new Error("此管理后台的独立身份服务尚未配置"), {
    statusCode: 503, code: "MANAGEMENT_IDENTITY_NOT_CONFIGURED", expose: true,
  });
  return provider.authenticate(authorization);
}
