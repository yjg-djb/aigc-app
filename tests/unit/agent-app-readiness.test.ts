// @vitest-environment node
import { afterAll, expect, it, vi } from "vitest";
import { inspectAgentAppConfiguration } from "../../server/candidates/agent-app-readiness.ts";
import { agentApiFixtureEnvironment } from "../fixtures/agent-app-api.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";
import { loadAgentAppResourceConfiguration } from "../../server/candidates/agent-app-resource-configuration.ts";
import { safetyEnvironment } from "../fixtures/agent-safety-review.ts";

const fixture = agentAppResourceFixture("postgresql://synthetic:DO_NOT_LEAK@127.0.0.1:1/unused");
afterAll(() => fixture.close());
it("reports missing configuration without exposing values or contacting a service", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch");
  try {
    const report = await inspectAgentAppConfiguration({ DATABASE_URL: "DO_NOT_LEAK", OIDC_ISSUER_URL: "DO_NOT_LEAK" }, true);
    expect(report).toMatchObject({ ready: false, resourcesInspected: false, listenersStarted: false, workersStarted: false });
    expect(report.issues).toContainEqual({ component: "database", code: "CONFIGURATION_REQUIRED" });
    expect(JSON.stringify(report)).not.toContain("DO_NOT_LEAK"); expect(fetcher).not.toHaveBeenCalled();
  } finally { fetcher.mockRestore(); }
});
it("distinguishes complete environment from actual resource acceptance and does not open PostgreSQL", async () => {
  const resource = loadAgentAppResourceConfiguration(fixture.environment);
  const policy = { provider: "synthetic", model: "synthetic", credits: 1, priceVersion: "synthetic-v1", dispatchTtlSeconds: 300, undeliveredPolicy: "hold_for_review_v1" as const };
  const environment = { ...agentApiFixtureEnvironment(resource.databaseUrl, resource.identity.issuer), ...fixture.environment,
    ...agentAppHostEnvironment({ creative: { ...policy, scopeHash: resource.creative.scopeHash }, display: { ...policy, scopeHash: resource.display.scopeHash } }),
    ...safetyEnvironment(), AGENT_APP_MEDIA_MODE: "private-gateway", AGENT_APP_MEDIA_ORIGIN: "https://media.synthetic.invalid", AGENT_APP_MEDIA_TTL_MS: "300000" };
  expect(await inspectAgentAppConfiguration(environment)).toEqual({ ready: true, resourcesInspected: false, listenersStarted: false, workersStarted: false, issues: [] });
});
