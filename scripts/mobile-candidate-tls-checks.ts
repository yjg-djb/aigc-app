import { readCandidateHttp } from "./mobile-candidate-tls-transport.ts";
import { CANDIDATE_API_PREFIX, CANDIDATE_AUTH_PREFIX, candidateTlsIssuer } from "./mobile-candidate-tls-policy.ts";
import type { CandidateTlsEdge } from "./mobile-candidate-tls-runtime.ts";

const must = (value: unknown, code: string) => { if (!value) throw Error(code); };
export async function verifyCandidateTlsBoundary(edge: Pick<CandidateTlsEdge, "origin" | "certificate">, completed: (name: string) => void) {
  const trusted = await readCandidateHttp(edge.origin + "/", { ca: edge.certificate });
  must(trusted.status === 404 && ["TLSv1.2", "TLSv1.3"].includes(trusted.protocol ?? ""), "CANDIDATE_TLS_PROTOCOL_INVALID");
  completed("tls-trusted-certificate-hostname-and-version");
  for (const [name, options, expected] of [
    ["untrusted", {}, "DEPTH_ZERO_SELF_SIGNED_CERT"],
    ["wrong-host", { ca: edge.certificate, servername: "unapproved.invalid" }, "ERR_TLS_CERT_ALTNAME_INVALID"],
  ] as const) {
    let code: unknown;
    try { await readCandidateHttp(edge.origin + "/", options); }
    catch (error) { code = error && typeof error === "object" && "code" in error ? error.code : null; }
    must(code === expected, "CANDIDATE_TLS_CERTIFICATE_NOT_REJECTED"); completed(`tls-${name}-certificate-rejected`);
  }
  let plaintextRejected: boolean;
  try { const response = await readCandidateHttp(edge.origin.replace("https:", "http:") + "/"); plaintextRejected = response.status === 400; }
  catch (error) { plaintextRejected = Boolean(error && typeof error === "object" && "code" in error && error.code === "ECONNRESET"); }
  must(plaintextRejected, "CANDIDATE_TLS_PLAINTEXT_ACCEPTED"); completed("tls-plaintext-rejected");
}
export async function verifyCandidateTlsRoutes(edge: CandidateTlsEdge, id: string, identityBackend: string, completed: (name: string) => void) {
  const issuer = candidateTlsIssuer(edge.origin, id), discovery = `${issuer}/.well-known/openid-configuration`;
  for (const path of ["/", "/api/health", `${CANDIDATE_AUTH_PREFIX}/admin/`, `${CANDIDATE_AUTH_PREFIX}/realms/master/`,
    `${CANDIDATE_AUTH_PREFIX}/health`, `${CANDIDATE_AUTH_PREFIX}/metrics`, `${CANDIDATE_AUTH_PREFIX}/realms/ido-candidate-${id}/%2e%2e%2fmaster/`]) {
    must((await edge.fetch(edge.origin + path)).status === 404, "CANDIDATE_TLS_PRIVATE_ROUTE_EXPOSED");
  }
  must((await edge.fetch(edge.origin + CANDIDATE_API_PREFIX + "/api/health", { headers: { Host: "unapproved.invalid" } })).status === 421,
    "CANDIDATE_TLS_HOST_ACCEPTED"); completed("tls-private-routes-and-wrong-host-rejected");
  const response = await edge.fetch(discovery, { headers: { Forwarded: "proto=http;host=unapproved.invalid", "X-Forwarded-Host": "unapproved.invalid",
    "X-Forwarded-Proto": "http", "X-Forwarded-Port": "80", "X-Forwarded-Prefix": "/admin", "X-Forwarded-For": "203.0.113.1" } });
  const document = await response.json() as Record<string, unknown>;
  must(response.status === 200 && document.issuer === issuer
    && ["authorization_endpoint", "token_endpoint", "revocation_endpoint", "end_session_endpoint", "jwks_uri"].every(name =>
      typeof document[name] === "string" && document[name].startsWith(`${issuer}/protocol/openid-connect/`)), "CANDIDATE_TLS_FORWARDED_AUTHORITY_CHANGED");
  completed("tls-discovery-and-forwarded-authority-fixed");
  const query = new URLSearchParams({ client_id: "ido-mobile", response_type: "code", redirect_uri: "fcztcx://oauth/callback",
    scope: "openid", state: "candidate-tls-boundary", code_challenge_method: "S256", code_challenge: "a".repeat(43) });
  const login = `${issuer}/protocol/openid-connect/auth?${query}`;
  const page = await edge.fetch(login, { redirect: "manual" });
  const cookies = page.headers.getSetCookie(); await page.body?.cancel();
  must(page.status === 200 && cookies.length > 0 && cookies.every(cookie => /;\s*Secure(?:;|$)/iu.test(cookie))
    && cookies.some(cookie => cookie.includes(`Path=${CANDIDATE_AUTH_PREFIX}/realms/ido-candidate-${id}/`)), "CANDIDATE_TLS_COOKIE_INSECURE");
  const direct = await readCandidateHttp(login.replace(edge.origin, identityBackend));
  // Fixed HTTPS hostname is not a backend firewall. Record the real result; only the owned loopback
  // socket may reach this edge-termination backend. Remote deployment still needs network isolation.
  edge.evidence.directBackendLoginHttpStatus = direct.status;
  must([200, 400, 403].includes(direct.status), "CANDIDATE_KEYCLOAK_BACKEND_PROBE_INVALID");
  completed("keycloak-secure-cookie-and-observed-loopback-backend");
}
