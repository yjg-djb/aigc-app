import { randomUUID } from "node:crypto";
import { candidateOidcClient } from "./mobile-candidate-oidc.ts";
import { candidateTlsIssuer, CANDIDATE_API_PREFIX, CANDIDATE_AUTH_PREFIX } from "./mobile-candidate-tls-policy.ts";
import { createMobileApiClient } from "../apps/mobile/src/platform/network/apiClient.ts";
import { assessRuntimeReadiness, createRuntimeReadinessRepository } from "../apps/mobile/src/shared/api/runtimeReadinessRepository.ts";
import { postgresSchemaMigrations } from "../server/storage/postgres/schema-migrations.ts";
import { runMobileCandidatePreflight } from "./mobile-candidate-preflight.ts";
import { createDeploymentRuntime, deploymentMust as must, sha256, waitFor } from "./mobile-candidate-deployment-runtime.ts";
import { deploymentName, DEPLOYMENT_IMAGE, DEPLOYMENT_ROLE } from "./mobile-candidate-deployment-policy.ts";
import type { AccountCenter } from "../server/context/account.ts";

type Runtime = Awaited<ReturnType<typeof createDeploymentRuntime>>;
type Edge = Awaited<ReturnType<Runtime["startEdge"]>>;
export function deploymentChecks(runtime: Runtime, edge: Edge, id: string, secrets: NodeJS.ProcessEnv, signal: AbortSignal) {
  const issuer = candidateTlsIssuer(edge.origin, id), apiBaseUrl = edge.origin + CANDIDATE_API_PREFIX;
  const oidc = candidateOidcClient(issuer, edge.fetch);
  const client = (token?: string) => createMobileApiClient({ configuration: { status: "configured", baseUrl: apiBaseUrl, timeoutMs: 8000 },
    fetchImplementation: edge.fetch, metadata: { platform: "unknown", version: "private-candidate-recovery" }, sessionProvider: {
      async readAccessSession() { return token ? { accessToken: token, sessionBinding: "private-candidate" } : null; }, async recoverAccessSession() { return null; },
    } });
  const login = async (name: "a" | "b") => oidc.login(`candidate-${name}`, secrets[`CANDIDATE_${name.toUpperCase()}_PASSWORD`]!);
  const createAddress = (token: string, detail: "快照前的合成地址" | "快照后的新增地址") => client(token).request<{ id: string }>("/api/addresses", { method: "POST", idempotencyKey: randomUUID(),
    body: { recipient: "本地恢复合成账号", phone: "00000000000", detail, isDefault: false } });
  async function denied(token: string, addressId: string) {
    let status = 0;
    try { await client(token).request(`/api/addresses/${addressId}`, { replayPolicy: "never" }); }
    catch (error) { if (error && typeof error === "object" && "status" in error && typeof error.status === "number") status = error.status; }
    must(status === 404, "CANDIDATE_DEPLOYMENT_ADDRESS_NOT_DENIED");
  }
  async function state() {
    const a = await login("a"), b = await login("b");
    const accountA = await client(a.access_token).request<AccountCenter>("/api/account");
    const accountB = await client(b.access_token).request<AccountCenter>("/api/account");
    must(accountA.profile.display_name !== accountB.profile.display_name, "CANDIDATE_DEPLOYMENT_ACCOUNTS_NOT_ISOLATED");
    const profiles = JSON.parse(await runtime.sql("app-db", "select json_agg(t order by id) from (select id,display_name from profiles) t;")) as { id: string; display_name: string }[];
    must(profiles.length === 2 && new Set(profiles.map(profile => profile.id)).size === 2, "CANDIDATE_DEPLOYMENT_ACCOUNTS_NOT_ISOLATED");
    const jwks = await edge.fetch(issuer + "/protocol/openid-connect/certs");
    must(jwks.status === 200, "CANDIDATE_DEPLOYMENT_JWKS_FAILED");
    const keys = await jwks.json() as { keys: { kid: string }[] };
    const identities = await runtime.sql("identity-db", "select id||':'||username from user_entity where username in ('candidate-a','candidate-b') order by username;");
    return { a, b, identitySha256: sha256(identities), jwksSha256: sha256(JSON.stringify(keys.keys.sort((a, b) => a.kid.localeCompare(b.kid)))),
      profilesSha256: sha256(JSON.stringify(profiles)) };
  }
  return { oidc, client, login, createAddress, denied, state,
    async ready() {
      await waitFor(async () => {
        const discovery = await edge.fetch(issuer + "/.well-known/openid-configuration");
        if (discovery.status !== 200 || (await discovery.json() as { issuer: string }).issuer !== issuer) return false;
        const snapshots = await createRuntimeReadinessRepository(client()).getSnapshots();
        return assessRuntimeReadiness(snapshots, "protected-core").status === "ready";
      }, signal, "CANDIDATE_DEPLOYMENT_START_TIMEOUT");
      const snapshots = await createRuntimeReadinessRepository(client()).getSnapshots();
      must(snapshots.health.releaseSha === DEPLOYMENT_IMAGE.sourceCommit && snapshots.readiness.releaseSha === DEPLOYMENT_IMAGE.sourceCommit
        && assessRuntimeReadiness(snapshots, "ai").status === "blocked", "CANDIDATE_DEPLOYMENT_RELEASE_OR_GATE_CHANGED");
      const health = await client().request<{ paymentConfigured: boolean; refundConfigured: boolean; aiRealUserTrafficAllowed: boolean }>("/api/health", { auth: "none" });
      must(health.paymentConfigured === false && health.refundConfigured === false && health.aiRealUserTrafficAllowed === false,
        "CANDIDATE_DEPLOYMENT_CAPABILITIES_OPEN");
      const ledger = JSON.parse(await runtime.sql("app-db", "select json_agg(t order by id) from (select id,checksum from app_schema_migrations) t;")) as unknown;
      must(JSON.stringify(ledger) === JSON.stringify(postgresSchemaMigrations.map(({ id, checksum }) => ({ id, checksum }))), "CANDIDATE_DEPLOYMENT_LEDGER_MISMATCH");
      return snapshots;
    },
    async network() {
      const items = await runtime.inspect();
      const targets = items.filter(item => item.Config.Labels[DEPLOYMENT_ROLE] !== "edge").map(item => {
        const role = item.Config.Labels[DEPLOYMENT_ROLE];
        const network = role === "app-db" ? "app-data" : role === "identity-db" ? "identity-data" : "backend";
        return { host: item.NetworkSettings.Networks[deploymentName(id, network)].IPAddress, port: role.endsWith("-db") ? 5432 : role === "api" ? 8787 : 8080 };
      });
      must(targets.length === 4 && targets.every(target => /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(target.host)), "CANDIDATE_DEPLOYMENT_PROBE_TARGET_INVALID");
      const outside = await runtime.probe(targets, true);
      const inside = await runtime.probe([{ host: "api", port: 8787 }, { host: "identity", port: 8080 }, ...targets.filter(target => target.port === 5432)], false);
      must(outside.length === 4 && outside.every(reachable => !reachable) && JSON.stringify(inside) === "[true,true,false,false]",
        "CANDIDATE_DEPLOYMENT_NETWORK_ISOLATION_FAILED");
      return { externalDirectConnections: outside, edgeServiceAndDatabaseConnections: inside, backendHostPorts: 0 };
    },
    async publicBoundary() {
      for (const path of ["/", "/api/health", `${CANDIDATE_AUTH_PREFIX}/admin/`, `${CANDIDATE_AUTH_PREFIX}/realms/master/`, `${CANDIDATE_AUTH_PREFIX}/health`, `${CANDIDATE_AUTH_PREFIX}/metrics`]) {
        const response = await edge.fetch(edge.origin + path); await response.body?.cancel();
        must(response.status === 404, "CANDIDATE_DEPLOYMENT_PRIVATE_ROUTE_OPEN");
      }
      const forged = await edge.fetch(issuer + "/.well-known/openid-configuration", { headers: {
        Forwarded: "proto=http;host=unapproved.invalid", "X-Forwarded-Proto": "http", "X-Forwarded-Host": "unapproved.invalid", "X-Forwarded-Port": "80" } });
      const document = await forged.json() as Record<string, unknown>;
      must(forged.status === 200 && document.issuer === issuer && ["authorization_endpoint", "token_endpoint", "jwks_uri", "revocation_endpoint", "end_session_endpoint"]
        .every(name => typeof document[name] === "string" && document[name].startsWith(issuer + "/")), "CANDIDATE_DEPLOYMENT_AUTHORITY_CHANGED");
      const host = await edge.fetch(apiBaseUrl + "/api/health", { headers: { Host: "unapproved.invalid" } });
      await host.body?.cancel(); must(host.status === 421, "CANDIDATE_DEPLOYMENT_HOST_ACCEPTED");
      const query = new URLSearchParams({ client_id: "ido-mobile", response_type: "code", redirect_uri: "fcztcx://oauth/callback", scope: "openid",
        state: "private-candidate", code_challenge_method: "S256", code_challenge: "a".repeat(43) });
      const page = await edge.fetch(issuer + "/protocol/openid-connect/auth?" + query, { redirect: "manual" });
      const cookies = page.headers.getSetCookie(); await page.body?.cancel();
      must(page.status === 200 && cookies.length > 0 && cookies.every(cookie => /;\s*Secure(?:;|$)/iu.test(cookie)), "CANDIDATE_DEPLOYMENT_COOKIE_INSECURE");
      must((await oidc.passwordGrant("candidate-a", secrets.CANDIDATE_A_PASSWORD!)).status === 400, "CANDIDATE_DEPLOYMENT_PASSWORD_GRANT_OPEN");
    },
    async preflight() {
      const result = await runMobileCandidatePreflight({ role: "engineering-candidate", apiBaseUrl, issuer, expectedReleaseSha: DEPLOYMENT_IMAGE.sourceCommit }, async url => {
        const response = await edge.fetch(url); return { status: response.status, requestId: response.headers.get("x-request-id"), body: await response.json() };
      });
      must(result.status === "passed", "CANDIDATE_DEPLOYMENT_PREFLIGHT_FAILED"); return result;
    },
  };
}
