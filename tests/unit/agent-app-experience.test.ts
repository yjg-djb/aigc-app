// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { createApiLifecycle } from "../../server/api/lifecycle.ts";
import type { ApiServerRuntime } from "../../server/api/server.ts";
import type { startConfiguredAgentAppHost } from "../../server/candidates/agent-app-resources.ts";
import { isManagedAgentPath, isAnonymousDesignerTemplateRead } from "../../server/api/agent-app-routing.ts";
import { startAgentAppExperience } from "../../server/candidates/agent-app-experience-entry.mjs";
import { loadAgentAppMediaConfiguration } from "../../server/candidates/agent-app-media-configuration.ts";
import { agentApiFixtureEnvironment } from "../fixtures/agent-app-api.ts";

afterEach(() => vi.unstubAllEnvs());
it.each(["agent-tasks", "system-models", "agent-media", "private-results", "display-results", "designer", "designer-reference"])("mounts only the %s family including query strings", family => {
  expect(isManagedAgentPath(`/api/ai/${family}`)).toBe(true);
  expect(isManagedAgentPath(`/api/ai/${family}/content?access_token=synthetic`)).toBe(true);
  expect(isManagedAgentPath(`/api/ai/${family}-unrelated`)).toBe(false);
});
it.each([undefined, "/api/account", "/api/creations", "/api/ai/generations", "/api/ai/agent-tasks/../generations",
  "/api/ai/agent-tasks/%2e%2e/generations", "/api/ai/agent-tasks//creative", "/api/ai/agent-tasks\\creative"])("leaves unrelated or noncanonical path %s outside the mount", path => {
  expect(isManagedAgentPath(path)).toBe(false);
});
function environment() {
  const value = agentApiFixtureEnvironment("postgresql://synthetic:only@127.0.0.1:5432/fixture", "https://identity.synthetic.invalid");
  for (const [key, item] of Object.entries(value)) if (item !== undefined) vi.stubEnv(key, item);
  return value;
}
type Host = Awaited<ReturnType<typeof startConfiguredAgentAppHost>>;
function hostFixture() {
  const state: ReturnType<Host["snapshot"]> = { ok: true, status: "ready", schema: "0116_oss_private_storage_candidate",
    worker: { running: false, lastSuccessAt: 1, failed: false, stale: false } };
  return {
    address: { address: "127.0.0.1", family: "IPv4", port: 0 },
    handleRequest: vi.fn<Host["handleRequest"]>(async () => {}),
    snapshot: vi.fn<Host["snapshot"]>(() => state),
    shutdown: vi.fn<Host["shutdown"]>(async () => {}),
    readiness: vi.fn<Host["readiness"]>(async () => ({ ok: true, status: "ready", details: { schema: state.schema, worker: state.worker } })),
    assertCompanionEnvironment: vi.fn<Host["assertCompanionEnvironment"]>(),
  } satisfies Host;
}
function apiFixture() {
  const server = createServer(); // Intentionally unbound: these tests exercise composition, not HTTP.
  return { server, lifecycle: createApiLifecycle(server, { info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
    start: vi.fn<ApiServerRuntime["start"]>(async () => {}),
    shutdown: vi.fn<ApiServerRuntime["shutdown"]>(async () => {}),
  } satisfies ApiServerRuntime;
}
it.each([false, true])("assembles the same DB and identity, loopback Agent listener and managed API shutdown with held=%s", async held => {
  const env = environment(), agent = hostFixture();
  if (held) for (const [key, value] of Object.entries({ AGENT_APP_DESIGNER_ENABLED: "true", AGENT_APP_TRY_ON_ENABLED: "true", AGENT_APP_HELD_ADJUDICATION_ENABLED: "true", APP_SCHEMA_VERSION: "0120_agent_held_adjudication_candidate" })) vi.stubEnv(key, value);
  const api = apiFixture();
  const startHost = vi.fn<typeof startConfiguredAgentAppHost>(async () => agent), startServer = vi.fn(async () => api);
  const runtime = await startAgentAppExperience({ startHost, loadRuntime: async () => ({ startServer }) });
  expect(startHost).toHaveBeenCalledOnce();
  expect(startHost.mock.calls[0]?.[0].environment).toMatchObject({ DATABASE_URL: env.DATABASE_URL, OIDC_ISSUER_URL: env.OIDC_ISSUER_URL,
    API_HOST: "127.0.0.1", API_PORT: "0", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_ENGINE_ENABLED: "false" });
  expect(startServer).toHaveBeenCalledExactlyOnceWith({ agentAppCompanion: { submissionScope: "a".repeat(64) }, agentApp: agent, returnRuntime: true, manageSignals: false });
  await runtime.shutdown("test"); expect(api.shutdown).toHaveBeenCalledExactlyOnceWith("test");
});
it("shuts down the already-opened Agent if the ordinary API fails to start", async () => {
  environment(); const agent = hostFixture(), failure = Error("synthetic startup failure");
  await expect(startAgentAppExperience({ startHost: async () => agent, loadRuntime: async () => { throw failure; } })).rejects.toBe(failure);
  expect(agent.shutdown).toHaveBeenCalledExactlyOnceWith("app-api-startup-failure");
});
it("accepts the existing public candidate path for generated media URLs without accepting arbitrary paths", () => {
  const env = { AGENT_APP_MEDIA_MODE: "private-gateway", AGENT_APP_MEDIA_ORIGIN: "https://staging.fcztcx.com", AGENT_APP_MEDIA_TTL_MS: "300000" };
  expect(loadAgentAppMediaConfiguration({ ...env, AGENT_APP_MEDIA_PATH_PREFIX: "/mobile-candidate/app-api" })).toEqual({ origin: env.AGENT_APP_MEDIA_ORIGIN, pathPrefix: "/mobile-candidate/app-api", ttlMs: 300000 });
  for (const pathPrefix of ["/../private", "//elsewhere.invalid", "/mobile-candidate/app-api?access_token=synthetic"]) {
    expect(() => loadAgentAppMediaConfiguration({ ...env, AGENT_APP_MEDIA_PATH_PREFIX: pathPrefix })).toThrow();
  }
});

it.each(["", "?mode=recommended&q=%E9%A1%B9%E9%93%BE", "?q=necklace&after=cursor"])("allows only anonymous recommended template GET %s", query => {
  expect(isAnonymousDesignerTemplateRead({ method: "GET", url: "/api/ai/designer/sessions/templates" + query, headers: {} })).toBe(true);
});
it.each([
  ["POST", "/api/ai/designer/sessions/templates", {}], ["HEAD", "/api/ai/designer/sessions/templates", {}],
  ["GET", "/api/ai/designer/sessions/drafts", {}], ["GET", "/api/ai/designer/sessions/credits", {}],
  ["GET", "/api/ai/designer/sessions/templates?mode=saved", {}], ["GET", "/api/ai/designer/sessions/templates?mode=following", {}],
  ["GET", "/api/ai/designer/sessions/templates?mode=recommended&mode=saved", {}],
  ["GET", "/api/ai/designer/sessions/templates?accountId=foreign", {}],
  ["GET", "/api/ai/designer/sessions/templates", { authorization: "" }],
  ["GET", "/api/ai/designer/sessions/templates", { authorization: "Bearer invalid-token" }],
  ["GET", "/api/ai/designer/sessions/templates", { "x-ido-identity-scope": "store" }],
  ["GET", "/api/ai/designer/sessions/%74emplates", {}], ["GET", "/api/ai/designer/sessions/x/../templates", {}],
] as const)("keeps protected or ambiguous template input behind authentication: %s %s", (method, url, headers) => {
  expect(isAnonymousDesignerTemplateRead({ method, url, headers })).toBe(false);
});
