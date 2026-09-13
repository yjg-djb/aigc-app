// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { validateAgentAppApiEnvironment } from "../../server/candidates/agent-app-api-configuration.mjs";
import { startAgentAppApiCompanion } from "../../server/candidates/agent-app-api-entry.mjs";
import { agentApiFixtureEnvironment } from "../fixtures/agent-app-api.ts";
import { DESIGNER_APP_SCHEMA, HELD_APP_SCHEMA, TRY_ON_APP_SCHEMA } from "../../server/candidates/agent-app-migrations.ts";

const env = () => agentApiFixtureEnvironment("postgresql://synthetic:only@127.0.0.1:5432/fixture", "http://127.0.0.1:12345/issuer");
afterEach(() => vi.unstubAllEnvs());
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
  const startServer = vi.fn(async () => "fixture-runtime");
  expect(await startAgentAppApiCompanion({ loadRuntime: async () => ({ startServer }) })).toBe("fixture-runtime");
  expect(startServer).toHaveBeenCalledExactlyOnceWith({ agentAppCompanion: { submissionScope: "a".repeat(64) } });
});
