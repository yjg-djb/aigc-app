import { createJwtIdentityProvider, type IdentityProvider } from "./identity-provider.ts";
import { managementAccountError, type ManagementDomain } from "../context/management-account.ts";
export function createManagementIdentityProvider(environment: NodeJS.ProcessEnv, domain: ManagementDomain, fetcher?:typeof fetch): IdentityProvider | null {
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
  return createJwtIdentityProvider({ issuer, audience, authorizedParty, accountDomain: domain, ...(jwksUrl ? { jwksUrl } : {}),...(fetcher?{fetch:fetcher}:{}) });
}
function normalizedScope(scope: string | string[] | undefined): ManagementDomain | undefined {
  if (scope === undefined) return undefined;
  const value = Array.isArray(scope) ? [...new Set(scope.map(item => String(item).trim()).filter(Boolean))] : [String(scope).trim()];
  if (value.length !== 1 || (value[0] !== "store" && value[0] !== "platform")) {
    throw managementAccountError("管理账号体系标识无效");
  }
  return value[0] as ManagementDomain;
}

function sharedCatalogueDomain(pathname: string, method: string, scope: ManagementDomain | undefined): ManagementDomain | null {
  const verb = String(method || "GET").toUpperCase();
  const sharedRead = verb === "GET" && (
    pathname === "/api/product-categories" || pathname === "/api/products" || pathname.startsWith("/api/products/") ||
    pathname === "/api/search" || pathname === "/api/market/experience"
  );
  if (sharedRead) return scope || null;
  if (verb === "POST" && ["/api/products", "/api/products/assets", "/api/products/import", "/api/products/import/preflight"].includes(pathname)) return "store";
  return null;
}

export function managementRequestDomain(requestUrl: string | undefined, scope: string | string[] | undefined, method = "GET"): ManagementDomain | null {
  const pathname = new URL(requestUrl || "/", "http://api.internal").pathname;
  const normalized = normalizedScope(scope);
  const verb = String(method || "GET").toUpperCase();
  const domain = pathname === "/api/admin" || pathname.startsWith("/api/admin/") ? "platform"
    : pathname === "/api/merchant" || pathname.startsWith("/api/merchant/") ? "store"
    : sharedCatalogueDomain(pathname, verb, normalized);
  if (normalized !== undefined && normalized !== domain) throw managementAccountError("此账号不能访问其他账号体系的接口");
  return domain;
}
export async function authenticateManagementIdentity(provider: IdentityProvider | null, authorization: string | string[] | undefined) {
  if (!provider) throw Object.assign(new Error("此管理后台的独立身份服务尚未配置"), {
    statusCode: 503, code: "MANAGEMENT_IDENTITY_NOT_CONFIGURED", expose: true,
  });
  return provider.authenticate(authorization);
}
