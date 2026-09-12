import { request } from "node:https";
import type { TLSSocket } from "node:tls";
import { selectIdentityVerificationKey } from "../server/engines/identity-verification-key.ts";
import { assessRuntimeReadiness, decodeRuntimeHealth, decodeRuntimeDependency } from "../apps/mobile/src/shared/api/runtimeReadinessRepository.ts";
import { resolveMobileOidcConfiguration } from "../apps/mobile/src/platform/auth/oidcContract.ts";

type RecordValue = Record<string, unknown>;
export type PreflightTarget = {
  role: "historical-reference" | "engineering-candidate";
  apiBaseUrl: string;
  issuer: string;
  expectedReleaseSha: string;
};
export type PublicResponse = { status: number; requestId: string | null; body: unknown };
export type PublicReader = (url: string) => Promise<PublicResponse>;
type Probe = { name: string; status: "passed" | "blocked"; code: string; httpStatus?: number; requestId?: string | null };
const MAX_BYTES = 262_144;
const TIMEOUT_MS = 8_000;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/u;
const ENDPOINTS = ["authorization_endpoint", "token_endpoint", "revocation_endpoint", "end_session_endpoint", "jwks_uri"];

class PreflightError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}
function requireValue(condition: unknown, code: string): asserts condition {
  if (!condition) throw new PreflightError(code);
}
function record(value: unknown): RecordValue {
  requireValue(value !== null && typeof value === "object" && !Array.isArray(value), "INVALID_PUBLIC_DOCUMENT");
  return value as RecordValue;
}
function httpsUrl(value: unknown): string {
  requireValue(typeof value === "string" && value === value.trim() && value.length <= 2048, "INVALID_TARGET_URL");
  let url: URL;
  try { url = new URL(value); } catch { throw new PreflightError("INVALID_TARGET_URL"); }
  requireValue(url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash
    && !value.includes("\\") && !/%(?:2f|5c|2e)/iu.test(value), "INVALID_TARGET_URL");
  return url.href.replace(/\/+$/u, "");
}

/** Explicit public inputs only: no EAS profile, process environment, token or automatic target fallback. */
export function parsePreflightTarget(value: unknown): PreflightTarget {
  const input = record(value);
  requireValue(Object.keys(input).length === 4 && Object.keys(input).every(key => ["role", "apiBaseUrl", "issuer", "expectedReleaseSha"].includes(key)), "INVALID_TARGET_FIELDS");
  requireValue(input.role === "historical-reference" || input.role === "engineering-candidate", "INVALID_TARGET_ROLE");
  requireValue(typeof input.expectedReleaseSha === "string" && /^[a-f0-9]{40}$/u.test(input.expectedReleaseSha), "INVALID_RELEASE_SHA");
  return { role: input.role, apiBaseUrl: httpsUrl(input.apiBaseUrl), issuer: httpsUrl(input.issuer), expectedReleaseSha: input.expectedReleaseSha };
}

/** Standard Node TLS validation is explicitly enabled even if the caller has disabled its global default.
 * No redirects, cookies, Authorization, retries, proxy discovery or writes; deadline covers DNS through body.
 */
