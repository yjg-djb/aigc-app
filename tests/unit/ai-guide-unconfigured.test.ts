import { describe, expect, it, vi } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createProviderAiEngine } from "../../server/engines/provider-ai-engine.ts";
import { createAiGenerationService } from "../../server/orchestration/ai-generation-service.ts";
import { createMemoryAiGenerationRepository } from "../../server/storage/memory/ai-generation-repository.ts";

const owner: IdentityPrincipal = {
  accountId: "a1000000-0000-4000-8000-000000000001",
  subject: "guide-owner", issuer: "https://identity.test", email: "owner@example.test",
  displayName: "合成测试用户", avatarUrl: null, role: "consumer",
  assuranceLevel: "aal1", authenticationMethods: [],
};
const other: IdentityPrincipal = { ...owner, accountId: "a2000000-0000-4000-8000-000000000002", subject: "other-owner" };
const key = "a3930000-0000-4000-8000-000000000003";
const input = {
  templateId: "guide-fixture", title: "纪念吊坠", productType: "首饰", source: "recommended",
  prompt: "保留结构并使用银蓝色材质表达纪念主题", attributes: {}, history: [], idempotency_key: key,
};

function harness(allowDemo: boolean, textApiKey?: string, imageApiKey?: string) {
  const fetch = vi.fn(async (): Promise<Response> => { throw new Error("Unexpected external request"); });
  const resolveHostname = vi.fn(async () => ["8.8.8.8"]);
  const engine = createProviderAiEngine({
    imageProvider: "doubao", imageModel: "synthetic-image-v1", imageApiKey,
    textModel: "synthetic-text-v1", textApiKey, timeoutMs: 1_000, allowDemo,
  }, { fetch, resolveHostname });
  return { engine, fetch, resolveHostname };
}

describe("unconfigured guide production boundary", () => {
  it.each([undefined, "", "   "])("rejects missing text configuration %j even when image AI is configured", async textKey => {
    const { engine, fetch, resolveHostname } = harness(false, textKey, "synthetic-image-key");
    expect(engine.configured).toBe(true);
    expect(engine).toMatchObject({ guideConfigured: false, guideProvider: "unconfigured", guideModel: "unconfigured" });
    await expect(engine.guide(input)).rejects.toMatchObject({ statusCode: 503, code: "AI_GUIDE_NOT_CONFIGURED" });
    expect(fetch).not.toHaveBeenCalled();
    expect(resolveHostname).not.toHaveBeenCalled();
  });

  it("retains labelled deterministic guidance only with explicit demo permission", async () => {
    const { engine, fetch } = harness(true);
    expect(engine).toMatchObject({ guideConfigured: false, guideProvider: "demo", guideModel: "demo-fallback" });
    await expect(engine.guide(input)).resolves.toMatchObject({ mode: "demo", status: "ready_to_generate" });
    await expect(engine.guide({ ...input, prompt: "吊坠" })).resolves.toMatchObject({ mode: "demo", status: "needs_clarification" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never falls back after a configured provider fails, even when demo is allowed", async () => {
    const { engine, fetch } = harness(true, "synthetic-text-key");
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "synthetic failure" } }), { status: 503 }));
    await expect(engine.guide(input)).rejects.toMatchObject({ statusCode: 503, code: "AI_PROVIDER_FAILED" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("records a terminal uninvoked failure; same-key retry and owned GET cannot manufacture success", async () => {
    const { engine, fetch } = harness(false);
    const repository = createMemoryAiGenerationRepository();
    const service = createAiGenerationService(repository, engine);
    await expect(service.guide(owner, input)).rejects.toMatchObject({ statusCode: 503, code: "AI_GUIDE_NOT_CONFIGURED" });
    await expect(repository.getGuide(owner.accountId, key)).resolves.toMatchObject({
      status: "failed", provider: "unconfigured", model: "unconfigured", providerInvoked: false,
      result: null, failureCode: "AI_GUIDE_NOT_CONFIGURED",
    });
    await expect(service.guide(owner, input)).rejects.toMatchObject({ code: "AI_GUIDE_PREVIOUSLY_FAILED" });
    await expect(service.guideResult(owner, key)).rejects.toMatchObject({ code: "AI_GUIDE_PREVIOUSLY_FAILED" });
    await expect(service.guideResult(other, key)).rejects.toMatchObject({ code: "AI_GUIDE_NOT_FOUND" });
    await expect(service.guide(owner, { ...input, prompt: "另一个明确设计要求" })).rejects.toMatchObject({ code: "AI_GUIDE_IDEMPOTENCY_CONFLICT" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not revive a failed key when the provider becomes configured", async () => {
    const unavailable = harness(false);
    const repository = createMemoryAiGenerationRepository();
    await expect(createAiGenerationService(repository, unavailable.engine).guide(owner, input)).rejects.toMatchObject({ code: "AI_GUIDE_NOT_CONFIGURED" });
    const configured = harness(false, "synthetic-text-key");
    const service = createAiGenerationService(repository, configured.engine);
    await expect(service.guide(owner, input)).rejects.toMatchObject({ code: "AI_GUIDE_PREVIOUSLY_FAILED" });
    expect(configured.fetch).not.toHaveBeenCalled();
  });

  it("rejects a stored demo replay and exact GET after leaving demo without rewriting historical evidence", async () => {
    const repository = createMemoryAiGenerationRepository();
    const demo = harness(true);
    await expect(createAiGenerationService(repository, demo.engine).guide(owner, input)).resolves.toMatchObject({ item: { mode: "demo" } });
    const historical = await repository.getGuide(owner.accountId, key);
    for (const configuredTextKey of [undefined, "synthetic-text-key"]) {
      const production = harness(false, configuredTextKey);
      const service = createAiGenerationService(repository, production.engine);
      await expect(service.guide(owner, input)).rejects.toMatchObject({ statusCode: 503, code: "AI_GUIDE_DEMO_DISABLED" });
      await expect(service.guideResult(owner, key)).rejects.toMatchObject({ code: "AI_GUIDE_DEMO_DISABLED" });
      await expect(service.guideResult(other, key)).rejects.toMatchObject({ code: "AI_GUIDE_NOT_FOUND" });
      expect(production.fetch).not.toHaveBeenCalled();
    }
    await expect(repository.getGuide(owner.accountId, key)).resolves.toEqual(historical);
    await expect(createAiGenerationService(repository, demo.engine).guide(owner, input)).resolves.toMatchObject({ replayed: true, item: { mode: "demo" } });
  });

  it("rejects a replacement engine's demo output unless it explicitly permits demo", async () => {
    const demo = harness(true);
    const repository = createMemoryAiGenerationRepository();
    const service = createAiGenerationService(repository, { ...demo.engine, guideDemoAllowed: undefined });
    await expect(service.guide(owner, input)).rejects.toMatchObject({ code: "AI_GUIDE_DEMO_DISABLED" });
    await expect(repository.getGuide(owner.accountId, key)).resolves.toMatchObject({ status: "failed", result: null, providerInvoked: false });
    expect(demo.fetch).not.toHaveBeenCalled();
  });
});
