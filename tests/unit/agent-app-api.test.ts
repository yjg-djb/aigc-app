// @vitest-environment node
import { createServer } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { validateAgentAppApiEnvironment } from "../../server/candidates/agent-app-api-configuration.mjs";
import { startAgentAppApiCompanion } from "../../server/candidates/agent-app-api-entry.mjs";
import { agentApiFixtureEnvironment } from "../fixtures/agent-app-api.ts";
import { DESIGNER_APP_SCHEMA, HELD_APP_SCHEMA, TRY_ON_APP_SCHEMA } from "../../server/candidates/agent-app-migrations.ts";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";
import { designerOrderApiCompanionEnvironment } from "../fixtures/designer-order-api-companion.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";

const env = () => agentApiFixtureEnvironment("postgresql://synthetic:only@127.0.0.1:5432/fixture", "http://127.0.0.1:12345/issuer");
afterEach(() => vi.unstubAllEnvs());
it("accepts only an explicitly selected complete order companion with identical DB and consumer identity", () => {
  const fixture = agentAppResourceFixture("postgresql://synthetic:only@127.0.0.1:5432/fixture");
  try {
    const input = designerOrderApiCompanionEnvironment(fixture.environment);
    expect(validateAgentAppApiEnvironment(input, undefined, { ...input })).toEqual({ submissionScope: "a".repeat(64) });
    for (const patch of [{ CANDIDATE_DESIGNER_ORDER_API_ENABLED: undefined }, { CANDIDATE_DESIGNER_ORDER_API_ENABLED: "true" },
      { CANDIDATE_DESIGNER_ORDER_HOST_PROFILE: undefined }, { DESIGNER_ORDERS_DATABASE_URL: "postgresql://synthetic:only@127.0.0.1:5432/other" },
      { OIDC_AUDIENCE: "other" }, { OIDC_ISSUER_URL: "https://other.invalid" }, { OIDC_JWKS_URL: "https://other.invalid/jwks" },
      { API_HOST: "0.0.0.0" }, { API_PORT: "65536" }, { ALIPAY_SERVER_CONFIG_PATH: "synthetic.json" }]) expect(() => validateAgentAppApiEnvironment({ ...input, ...patch })).toThrow();
    for (const patch of [{ DESIGNER_ORDERS_S3_SECRET_ACCESS_KEY: "changed" }, { DESIGNER_ORDERS_UNEXPECTED: "changed" },
      { AGENT_APP_S3_SECRET_ACCESS_KEY: "changed" }, { AGENT_APP_UNEXPECTED: "changed" }, { CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED: "local-acceptance-only" }]) {
      expect(() => validateAgentAppApiEnvironment({ ...input, ...patch }, undefined, input)).toThrow();
      expect(() => validateAgentAppApiEnvironment(input, undefined, { ...input, ...patch })).toThrow();
    }
  } finally { fixture.close(); }
});
it.each(["true", "designer-orders-0138", "designer-orders-0138 "])("rejects unsupported profile %s before loading the API runtime", async profile => {
  const input = { ...env(), ...designerOrderHostProfileEnvironment(), CANDIDATE_DESIGNER_ORDER_HOST_PROFILE: profile };
  for (const [key, value] of Object.entries(input)) if (value !== undefined) vi.stubEnv(key, value);
  const loadRuntime = vi.fn(async () => { throw Error("must not load"); });
  await expect(startAgentAppApiCompanion({ loadRuntime })).rejects.toMatchObject({ code: "AGENT_APP_API_CONFIGURATION_INVALID" });
  expect(loadRuntime).not.toHaveBeenCalled();
});
it.each(["CANDIDATE_DESIGNER_ORDER_HOST_PROFILE", "CANDIDATE_DESIGNER_ORDERS_ENABLED", "DESIGNER_ORDERS_STORAGE_IDENTITY", "AGENT_APP_STORAGE_IDENTITY"])("rejects captured order configuration drift in %s", key => {
  const input = env();
  const value = key === "CANDIDATE_DESIGNER_ORDER_HOST_PROFILE" ? "disabled" : "changed";
  expect(() => validateAgentAppApiEnvironment({ ...input, [key]: value }, undefined, input)).toThrow();
  expect(() => validateAgentAppApiEnvironment(input, undefined, { ...input, [key]: value })).toThrow();
});
it("accepts held settlement schema only with captured explicit flags and rejects baseline drift", () => {
  const input = { ...env(), APP_SCHEMA_VERSION: HELD_APP_SCHEMA, AGENT_APP_DESIGNER_ENABLED: "true", AGENT_APP_TRY_ON_ENABLED: "true", AGENT_APP_HELD_ADJUDICATION_ENABLED: "true" };
  expect(validateAgentAppApiEnvironment(input, undefined, { ...input })).toEqual({ submissionScope: "a".repeat(64) });
  for (const patch of [{ AGENT_APP_HELD_ADJUDICATION_ENABLED: undefined }, { AGENT_APP_HELD_ADJUDICATION_ENABLED: "yes" }, { AGENT_APP_TRY_ON_ENABLED: "false" }, { AGENT_APP_DESIGNER_ENABLED: "false" }, { APP_SCHEMA_VERSION: TRY_ON_APP_SCHEMA }]) {
    expect(() => validateAgentAppApiEnvironment({ ...input, ...patch })).toThrow();
  }
  expect(() => validateAgentAppApiEnvironment(input, undefined, { ...input, AGENT_APP_HELD_ADJUDICATION_ENABLED: "false" })).toThrow();
});
it("accepts only explicit companion configuration and returns the public scope", () => {
  expect(validateAgentAppApiEnvironment(env())).toEqual({ submissionScope: "a".repeat(64) });
});
it("accepts the designer ledger only with the same explicitly captured enable flag",()=>{
  const input={...env(),AGENT_APP_DESIGNER_ENABLED:"true",APP_SCHEMA_VERSION:DESIGNER_APP_SCHEMA};
  expect(validateAgentAppApiEnvironment(input,undefined,{...input})).toEqual({submissionScope:"a".repeat(64)});
  expect(()=>validateAgentAppApiEnvironment({...input,AGENT_APP_DESIGNER_ENABLED:"false"})).toThrow();
  expect(()=>validateAgentAppApiEnvironment({...input,AGENT_APP_DESIGNER_ENABLED:"yes"})).toThrow();
  expect(()=>validateAgentAppApiEnvironment(input,undefined,{...input,AGENT_APP_DESIGNER_ENABLED:"false"})).toThrow();
});
it.each(["APP_RUNTIME_MODE", "SKIP_LOCAL_ENV_FILE", "CANDIDATE_AGENT_APP_API_ENABLED", "APP_SCHEMA_VERSION",
  "AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED", "AI_ENGINE_ENABLED", "AI_INLINE_WORKER", "OBSERVABILITY_INLINE_WORKER",
  "PAYMENT_QUERY_INLINE_WORKER", "REFUND_COMMAND_INLINE_WORKER", "CANDIDATE_PRIVATE_OPERATIONS_SCOPE", "DATABASE_URL",
  "OIDC_ISSUER_URL", "OIDC_AUDIENCE", "OIDC_JWKS_URL"])("refuses absent %s without emitting configuration values", key => {
  const value = env(); delete value[key];
  expect(() => validateAgentAppApiEnvironment(value)).toThrow("Agent App companion configuration is invalid.");
});
it("rejects changed captured configuration, credentials in identity URLs and unrecognized requested fields", () => {
  const value = env();
  expect(() => validateAgentAppApiEnvironment(value, undefined, { ...value, OIDC_AUDIENCE: "changed" })).toThrow();
  expect(() => validateAgentAppApiEnvironment({ ...value, OIDC_JWKS_URL: "https://private:secret@example.invalid/jwks" })).toThrow();
  expect(() => validateAgentAppApiEnvironment(value, { submissionScope: "a".repeat(64), autoMigrate: true })).toThrow();
});
it("passes explicit companion options to the existing ordinary API runtime", async () => {
  for (const [key, value] of Object.entries(env())) if (value !== undefined) vi.stubEnv(key, value);
  const server = createServer(); // Unbound: this configuration test opens no listener.
  const startServer = vi.fn(async () => server);
  expect(await startAgentAppApiCompanion({ loadRuntime: async () => ({ startServer }) })).toBe(server);
  expect(startServer).toHaveBeenCalledExactlyOnceWith({ agentAppCompanion: { submissionScope: "a".repeat(64) } });
});