export const readPublicHttps: PublicReader = async input => {
  const url = httpsUrl(input);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: PreflightError, value?: PublicResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value!);
    };
    const req = request(url, { method: "GET", agent: false, rejectUnauthorized: true,
      headers: { Accept: "application/json", "Accept-Encoding": "identity" } }, response => {
      const socket = response.socket as TLSSocket;
      if (socket.authorized !== true) { finish(new PreflightError("TLS_NOT_VERIFIED")); response.destroy(); return; }
      const status = response.statusCode ?? 0;
      const header = response.headers["x-request-id"];
      const requestId = typeof header === "string" && REQUEST_ID.test(header) ? header : null;
      // Status is enough for failure and anonymous-denial probes; do not consume arbitrary error bodies.
      if (status !== 200) { finish(undefined, { status, requestId, body: null }); response.destroy(); return; }
      if (!/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/iu.test(response.headers["content-type"] ?? "")) {
        finish(new PreflightError("JSON_CONTENT_TYPE_REQUIRED")); response.destroy(); return;
      }
      if (response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity") {
        finish(new PreflightError("UNSUPPORTED_CONTENT_ENCODING")); response.destroy(); return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      if (Number(response.headers["content-length"]) > MAX_BYTES) {
        finish(new PreflightError("PUBLIC_DOCUMENT_TOO_LARGE")); response.destroy(); return;
      }
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) { finish(new PreflightError("PUBLIC_DOCUMENT_TOO_LARGE")); response.destroy(); return; }
        chunks.push(chunk);
      });
      response.on("end", () => {
        try { finish(undefined, { status, requestId, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }); }
        catch { finish(new PreflightError("INVALID_PUBLIC_JSON")); }
      });
      response.on("error", () => finish(new PreflightError("PUBLIC_RESPONSE_INTERRUPTED")));
      response.on("aborted", () => finish(new PreflightError("PUBLIC_RESPONSE_INTERRUPTED")));
    });
    const timer = setTimeout(() => { finish(new PreflightError("PUBLIC_REQUEST_TIMEOUT")); req.destroy(); }, TIMEOUT_MS);
    req.on("error", () => finish(new PreflightError("HTTPS_CONNECTION_FAILED")));
    req.end();
  });
};

export function validatePublicOidcDiscovery(value: unknown, issuer: string): string {
  const document = record(value);
  requireValue(document.issuer === issuer, "OIDC_ISSUER_MISMATCH");
  requireValue(Array.isArray(document.response_types_supported) && document.response_types_supported.includes("code"), "OIDC_CODE_REQUIRED");
  requireValue(Array.isArray(document.code_challenge_methods_supported) && document.code_challenge_methods_supported.includes("S256"), "OIDC_S256_REQUIRED");
  for (const field of ENDPOINTS) {
    const url = httpsUrl(document[field]);
    requireValue(url === issuer || url.startsWith(`${issuer}/`), "OIDC_ENDPOINT_OUTSIDE_ISSUER");
  }
  return httpsUrl(document.jwks_uri);
}
export function validatePublicOidcJwks(value: unknown): void {
  const keys = record(value).keys;
  requireValue(Array.isArray(keys) && keys.length > 0 && keys.length <= 64, "INVALID_JWKS");
  const seen = new Set<string>();
  let usable = 0;
  for (const raw of keys) {
    const key = record(raw);
    requireValue(typeof key.kid === "string" && key.kid.length > 0 && key.kid.length <= 128 && !seen.has(key.kid), "INVALID_JWKS_KEY_ID");
    seen.add(key.kid);
    requireValue(!["d", "p", "q", "dp", "dq", "qi", "oth", "k"].some(field => field in key), "PRIVATE_JWK_REJECTED");
    for (const algorithm of ["RS256", "ES256", "EdDSA"]) {
      try { if (selectIdentityVerificationKey([key], key.kid, algorithm)) { usable++; break; } }
      catch { /* Other advertised keys can use an algorithm the App API does not support. */ }
    }
  }
  requireValue(usable > 0, "NO_API_COMPATIBLE_SIGNING_KEY");
}

export function publicPreflightError(error: unknown) {
  return { status: "blocked", code: error instanceof PreflightError ? error.code : "PUBLIC_PREFLIGHT_FAILED" } as const;
}

