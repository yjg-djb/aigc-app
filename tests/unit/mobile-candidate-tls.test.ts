// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { createTlsCandidatePackage, candidateTlsOrigin, candidateTlsIssuer, candidateProxyRoute, candidateProxyHeaders, candidateProxyGateway } from "../../scripts/mobile-candidate-tls-policy.ts";
import { candidateTlsFetch, readCandidateHttp } from "../../scripts/mobile-candidate-tls-transport.ts";
import { candidateContainerEnvironment } from "../../scripts/mobile-candidate-container.ts";
import { CANDIDATE_IMAGE_POLICY } from "../../scripts/mobile-candidate-image-policy.ts";
import { assertLocalKeycloakUrl } from "../../scripts/mobile-candidate-oidc.ts";

const id = "a".repeat(32), origin = "https://127.0.0.1:18443", issuer = candidateTlsIssuer(origin, id);
describe("local HTTPS candidate authority", () => {
  it("uses production Keycloak, mandatory realm TLS and a fixed public issuer behind an explicitly trusted proxy", () => {
    const pack = createTlsCandidatePackage(id, origin), identity = pack.compose.services.identity;
    expect(identity.command).toEqual(["start", "--import-realm", "--db=postgres", "--http-enabled=true", "--proxy-headers=xforwarded"]);
    expect(identity.environment).toMatchObject({ KC_HOSTNAME: origin + "/mobile-candidate/auth", KC_HOSTNAME_STRICT: "true",
      KC_HOSTNAME_BACKCHANNEL_DYNAMIC: "false", KC_PROXY_TRUSTED_ADDRESSES: "${CANDIDATE_PROXY_ADDRESS:?required}" });
    expect(pack.realm.sslRequired).toBe("all"); expect(pack.realm.clients[0].directAccessGrantsEnabled).toBe(false);
    expect(identity.ports[0].host_ip).toBe("127.0.0.1"); expect(JSON.stringify(pack)).not.toContain("BEGIN PRIVATE KEY");
    expect(pack.deploymentReady).toBe(false);
  });
  it.each(["http://127.0.0.1:18443", "https://localhost:18443", "https://remote.invalid", "https://127.0.0.1:18443/",
    "https://user:secret@127.0.0.1:18443", "https://127.0.0.1:65536", "https://127.0.0.1:18443?x=1", "https://127.0.0.1:18443#x"])("rejects an ambiguous or non-local TLS authority: %s", value => {
    expect(() => candidateTlsOrigin(value)).toThrow(); expect(() => createTlsCandidatePackage(id, value)).toThrow();
  });
  it("routes only the app prefix, this realm and public identity assets", () => {
    expect(candidateProxyRoute("/mobile-candidate/app-api/api/account?cursor=opaque", id)).toEqual({ service: "api", path: "/api/account?cursor=opaque" });
    expect(candidateProxyRoute(`/mobile-candidate/auth/realms/ido-candidate-${id}/protocol/openid-connect/token`, id).service).toBe("identity");
    expect(candidateProxyRoute("/mobile-candidate/auth/resources/hash/login/theme.css", id).service).toBe("identity");
  });
  // 2026-11-08: the 0148 Agent host preflights wearable-display and vehicle-catalog-film; the edge rejected both
  // (CANDIDATE_TLS_PATH_REJECTED), the host refused to start and the API exited 64.
  it.each(["mobile-contract/manifest", "mobile-contract/wearable-display", "mobile-contract/vehicle-catalog-film", "production/tasks",
    "production/submissions/s1?user_id=u", "presentations", "presentations/submissions/s1?user_id=u", "tasks/card-thumbnail", "tasks/t1", "tasks/t1/progress"])(
    "routes every Agent path the API requests: %s", path => {
      expect(candidateProxyRoute(`/mobile-candidate/app-api/api/agent-runtime/api/v1/${path}`, id, true)).toEqual({ service: "agent", path: `/api/v1/${path}` });
    });
  it.each(["mobile-contract/other", "mobile-contract/wearable-display/extra", "admin/tasks"])("still rejects other Agent paths: %s", path => {
    expect(() => candidateProxyRoute(`/mobile-candidate/app-api/api/agent-runtime/api/v1/${path}`, id, true)).toThrow("CANDIDATE_TLS_PATH_REJECTED");
  });
  it.each(["/", "/api/account", "/mobile-candidate/auth/admin/", "/mobile-candidate/auth/realms/master/", "/mobile-candidate/auth/metrics",
    "/mobile-candidate/auth/health", "//unapproved.invalid/", "https://unapproved.invalid/", "/mobile-candidate/app-api/api/../admin/",
    "/mobile-candidate/app-api/api/%2e%2e/admin/", "/mobile-candidate/app-api/api/%252e%252e/admin/",
    "/mobile-candidate/app-api/api/%2fadmin", "/mobile-candidate/app-api/api/a;b", "/mobile-candidate/app-api/api/\\admin",
    "/mobile-candidate/app-api/api/%00", "/mobile-candidate/app-api/api/a#fragment", "/mobile-candidate/app-api/api/%", "/mobile-candidate/app-api/api//admin"])("denies private or noncanonical routes: %s", path => {
    expect(() => candidateProxyRoute(path, id)).toThrow("CANDIDATE_TLS_PATH_REJECTED");
  });
  it("overwrites forwarded authority and removes hop, identity and trace injection headers", () => {
    const headers = candidateProxyHeaders({ host: "attacker.invalid", forwarded: "proto=http", "x-forwarded-host": "attacker.invalid",
      "x-forwarded-for": "203.0.113.1", "x-forwarded-prefix": "/admin", "x-real-ip": "203.0.113.1", "x-ssl-client-cert": "injected",
      traceparent: "injected", baggage: "injected", connection: "X-Remove", "x-remove": "injected", "transfer-encoding": "chunked",
      authorization: "Bearer synthetic", cookie: "owned=synthetic", "content-type": "application/json" }, origin);
    expect(headers).toEqual({ host: "127.0.0.1:18443", "x-forwarded-proto": "https", "x-forwarded-host": "127.0.0.1:18443",
      "x-forwarded-port": "18443", "x-forwarded-for": "127.0.0.1", connection: "close", authorization: "Bearer synthetic",
      cookie: "owned=synthetic", "content-type": "application/json" });
  });
  it("trusts only the inspected private gateway of this owned network", () => {
    const network = { Name: `ido-candidate-${id}`, Labels: { "io.ido.mobile-candidate": id }, IPAM: { Config: [{ Gateway: "172.19.0.1" }] } };
    expect(candidateProxyGateway(network, id)).toBe("172.19.0.1");
    for (const invalid of [{ ...network, Name: "historical-staging" }, { ...network, Labels: {} },
      { ...network, IPAM: { Config: [{ Gateway: "203.0.113.1" }] } }, { ...network, IPAM: { Config: [{ Gateway: "172.19.999.1" }] } },
      { ...network, IPAM: { Config: [] } }]) expect(() => candidateProxyGateway(invalid, id)).toThrow("CANDIDATE_PROXY_GATEWAY_INVALID");
  });
  it("binds container auth to the same HTTPS issuer while retaining owned DB/JWKS and closed capabilities", () => {
    const input = { id, issuer, tlsOrigin: origin, databaseUrl: `postgresql://postgres:${"b".repeat(64)}@127.0.0.1:15432/ido_mobile_candidate_${id}`,
      image: { id: `sha256:${"c".repeat(64)}`, sourceCommit: CANDIDATE_IMAGE_POLICY.sourceCommit, archiveSha256: CANDIDATE_IMAGE_POLICY.archiveSha256,
        manifestSha256: "d".repeat(64), buildInputSha256: "e".repeat(64) } };
    const env = candidateContainerEnvironment(input);
    expect(env).toMatchObject({ APP_ORIGIN: origin, OIDC_ISSUER_URL: issuer, OIDC_AUDIENCE: "ido-app-api", AI_ENGINE_ENABLED: "false",
      PAYMENT_QUERY_INLINE_WORKER: "false", REFUND_COMMAND_INLINE_WORKER: "false" });
    expect(env.OIDC_JWKS_URL).toBe(`http://identity:8080/mobile-candidate/auth/realms/ido-candidate-${id}/protocol/openid-connect/certs`);
    expect(new URL(env.DATABASE_URL!).host).toBe("app-db:5432");
    for (const invalid of [{ ...input, issuer: issuer.replace(id, "f".repeat(32)) }, { ...input, tlsOrigin: "https://remote.invalid" },
      { ...input, issuer: issuer.replace("https:", "http:") }]) expect(() => candidateContainerEnvironment(invalid)).toThrow();
  });
  it("keeps login form credentials within this exact HTTPS origin and realm", () => {
    expect(assertLocalKeycloakUrl(issuer + "/login-actions/authenticate?session_code=opaque", issuer)).toContain(issuer);
    for (const invalid of [issuer.replace("https:", "http:") + "/login", issuer.replace(id, "b".repeat(32)) + "/login", issuer + "/../../master/login"])
      expect(() => assertLocalKeycloakUrl(invalid, issuer)).toThrow();
  });
});
describe("bounded local test transport", () => {
  it.each(["https://remote.invalid/", "http://localhost:1234/", "https://user:secret@127.0.0.1:1234/", "file:///tmp/input"])("refuses other transport targets: %s", url => {
    expect(() => readCandidateHttp(url)).toThrow("CANDIDATE_TRANSPORT_URL_INVALID");
  });
  it("rejects oversized writes before making any request", () => {
    expect(() => readCandidateHttp("http://127.0.0.1:1234/", { body: Buffer.alloc(1_048_577) })).toThrow("CANDIDATE_TRANSPORT_BODY_LIMIT");
  });
  it("never follows redirects and bounds real response bytes", async () => {
    const server = createServer((request, response) => {
      if (request.url === "/large") { response.end(Buffer.alloc(1_048_577)); return; }
      response.writeHead(302, { location: "https://unapproved.invalid/" }); response.end("local");
    });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    const address = server.address(); if (!address || typeof address === "string") throw Error("TEST_BINDING_INVALID");
    try {
      const response = await readCandidateHttp(`http://127.0.0.1:${address.port}/redirect`);
      expect(response.status).toBe(302); expect(response.body.toString()).toBe("local");
      await expect(readCandidateHttp(`http://127.0.0.1:${address.port}/large`)).rejects.toThrow("CANDIDATE_TRANSPORT_BODY_LIMIT");
    } finally { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); }
  });
  it("restricts the explicit-certificate fetch adapter to one HTTPS origin and manual redirects", async () => {
    const request = candidateTlsFetch(origin, "unused-rejected-before-network");
    await expect(request(origin.replace("https:", "http:") + "/")).rejects.toThrow("CANDIDATE_TLS_REQUEST_INVALID");
    await expect(request(origin + "/", { redirect: "follow" })).rejects.toThrow("CANDIDATE_TLS_REQUEST_INVALID");
    await expect(request(origin + "/", { body: new Blob(["unsupported"]) })).rejects.toThrow("CANDIDATE_TLS_REQUEST_INVALID");
  });
});
