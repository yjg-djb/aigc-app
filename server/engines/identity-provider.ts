import { managementAccountId, type ManagementDomain } from "../context/management-account.ts";
import { createHash, verify,type KeyObject } from "node:crypto";
import { createIdentityKeySetLoader } from "./identity-jwks.ts";
import { selectIdentityVerificationKey } from "./identity-verification-key.ts";
import type { IdentityFailureReason } from "../context/identity-diagnostics.ts";

import type {
  AccountRole,
  AuthenticationMethod,
  AuthenticatorAssuranceLevel,
  IdentityPrincipal,
} from "../context/account.ts";

interface JwtHeader {
  readonly alg?: string;
  readonly kid?: string;
  readonly crit?: unknown;
  readonly b64?: unknown;
}

interface JwtClaims {
  readonly sub?: string;
  readonly iss?: string;
  readonly aud?: string | readonly string[];
  readonly azp?: string;
  readonly exp?: number;
  readonly iat?: number;
  readonly auth_time?: number;
  readonly nbf?: number;
  readonly email?: string;
  readonly name?: string;
  readonly preferred_username?: string;
  readonly picture?: string;
  readonly account_id?: string;
  readonly user_metadata?: Record<string,unknown>;
  readonly app_metadata?: Record<string,unknown>;
  readonly aal?: string;
  readonly acr?: string | number;
  readonly amr?: unknown;
  readonly realm_access?: { readonly roles?: readonly string[] };
}

export interface IdentityProvider {
  authenticate(authorization: string | string[] | undefined): Promise<IdentityPrincipal>;
}

export interface JwtIdentityProviderOptions {
  readonly issuer: string;
  readonly audience: string;
  readonly authorizedParty?: string;
  readonly accountDomain?: ManagementDomain;
  readonly jwksUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly cacheTtlMs?: number;
  readonly clockToleranceSeconds?: number;
}

function identityError(message = "登录状态无效或已过期",code = "AUTHENTICATION_REQUIRED",statusCode = 401,identityFailure?: IdentityFailureReason): Error {
  return Object.assign(new Error(message),{ statusCode,code,expose:true,...(identityFailure ? { identityFailure } : {}) });
}

function rejected(reason: IdentityFailureReason): Error {
  return identityError(reason === "missing_bearer" ? "请先登录" : undefined, undefined, undefined, reason);
}

function decodeSegment<T>(segment: string): T {
  try {
    const value: unknown = JSON.parse(Buffer.from(segment,"base64url").toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw rejected("malformed_jwt");
    return value as T;
  } catch {
    throw rejected("malformed_jwt");
  }
}

function accountIdForSubject(subject: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(subject)) {
    return subject.toLowerCase();
  }
  const bytes = createHash("sha256").update(subject).digest().subarray(0,16);
  bytes[6] = ((bytes[6] || 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] || 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

function resolveRole(claims: JwtClaims): AccountRole {
  const roleValue = claims.app_metadata?.role;
  const role = typeof roleValue === "string" ? roleValue.toLowerCase() : "";
  const roles = claims.realm_access?.roles;
  const realmRoles = new Set(Array.isArray(roles) ? roles.filter((value): value is string => typeof value === "string").map(value => value.toLowerCase()) : []);
  if (role === "admin" || realmRoles.has("admin")) return "admin";
  if (role === "merchant" || realmRoles.has("merchant")) return "merchant";
  return "consumer";
}

function resolveAal(claims: JwtClaims): AuthenticatorAssuranceLevel {
  const value = claims.aal || claims.acr;
  const explicit = typeof value === "string" || typeof value === "number" && Number.isFinite(value) ? String(value).toLowerCase() : "";
  if (["2","aal2","gold"].includes(explicit)) return "aal2";
  const methods = Array.isArray(claims.amr) ? claims.amr : [];
  if (methods.some(item => ["otp","totp","mfa","hwk"].includes(resolveMethodName(item)?.toLowerCase() || ""))) return "aal2";
  return explicit === "1" || explicit === "aal1" || claims.sub ? "aal1" : null;
}

function resolveMethodName(item: unknown): string | null {
  const method = typeof item === "string" ? item
    : item !== null && typeof item === "object" && !Array.isArray(item) && "method" in item ? item.method : null;
  return typeof method === "string" && method.trim() ? method.trim() : null;
}

function resolveMethods(value: unknown,authenticationTime: unknown): readonly AuthenticationMethod[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const method = resolveMethodName(item);
    const timestamp = item !== null && typeof item === "object" && !Array.isArray(item) && "timestamp" in item
      ? item.timestamp : authenticationTime;
    return method && typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0 && timestamp <= Number.MAX_SAFE_INTEGER ? [{ method,timestamp }] : [];
  });
}

function audienceMatches(actual: unknown, expected: string): boolean {
  return Array.isArray(actual)
    ? actual.length > 0 && actual.every(value => typeof value === "string" && value.length > 0) && actual.includes(expected)
    : typeof actual === "string" && actual === expected;
}

function isNumericDate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
}

function firstTextClaim(...values: readonly unknown[]): string | null {
  return values.find((value): value is string => typeof value === "string" && value.length > 0) ?? null;
}

// A phone login identifier can flow into public profile display_name. Keep it out
// of display claims, including identity-server name mappings that repeat the login.
function firstPublicDisplayName(...values: readonly unknown[]): string | null {
  return values.find((value): value is string => typeof value === "string" && value.length > 0
    && !/^\+?\d{7,15}$/u.test(value.replace(/[\s().-]/gu,""))) ?? null;
}

