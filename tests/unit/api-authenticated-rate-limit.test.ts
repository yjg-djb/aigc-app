// @vitest-environment node
import { generateKeyPairSync, sign } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiServer, type ApiServerOptions, type ApiServerRuntime } from "../../server/api/server.ts";
import { createJsonLogger } from "../../server/api/observability.ts";
import { createRequestIdentityResolver } from "../../server/api/request-identity.ts";
import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";

const realms = ["consumer", "store", "platform"] as const;
type Realm = typeof realms[number];
const authorities = Object.fromEntries(realms.map(realm => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const issuer = `https://${realm}.identity.example.test`;
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "ES256", use: "sig" };
  const provider = createJwtIdentityProvider({ issuer, audience: "test-api",
    fetch: async () => new Response(JSON.stringify({ keys: [jwk] })) });
  return [realm, { privateKey, issuer, provider }];
})) as Record<Realm, { privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"]; issuer: string; provider: ReturnType<typeof createJwtIdentityProvider> }>;

function token(subject: string, realm: Realm = "consumer", version = 0, expired = false) {
  const authority = authorities[realm];
  const header = Buffer.from(JSON.stringify({ alg: "ES256", kid: "test-key", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify({ sub: subject, iss: authority.issuer, aud: "test-api",
    exp: Math.floor(Date.now() / 1_000) + (expired ? -3_600 : 600), jti: String(version) })).toString("base64url");
  const signature = sign("sha256", Buffer.from(`${header}.${body}`), { key: authority.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `Bearer ${header}.${body}.${signature}`;
}
function forged(subject: string) {
  const parts = token("attacker").split(".");
  parts[1] = Buffer.from(JSON.stringify({ sub: subject, iss: authorities.consumer.issuer, aud: "test-api", exp: Math.floor(Date.now() / 1_000) + 600 })).toString("base64url");
  return parts.join(".");
}
function send(response: ServerResponse, status: number, payload: unknown) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(payload));
}

describe("verified account rate limits through the HTTP runtime", () => {
  let runtime: ApiServerRuntime | undefined;
  afterEach(async () => { await runtime?.shutdown("test"); runtime = undefined; });
  async function start(limits: Partial<ApiServerOptions> = {}) {
    const authenticate = vi.fn(async (request: IncomingMessage) => {
      const scope = request.headers["x-ido-identity-scope"];
      const realm = scope === "store" || scope === "platform" ? scope : "consumer";
      return authorities[realm].provider.authenticate(request.headers.authorization);
    });
    const identities = createRequestIdentityResolver(authenticate);
    // A failed optional identity lookup must leave the route's authentication requirement intact.
    const options = {
      port: 0, rateLimitMax: 3, writeRateLimitMax: 2, accountRateLimitMax: 2,
      accountWriteRateLimitMax: 1, addressRateLimitCeiling: 100, shutdownTimeoutMs: 1_000,
      logger: createJsonLogger("rate-limit-test", { info() {}, warn() {}, error() {} }),
      hooks: {
        initializeRequestContext: () => ({ traceId: "test" }), send,
        sendError(response: ServerResponse, error: unknown) {
          const failure = error as { statusCode?: number; code?: string };
          send(response, failure.statusCode ?? 500, { code: failure.code });
        },
      },
      resolveRateLimitIdentity: identities.resolveRateLimitIdentity,
      async dispatch(request: IncomingMessage, response: ServerResponse) {
        if (request.url?.startsWith("/private")) await identities.authenticate(request);
        send(response, 200, { ok: true });
      },
      ...limits,
    };
    runtime = createApiServer(options);
    await runtime.start();
    const address = runtime.server.address();
    if (!address || typeof address === "string") throw new Error("missing local test listener");
    return { authenticate, request: (authorization?: string, path = "/private", method = "GET", realm: Realm = "consumer") =>
      fetch(`http://127.0.0.1:${address.port}${path}`, { method, headers: {
        ...(authorization ? { authorization } : {}), "x-ido-identity-scope": realm,
      } }) };
  }

  it("rejects forged victim subjects without consuming the victim's allowance", async () => {
    const { request, authenticate } = await start();
    expect((await request(forged("victim"))).status).toBe(401);
    expect((await request(forged("victim"))).status).toBe(401);
    expect((await request(token("victim"))).status).toBe(200);
    expect((await request(token("victim", "consumer", 1))).status).toBe(200);
    expect((await request(token("victim", "consumer", 2))).status).toBe(429);
    expect(authenticate).toHaveBeenCalledTimes(5);
  });

  it("shares one account budget across refreshed tokens, while peers on the same Wi-Fi remain usable", async () => {
    const { request } = await start();
    expect((await request(token("alice"))).status).toBe(200);
    expect((await request(token("alice", "consumer", 1))).status).toBe(200);
    expect((await request(token("alice", "consumer", 2))).status).toBe(429);
    expect((await request(token("bob"))).status).toBe(200);
  });

  it("keeps independently verified consumer, store and platform subjects separate", async () => {
    const { request } = await start({ accountRateLimitMax: 1 });
    for (const realm of realms) expect((await request(token("same-subject", realm), "/private", "GET", realm)).status).toBe(200);
    for (const realm of realms) expect((await request(token("same-subject", realm), "/private", "GET", realm)).status).toBe(429);
  });

  it("applies the anonymous address budget to rotating forged subjects", async () => {
    const { request } = await start();
    for (let i = 0; i < 3; i++) expect((await request(forged(`fake-${i}`))).status).toBe(401);
    const limited = await request(forged("fake-4"));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await request(token("real-user"))).status).toBe(200);
  });

  it("does not turn public/login/callback routes into mandatory-authentication routes for expired tokens", async () => {
    const { request } = await start({ rateLimitMax: 10, writeRateLimitMax: 10 });
    const expired = token("alice", "consumer", 0, true);
    for (const path of ["/public", "/login/refresh", "/payment/callback"]) expect((await request(expired, path, "POST")).status).toBe(200);
    expect((await request(expired)).status).toBe(401);
    expect((await request(token("alice"))).status).toBe(200);
  });

  it("rejects an exhausted address before verification and preserves probe/preflight exemptions", async () => {
    const { request, authenticate } = await start({ addressRateLimitCeiling: 1 });
    expect((await request(token("alice"), "/public")).status).toBe(200);
    const verifiedCalls = authenticate.mock.calls.length;
    expect(verifiedCalls).toBe(1);
    expect((await request(token("bob"), "/public")).status).toBe(429);
    expect(authenticate).toHaveBeenCalledTimes(verifiedCalls);
    expect((await request(undefined, "/api/health")).status).toBe(200);
    expect((await request(undefined, "/api/health/ready")).status).toBe(200);
    expect((await request(undefined, "/private", "OPTIONS")).status).toBe(204);
  });

  it("retains per-account write limits without exhausting other signed-in accounts", async () => {
    const { request } = await start();
    expect((await request(token("alice"), "/private", "POST")).status).toBe(200);
    expect((await request(token("alice"), "/private", "POST")).status).toBe(429);
    expect((await request(token("bob"), "/private", "POST")).status).toBe(200);
  });
});
