import { createMobileCandidatePackage, candidateNames } from "./mobile-candidate-package.ts";
import type { IncomingHttpHeaders } from "node:http";
import { candidateForwardingHeaders } from "./mobile-candidate-forwarding-headers.ts";

export const CANDIDATE_API_PREFIX = "/mobile-candidate/app-api";
export const CANDIDATE_AUTH_PREFIX = "/mobile-candidate/auth";
export const CANDIDATE_AGENT_PREFIX = `${CANDIDATE_API_PREFIX}/api/agent-runtime`;
export function candidateTlsOrigin(value: string) {
  const url = new URL(value);
  if (!/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(value) || url.origin !== value || Number(url.port) > 65535)
    throw Error("CANDIDATE_TLS_ORIGIN_INVALID");
  return url;
}
export function candidateTlsIssuer(origin: string, id: string) {
  candidateTlsOrigin(origin);
  return `${origin}${CANDIDATE_AUTH_PREFIX}/realms/${candidateNames(id).realm}`;
}
export function createTlsCandidatePackage(id: string, origin: string) {
  candidateTlsOrigin(origin);
  const pack = createMobileCandidatePackage(id), identity = pack.compose.services.identity;
  return { ...pack, scope: "owned-local-production-keycloak-tls",
    compose: { ...pack.compose, services: { ...pack.compose.services, identity: { ...identity,
      command: ["start", "--import-realm", "--db=postgres", "--http-enabled=true", "--proxy-headers=xforwarded"],
      environment: { ...identity.environment, KC_HOSTNAME: `${origin}${CANDIDATE_AUTH_PREFIX}`, KC_HOSTNAME_STRICT: "true",
        KC_HOSTNAME_BACKCHANNEL_DYNAMIC: "false", KC_HTTP_RELATIVE_PATH: CANDIDATE_AUTH_PREFIX,
        KC_PROXY_TRUSTED_ADDRESSES: "${CANDIDATE_PROXY_ADDRESS:?required}" },
    } } }, realm: { ...pack.realm, sslRequired: "all" } };
}
export function candidateProxyRoute(raw: string, id: string, agentRuntime = false) {
  const realm = candidateNames(id).realm;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("#") || raw.length > 8192) throw Error("CANDIDATE_TLS_PATH_REJECTED");
  const [path] = raw.split("?", 1);
  let decoded: string;
  try { decoded = decodeURIComponent(path); } catch { throw Error("CANDIDATE_TLS_PATH_REJECTED"); }
  if (/[\\%;]/u.test(decoded) || [...decoded].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    || decoded.split("/").some(part => part === "." || part === "..") || decoded.includes("//") || decoded !== path)
    throw Error("CANDIDATE_TLS_PATH_REJECTED");
  for (const agentPrefix of [CANDIDATE_AGENT_PREFIX, "/mobile-candidate/agent-api"]) {
    if (path === agentPrefix || path.startsWith(`${agentPrefix}/`)) {
      if (agentRuntime && /^\/api\/v1\/(?:health\/(?:live|ready)|mobile-contract\/(?:manifest|schemas|wearable-display|vehicle-catalog-film)|production\/(?:tasks(?:\/[^/]+)*|submissions\/[^/]+)|tasks(?:\/[^/]+)*|presentations(?:\/[^/]+)*)$/u.test(path.slice(agentPrefix.length)))
        return { service: "agent" as const, path: raw.slice(agentPrefix.length) };
      throw Error("CANDIDATE_TLS_PATH_REJECTED");
    }
  }
  if (path.startsWith(`${CANDIDATE_API_PREFIX}/api/`)) return { service: "api" as const, path: raw.slice(CANDIDATE_API_PREFIX.length) };
  if (path.startsWith(`${CANDIDATE_AUTH_PREFIX}/realms/${realm}/`) || path.startsWith(`${CANDIDATE_AUTH_PREFIX}/resources/`))
    return { service: "identity" as const, path: raw };
  throw Error("CANDIDATE_TLS_PATH_REJECTED");
}
export function candidateProxyHeaders(input: IncomingHttpHeaders, origin: string): Record<string, string | string[]> {
  return candidateForwardingHeaders(input, candidateTlsOrigin(origin));
}
export function candidateProxyGateway(value: unknown, id: string) {
  const item = value as { Name?: string; Labels?: Record<string, string>; IPAM?: { Config?: { Gateway?: string }[] } };
  const gateway = item.IPAM?.Config?.[0]?.Gateway;
  if (item.Name !== candidateNames(id).project || item.Labels?.["io.ido.mobile-candidate"] !== id || !gateway
    || !/^(?:10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|192\.168\.)/u.test(gateway)
    || !/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(gateway) || gateway.split(".").some(part => Number(part) > 255))
    throw Error("CANDIDATE_PROXY_GATEWAY_INVALID");
  return gateway;
}