function verifyJwtSignature(algorithm: string, signingInput: string, signature: Buffer, key: KeyObject): boolean {
  try {
    if (algorithm === "RS256") return verify("RSA-SHA256",Buffer.from(signingInput),key,signature);
    if (algorithm === "ES256") return verify("sha256",Buffer.from(signingInput),{ key,dsaEncoding:"ieee-p1363" },signature);
    if (algorithm === "EdDSA") return verify(null,Buffer.from(signingInput),key,signature);
  } catch {throw rejected("signature_invalid");}
  throw identityError("身份令牌签名算法需要迁移兼容验证","AUTH_TOKEN_ALGORITHM_UNSUPPORTED");
}

export function createJwtIdentityProvider(options: JwtIdentityProviderOptions): IdentityProvider {
  const issuer = options.issuer.replace(/\/+$/u,"");
  const jwksUrl = options.jwksUrl || `${issuer}/.well-known/jwks.json`;
  const fetcher = options.fetch || globalThis.fetch;
  const cacheTtlMs = options.cacheTtlMs ?? 300_000;
  const clockToleranceSeconds = options.clockToleranceSeconds ?? 30;
  if (!Number.isFinite(clockToleranceSeconds) || clockToleranceSeconds < 0) {
    throw identityError("身份时间校验配置无效","IDENTITY_CONFIGURATION_INVALID",503);
  }
  const keySets = createIdentityKeySetLoader({url:jwksUrl,fetcher,cacheTtlMs});

  return {
    async authenticate(authorization) {
      const value = Array.isArray(authorization) ? authorization[0] : authorization;
      const token = String(value || "").match(/^Bearer\s+([^\s]+)$/iu)?.[1];
      if (!token) throw rejected("missing_bearer");
      const parts = token.split(".");
      if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/u.test(part))) throw rejected("malformed_jwt");
      const header = decodeSegment<JwtHeader>(parts[0] || "");
      const claims = decodeSegment<JwtClaims>(parts[1] || "");
      const algorithm = typeof header.alg === "string" ? header.alg : "";
      const keyId = typeof header.kid === "string" ? header.kid : "";
      if (!keyId || !["RS256","ES256","EdDSA"].includes(algorithm)) throw rejected("unsupported_header");
      // This JWT consumer implements no critical JOSE extensions or detached payloads.
      if (header.crit !== undefined || header.b64 !== undefined && header.b64 !== true) throw rejected("unsupported_header");
      const initial = await keySets.read();
      let publicKey = selectIdentityVerificationKey(initial.snapshot.keys,keyId,algorithm);
      if (!publicKey && initial.fromCache) {
        const refreshed = await keySets.refresh(initial.snapshot);
        publicKey = selectIdentityVerificationKey(refreshed.keys,keyId,algorithm);
      }
      if (!publicKey) throw rejected("verification_key_unavailable");
      const valid = verifyJwtSignature(
        algorithm,
        `${parts[0]}.${parts[1]}`,
        Buffer.from(parts[2] || "","base64url"),
        publicKey,
      );
      if (!valid) throw rejected("signature_invalid");
      const now = Math.floor(Date.now()/1000);
      if (typeof claims.iss !== "string" || claims.iss.replace(/\/+$/u,"") !== issuer) throw rejected("issuer_mismatch");
      if (options.authorizedParty !== undefined && claims.azp !== options.authorizedParty) throw rejected("audience_mismatch");
      if (!audienceMatches(claims.aud,options.audience)) throw rejected("audience_mismatch");
      if (typeof claims.sub !== "string" || !claims.sub
        || claims.account_id !== undefined && (typeof claims.account_id !== "string" || !claims.account_id)) throw rejected("subject_invalid");
      if (!isNumericDate(claims.exp)) throw rejected("expiration_invalid");
      if (claims.exp <= now-clockToleranceSeconds) throw rejected("expired");
      if (claims.nbf !== undefined && !isNumericDate(claims.nbf)) throw rejected("not_before_invalid");
      if (claims.nbf !== undefined && claims.nbf > now+clockToleranceSeconds) throw rejected("not_yet_valid");
      if (claims.iat !== undefined && !isNumericDate(claims.iat)) throw rejected("issued_at_invalid");
      if (claims.iat !== undefined && claims.iat > now+clockToleranceSeconds) throw rejected("issued_in_future");
      const email = firstTextClaim(claims.email)?.slice(0,320) ?? null;
      const displayName = firstPublicDisplayName(claims.user_metadata?.display_name,claims.user_metadata?.full_name,claims.name,claims.preferred_username,email?.split("@")[0]) ?? "用户";
      const avatarUrl = firstTextClaim(claims.user_metadata?.avatar_url,claims.picture);
      return {
        accountId:options.accountDomain ? managementAccountId(options.accountDomain,issuer,claims.sub) : accountIdForSubject(claims.account_id || claims.sub),
        ...(options.accountDomain ? { accountDomain:options.accountDomain } : {}),
        subject:claims.sub,
        issuer,
        email,
        displayName:displayName.slice(0,40),
        avatarUrl:avatarUrl?.slice(0,2048) ?? null,
        role:options.accountDomain === "store" ? "merchant" : options.accountDomain === "platform" ? "admin" : resolveRole(claims),
        assuranceLevel:resolveAal(claims),
        // Token issuance/refresh is not evidence of a new user authentication.
        authenticationMethods:resolveMethods(claims.amr,claims.auth_time),
        ...(typeof claims.auth_time === "number" && Number.isFinite(claims.auth_time) && claims.auth_time > 0 ? { authenticatedAt:claims.auth_time } : {}),
      };
    },
  };
}

export function createMemoryIdentityProvider(principal: IdentityPrincipal): IdentityProvider {
  return { async authenticate() { return principal; } };
}
