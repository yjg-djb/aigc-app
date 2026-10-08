// @vitest-environment node
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadTryOnConfiguration } from "../../server/candidates/try-on-configuration.ts";
import { loadAgentAppHostConfiguration } from "../../server/candidates/agent-app-configuration.ts";
import { validateAgentAppApiEnvironment } from "../../server/candidates/agent-app-api-configuration.mjs";
import { createAgentAppResourceFactory, diagnoseAgentAppResourceFactory } from "../../server/candidates/agent-app-resources.ts";
import { TRY_ON_APP_SCHEMA } from "../../server/candidates/agent-app-migrations.ts";
import { agentApiFixtureEnvironment } from "../fixtures/agent-app-api.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";
import { loadAgentAppResourceConfiguration } from "../../server/candidates/agent-app-resource-configuration.ts";
import { safetyEnvironment } from "../fixtures/agent-safety-review.ts";

const feature = { AGENT_APP_TRY_ON_ENABLED: "true", AGENT_APP_DESIGNER_ENABLED: "true", AGENT_APP_MEDIA_MODE: "private-gateway",
  AGENT_APP_REVIEW_MODE: "tencent-ims", AGENT_APP_TRY_ON_CATALOG_ORIGINS: '["https://media.synthetic.invalid"]' };
const fixture = agentAppResourceFixture("postgresql://synthetic:offline-only@127.0.0.1:1/unused");
afterAll(() => fixture.close());
describe("try-on candidate resource activation", () => {
  it("requires private media and review, accepts an explicit empty catalog scope, and refuses untrusted URLs", () => {
    expect(loadTryOnConfiguration({})).toBeUndefined();
    expect(loadTryOnConfiguration({ ...feature, AGENT_APP_TRY_ON_CATALOG_ORIGINS: "[]" })?.catalogOrigins).toEqual([]);
    for (const patch of [{ AGENT_APP_TRY_ON_ENABLED: "yes" }, { AGENT_APP_DESIGNER_ENABLED: "false" },
      { AGENT_APP_MEDIA_MODE: undefined }, { AGENT_APP_REVIEW_MODE: undefined }, { AGENT_APP_TRY_ON_CATALOG_ORIGINS: undefined },
      ...["http://private.invalid", "https://user:secret@private.invalid", "https://private.invalid/path", "https://private.invalid/?secret=value"].map(origin => ({ AGENT_APP_TRY_ON_CATALOG_ORIGINS: JSON.stringify([origin]) }))]) {
      expect(() => loadTryOnConfiguration({ ...feature, ...patch })).toThrow();
    }
  });
  it("binds both host and companion to complete119 and prevents a captured flag changing", () => {
    const price = { scopeHash: "a".repeat(64), provider: "synthetic", model: "synthetic", credits: 1, priceVersion: "test-v1",
      dispatchTtlSeconds: 300, undeliveredPolicy: "hold_for_review_v1" as const };
    const host = { ...agentAppHostEnvironment({ creative: price, display: price }), ...feature, APP_SCHEMA_VERSION: TRY_ON_APP_SCHEMA, AGENT_APP_WORKER_STALE_MS: "120000" };
    expect(loadAgentAppHostConfiguration(host).tryOnEnabled).toBe(true);
    const companion = { ...agentApiFixtureEnvironment("postgresql://synthetic:offline@127.0.0.1:1/unused", "http://127.0.0.1:1/issuer"), ...feature, APP_SCHEMA_VERSION: TRY_ON_APP_SCHEMA };
    expect(validateAgentAppApiEnvironment(companion)).toEqual({ submissionScope: "a".repeat(64) });
    for (const schema of ["0117_designer_session_candidate", "0118_personal_try_on_media_candidate"]) {
      expect(() => loadAgentAppHostConfiguration({ ...host, APP_SCHEMA_VERSION: schema })).toThrow();
      expect(() => validateAgentAppApiEnvironment({ ...companion, APP_SCHEMA_VERSION: schema })).toThrow();
    }
    expect(() => validateAgentAppApiEnvironment(companion, undefined, { ...companion, AGENT_APP_TRY_ON_ENABLED: "false" })).toThrow();
  });
  it("constructs actual source, personal and same-origin grant services together without model or database calls", async () => {
    const environment = { ...fixture.environment, ...safetyEnvironment(), ...feature,
      AGENT_APP_MEDIA_ORIGIN: "https://media.synthetic.invalid", AGENT_APP_MEDIA_TTL_MS: "300000",
      AGENT_APP_DESIGNER_GENERATION_ENABLED: "true", AGENT_APP_DESIGNER_API_KEY: "synthetic-only", AGENT_APP_DESIGNER_MODEL: "synthetic-text",
      AGENT_APP_DESIGNER_ALLOWANCE_ID: "synthetic-ten", AGENT_APP_DESIGNER_MAX_CALLS: "10", AGENT_APP_DESIGNER_DAILY_USER_LIMIT: "10",
      AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT: "2099-01-01T00:00:00Z" };
    expect(diagnoseAgentAppResourceFactory({ environment, services: {} })).toEqual({ ready: true, issues: [] });
    const input = loadAgentAppResourceConfiguration(environment);
    const price = { provider: "synthetic", model: "synthetic", credits: 1, priceVersion: "test-v1", dispatchTtlSeconds: 300, undeliveredPolicy: "hold_for_review_v1" as const };
    const host = loadAgentAppHostConfiguration({ ...agentAppHostEnvironment({ creative: { ...price, scopeHash: input.creative.scopeHash },
      display: { ...price, scopeHash: input.display.scopeHash } }), ...feature, APP_SCHEMA_VERSION: TRY_ON_APP_SCHEMA, AGENT_APP_WORKER_STALE_MS: "120000" });
    const resources = await createAgentAppResourceFactory({ environment, services: {}, transports: fixture.transports })(host);
    try {
      expect(resources.tryOn?.sources.list).toBeTypeOf("function");
      expect(resources.tryOn?.media.materialize).toBeTypeOf("function");
      expect(resources.tryOn?.sourceGrants.readGrant).toBeTypeOf("function");
      expect(resources.tryOn?.personal.cleanupNext).toBeTypeOf("function");
      expect(resources.pruneTryOnSourceGrants).toBeTypeOf("function");
      expect(resources.designer?.allowance.maximumCalls).toBe(10);
      const owner = "00000000-0000-4000-8000-000000000001", person = "00000000-0000-4000-8000-000000000002";
      const reference = { url: "https://media.synthetic.invalid/api/ai/try-on/person-media/content?access_token=synthetic",
        expiresAt: new Date(Date.now() + 60000).toISOString(), sha256: "a".repeat(64), contentType: "image/png" as const };
      const resolver = vi.spyOn(resources.tryOn!.media, "resolveModel").mockResolvedValueOnce(reference);
      expect(await resources.models.resolve(owner, person)).toEqual(reference);
      expect(resolver).toHaveBeenCalledWith(owner, person);
      resolver.mockRejectedValueOnce(Error("PHOTO_REVOKED"));
      await expect(resources.models.resolve(owner, person)).rejects.toThrow("PHOTO_REVOKED");
    } finally { await resources.close(); }
  });
});
