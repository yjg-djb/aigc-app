// @vitest-environment node
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadAgentAppHostConfiguration } from "../../server/candidates/agent-app-configuration.ts";
import { loadAgentAppResourceConfiguration } from "../../server/candidates/agent-app-resource-configuration.ts";
import { createAgentAppResourceFactory } from "../../server/candidates/agent-app-resources.ts";
import { TRY_ON_APP_SCHEMA } from "../../server/candidates/agent-app-migrations.ts";
import { personPhotoHash } from "../../server/context/try-on-person-media.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { safetyEnvironment, safetyPng } from "../fixtures/agent-safety-review.ts";
import type { TestFetch } from "../fixtures/fetch.ts";

const fixture = agentAppResourceFixture("postgresql://synthetic:offline-only@127.0.0.1:1/unused");
afterAll(() => fixture.close());
const feature = { AGENT_APP_PERSON_PHOTO_IMAGE_VALIDATION: "agent", AGENT_APP_TRY_ON_ENABLED: "true", AGENT_APP_DESIGNER_ENABLED: "true", AGENT_APP_MEDIA_MODE: "private-gateway",
  AGENT_APP_REVIEW_MODE: "tencent-ims", AGENT_APP_TRY_ON_CATALOG_ORIGINS: '["https://media.synthetic.invalid"]' };
const environment = { ...fixture.environment, ...safetyEnvironment(), ...feature,
  AGENT_APP_MEDIA_ORIGIN: "https://media.synthetic.invalid", AGENT_APP_MEDIA_TTL_MS: "300000",
  AGENT_APP_DESIGNER_GENERATION_ENABLED: "true", AGENT_APP_DESIGNER_API_KEY: "synthetic-only", AGENT_APP_DESIGNER_MODEL: "synthetic-text",
  AGENT_APP_DESIGNER_ALLOWANCE_ID: "synthetic-ten", AGENT_APP_DESIGNER_MAX_CALLS: "10", AGENT_APP_DESIGNER_DAILY_USER_LIMIT: "10",
  AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT: "2099-01-01T00:00:00Z" };
const input = loadAgentAppResourceConfiguration(environment);
const price = { provider: "synthetic", model: "synthetic", credits: 1, priceVersion: "test-v1", dispatchTtlSeconds: 300, undeliveredPolicy: "hold_for_review_v1" as const };
const host = loadAgentAppHostConfiguration({ ...agentAppHostEnvironment({ creative: { ...price, scopeHash: input.creative.scopeHash },
  display: { ...price, scopeHash: input.display.scopeHash } }), ...feature, APP_SCHEMA_VERSION: TRY_ON_APP_SCHEMA, AGENT_APP_WORKER_STALE_MS: "120000" });
const receipt = { policy: "decoded-still-v1", sha256: personPhotoHash(safetyPng), byteLength: safetyPng.length, contentType: "image/png", width: 2, height: 2, frames: 1 };

async function resources(fetcher: TestFetch, env: Record<string, string | undefined> = environment) {
  const review = vi.fn<TestFetch>(async () => { throw Error("MODERATION_MUST_NOT_RUN_DURING_IMAGE_PREFLIGHT"); });
  const resource = await createAgentAppResourceFactory({ environment: env as typeof environment, services: {}, transports: { ...fixture.transports, agent: fetcher, review } })(host);
  const query = vi.spyOn(resource.database, "query").mockRejectedValue(Error("UNEXPECTED_PREFLIGHT_QUERY"));
  // Mirror only the three existing read-only preflights. Unknown queries continue to fail.
  query.mockResolvedValueOnce({ rows: [{ present: false }], rowCount: 1 });
  query.mockResolvedValueOnce({ rows: [{ accepted: 1 }], rowCount: 1 });
  query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
  return { resource, query, review };
}

describe("personal photo decoder resource capability", () => {
  it("does not call the agent validation endpoint unless the deployment enables it, and refuses unknown modes", async () => {
    const fetcher = vi.fn<TestFetch>(async () => Response.json(receipt));
    const { AGENT_APP_PERSON_PHOTO_IMAGE_VALIDATION: _mode, ...disabled } = environment; void _mode;
    const h = await resources(fetcher, disabled);
    try { await h.resource.preflight(new AbortController().signal).catch(() => undefined); expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/media/image-validation"))).toBe(false); }
    finally { await h.resource.close?.(); }
    await expect(resources(fetcher, { ...environment, AGENT_APP_PERSON_PHOTO_IMAGE_VALIDATION: "on" })).rejects.toMatchObject({ code: "AI_AGENT_APP_IMAGE_VALIDATION_MODE_INVALID" });
  });
  it("uses the captured creative endpoint/token and agent transport for a real 2 by 2 PNG preflight", async () => {
    const fetcher = vi.fn<TestFetch>(async () => Response.json(receipt)), h = await resources(fetcher);
    try {
      await h.resource.preflight(new AbortController().signal);
      expect(h.resource.tryOn?.personal.upload).toBeTypeOf("function"); expect(fetcher).toHaveBeenCalledOnce();
      const [url, options] = fetcher.mock.calls[0]!;
      expect(String(url)).toBe(`${input.creative.baseUrl}/media/image-validation`);
      const headers = new Headers(options?.headers);
      expect(headers.get("authorization")).toBe(`Bearer ${input.creative.token}`);
      expect(headers.get("content-type")).toBe("image/png"); expect(headers.get("content-length")).toBe("73");
      expect(headers.get("x-content-sha256")).toBe(personPhotoHash(safetyPng));
      expect(options?.body).toEqual(new Uint8Array(safetyPng)); expect(options?.method).toBe("POST"); expect(options?.redirect).toBe("error");
      expect(h.query.mock.calls).toHaveLength(3);
      expect(h.query.mock.calls[0]).toEqual(["select to_regnamespace('company_asset_lifecycle') is not null present"]);
      expect(h.query.mock.calls[1]?.[0]).toContain("purpose='probe'");
      expect(h.query.mock.calls[2]?.[0]).toContain("ai_agent_media_grants");
      expect(h.review).not.toHaveBeenCalled();
    } finally { await h.resource.close(); }
  });
  it.each(["missing endpoint", "incomplete receipt", "wrong dimensions"])("fails startup preflight closed on %s without moderation or a fallback transport", async failure => {
    const fetcher = vi.fn<TestFetch>(async () => failure === "missing endpoint" ? Response.json({ detail: "not found" }, { status: 404 })
      : Response.json(failure === "incomplete receipt" ? { policy: "decoded-still-v1" } : { ...receipt, width: 1 }));
    const h = await resources(fetcher);
    try {
      await expect(h.resource.preflight(new AbortController().signal)).rejects.toMatchObject({ code: "AI_AGENT_APP_HOST_PREFLIGHT_REQUIRED", statusCode: 503 });
      expect(fetcher).toHaveBeenCalledOnce(); expect(h.review).not.toHaveBeenCalled(); expect(h.query.mock.calls).toHaveLength(3);
    } finally { await h.resource.close(); }
  });
});
