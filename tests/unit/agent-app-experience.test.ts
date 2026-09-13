// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { isManagedAgentPath } from "../../server/api/agent-app-routing.ts";
import { startAgentAppExperience } from "../../server/candidates/agent-app-experience-entry.mjs";
import { loadAgentAppMediaConfiguration } from "../../server/candidates/agent-app-media-configuration.ts";
import { agentApiFixtureEnvironment } from "../fixtures/agent-app-api.ts";

afterEach(() => vi.unstubAllEnvs());
it.each(["agent-tasks", "system-models", "agent-media", "private-results", "display-results", "designer"])("mounts only the %s family including query strings", family => {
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
it.each([false, true])("assembles the same DB and identity, loopback Agent listener and managed API shutdown with held=%s", async held => {
  const env = environment(), agent = { handleRequest: vi.fn(), snapshot: vi.fn(() => ({ status: "ready" })), shutdown: vi.fn() };
  if (held) for (const [key, value] of Object.entries({ AGENT_APP_DESIGNER_ENABLED: "true", AGENT_APP_TRY_ON_ENABLED: "true", AGENT_APP_HELD_ADJUDICATION_ENABLED: "true", APP_SCHEMA_VERSION: "0120_agent_held_adjudication_candidate" })) vi.stubEnv(key, value);
  const api = { server: { address: () => ({ address: "127.0.0.1", port: 12345 }) }, shutdown: vi.fn() };
  const startHost = vi.fn(async () => agent), startServer = vi.fn(async () => api);
  const runtime = await startAgentAppExperience({ startHost, loadRuntime: async () => ({ startServer }) });
  expect(startHost.mock.calls[0]![0].environment).toMatchObject({ DATABASE_URL: env.DATABASE_URL, OIDC_ISSUER_URL: env.OIDC_ISSUER_URL,
    API_HOST: "127.0.0.1", API_PORT: "0", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_ENGINE_ENABLED: "false" });
  expect(startServer).toHaveBeenCalledExactlyOnceWith({ agentAppCompanion: { submissionScope: "a".repeat(64) }, agentApp: agent, returnRuntime: true, manageSignals: false });
  await runtime.shutdown("test"); expect(api.shutdown).toHaveBeenCalledExactlyOnceWith("test");
});
it("shuts down the already-opened Agent if the ordinary API fails to start", async () => {
  environment(); const shutdown = vi.fn(), failure = Error("synthetic startup failure");
  await expect(startAgentAppExperience({ startHost: async () => ({ shutdown }), loadRuntime: async () => { throw failure; } })).rejects.toBe(failure);
  expect(shutdown).toHaveBeenCalledExactlyOnceWith("app-api-startup-failure");
});
it("accepts the existing public candidate path for generated media URLs without accepting arbitrary paths", () => {
  const env = { AGENT_APP_MEDIA_MODE: "private-gateway", AGENT_APP_MEDIA_ORIGIN: "https://staging.fcztcx.com", AGENT_APP_MEDIA_TTL_MS: "300000" };
  expect(loadAgentAppMediaConfiguration({ ...env, AGENT_APP_MEDIA_PATH_PREFIX: "/mobile-candidate/app-api" })).toEqual({ origin: env.AGENT_APP_MEDIA_ORIGIN, pathPrefix: "/mobile-candidate/app-api", ttlMs: 300000 });
  for (const pathPrefix of ["/../private", "//elsewhere.invalid", "/mobile-candidate/app-api?access_token=synthetic"]) {
    expect(() => loadAgentAppMediaConfiguration({ ...env, AGENT_APP_MEDIA_PATH_PREFIX: pathPrefix })).toThrow();
  }
});