export async function runMobileCandidatePreflight(input: unknown, read: PublicReader = readPublicHttps) {
  const target = parsePreflightTarget(input);
  const probes: Probe[] = [];
  const observedRuntime: Record<string, Record<string, string | null>> = {};
  const release = (value: string | null) => value && /^[a-f0-9]{40}$/u.test(value) ? value : null;
  const schema = (value: string | null) => value && /^\d{4}_[a-z0-9_]{1,100}$/u.test(value) ? value : null;
  const responses = new Map<string, PublicResponse>();
  async function probe(name: string, url: string, status: number, validate: (body: unknown) => void, requestEvidence = false) {
    let response: PublicResponse | undefined;
    try {
      response = await read(url);
      requireValue(response.status === status, "UNEXPECTED_HTTP_STATUS");
      requireValue(!requestEvidence || typeof response.requestId === "string" && REQUEST_ID.test(response.requestId), "REQUEST_ID_MISSING");
      validate(response.body);
      responses.set(name, response);
      probes.push({ name, status: "passed", code: "PUBLIC_PROBE_PASSED", httpStatus: response.status, requestId: response.requestId });
    } catch (error) {
      probes.push({ name, ...publicPreflightError(error), ...(response ? { httpStatus: response.status,
        requestId: typeof response.requestId === "string" && REQUEST_ID.test(response.requestId) ? response.requestId : null } : {}) });
    }
  }
  await probe("api-health", `${target.apiBaseUrl}/api/health`, 200, body => {
    const health = decodeRuntimeHealth(body);
    observedRuntime.health = { releaseSha: release(health.releaseSha), expectedSchemaVersion: schema(health.expectedSchemaVersion),
      apiContractVersion: /^\d{4}-\d{2}-\d{2}-b\d{1,5}$/u.test(health.apiContractVersion) ? health.apiContractVersion : null };
    requireValue(health.releaseSha === target.expectedReleaseSha, "RELEASE_SHA_MISMATCH");
    const source = record(body);
    requireValue(source.aiRealUserTrafficAllowed === false && source.paymentConfigured === false && source.refundConfigured === false
      && source.configured !== null && record(source.configured).image === false
      && record(source.objectStorage).configured === false, "CANDIDATE_CAPABILITIES_NOT_CLOSED");
  }, true);
  await probe("api-readiness", `${target.apiBaseUrl}/api/health/ready`, 200, body => {
    const readiness = decodeRuntimeDependency(body);
    observedRuntime.readiness = { releaseSha: release(readiness.releaseSha), expectedSchemaVersion: schema(readiness.expectedSchemaVersion),
      databaseSchemaVersion: schema(readiness.databaseSchemaVersion) };
    requireValue(readiness.releaseSha === target.expectedReleaseSha, "RELEASE_SHA_MISMATCH");
    const health = responses.get("api-health");
    requireValue(health, "HEALTH_PREREQUISITE_BLOCKED");
    const assessment = assessRuntimeReadiness({ health: decodeRuntimeHealth(health.body), readiness }, "protected-core");
    requireValue(assessment.status === "ready", assessment.status === "blocked" ? assessment.blockers[0]?.code ?? "RUNTIME_NOT_READY" : "RUNTIME_NOT_READY");
  }, true);
  await probe("anonymous-account", `${target.apiBaseUrl}/api/account`, 401, () => {}, true);
  let jwksUrl: string | undefined;
  await probe("oidc-discovery", `${target.issuer}/.well-known/openid-configuration`, 200, body => {
    jwksUrl = validatePublicOidcDiscovery(body, target.issuer);
  });
  if (jwksUrl) await probe("oidc-jwks", jwksUrl, 200, validatePublicOidcJwks);
  else probes.push({ name: "oidc-jwks", status: "blocked", code: "DISCOVERY_PREREQUISITE_BLOCKED" });
  const configuration = resolveMobileOidcConfiguration({ issuer: target.issuer });
  requireValue(configuration.status === "configured", "INVALID_TARGET_URL");
  return {
    scope: "public-https-preflight-only", status: probes.every(item => item.status === "passed") ? "passed" : "blocked",
    target, checkedAt: new Date().toISOString(), probes, observedRuntime,
    requiredClient: { clientId: configuration.clientId, redirectUri: configuration.redirectUri, audience: configuration.audience,
      publicClient: true, pkceMethod: configuration.pkceMethod },
    pending: ["independent-environment-and-empty-database-provenance", "client-registration-and-api-issuer-audience-binding",
      "real-login-refresh-revocation-and-account-isolation", "main-app-build-and-two-device-acceptance"],
    deploymentReady: false,
  };
}
