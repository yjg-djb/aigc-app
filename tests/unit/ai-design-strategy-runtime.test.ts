import { describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { AiProviderEngine } from "../../server/context/ai-generation.ts";
import { createProviderAiEngine } from "../../server/engines/provider-ai-engine.ts";
import { createAiGenerationService } from "../../server/orchestration/ai-generation-service.ts";
import { createMemoryAiGenerationRepository } from "../../server/storage/memory/ai-generation-repository.ts";

const principal: IdentityPrincipal = { accountId: "97000000-0000-4000-8000-000000000001", subject: "synthetic-design-owner", issuer: "https://identity.test", email: null, displayName: "合成账号", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
const other: IdentityPrincipal = { ...principal, accountId: "97000000-0000-4000-8000-000000000002", subject: "synthetic-other-owner" };
const createKey = "97000000-0000-4000-8000-000000000003";
const intentKey = "97000000-0000-4000-8000-000000000004";
const strategyKey = "97000000-0000-4000-8000-000000000005";
const generationKey = "97000000-0000-4000-8000-000000000006";
const createInput = { template: { title: "合成设计", productType: "首饰", prompt: "银蓝结构" }, idempotency_key: createKey };
const strategyInput = { expected_version: 2, idempotency_key: strategyKey };

function harness(designDemoAllowed?: boolean, configured = true) {
  const repository = createMemoryAiGenerationRepository();
  const generate = vi.fn<AiProviderEngine["generate"]>(async (_input, _kind, _user, id) => ({ imageUrl: `https://assets.test/${id}.webp`, provider: "synthetic", model: "synthetic", mode: "live" }));
  const guide = vi.fn(async () => { throw new Error("No guide call is allowed in these tests"); });
  const engine: AiProviderEngine = { configured, provider: "synthetic", model: "synthetic", designDemoAllowed, guideConfigured: true, generate, guide };
  const service = createAiGenerationService(repository, engine);
  return { repository, engine, service, generate, guide };
}
async function sessionWithIntent(h: ReturnType<typeof harness>) {
  const created = (await h.service.createDesignSession(principal, createInput)).item as Record<string, unknown>;
  const sessionId = String(created.sessionId);
  await h.service.analyzeIntent(principal, sessionId, { prompt: "纪念一次远行", expected_version: 1, idempotency_key: intentKey });
  return sessionId;
}

describe("design strategy runtime authority", () => {
  for (const configured of [false, true]) {
    for (const allowed of [undefined, false]) {
      it(`fails closed before a strategy write with image configured=${configured}, explicit demo=${allowed}`, async () => {
        const h = harness(allowed, configured), sessionId = await sessionWithIntent(h);
        const write = vi.spyOn(h.repository, "updateDesignStrategies");
        await expect(h.service.createStrategies(principal, sessionId, strategyInput)).rejects.toMatchObject({ statusCode: 503, code: "AI_DESIGN_STRATEGIES_NOT_CONFIGURED" });
        expect(write).not.toHaveBeenCalled(); expect(h.generate).not.toHaveBeenCalled(); expect(h.guide).not.toHaveBeenCalled();
        await expect(h.service.designSession(principal, sessionId)).resolves.toMatchObject({ version: 2, strategies: [], strategySource: "none", intentSource: "user_input" });
      });
    }
  }

  it("keeps an explicitly permitted static strategy demo even when image generation is configured", async () => {
    const h = harness(true), sessionId = await sessionWithIntent(h);
    const result = await h.service.createStrategies(principal, sessionId, strategyInput);
    expect(result).toMatchObject({ replayed: false, item: { mode: "demo", strategySource: "static_demo", templateMatch: null, version: 3 } });
    expect((result.item as Record<string, unknown>).strategies).toHaveLength(3);
    await expect(h.service.createStrategies(principal, sessionId, strategyInput)).resolves.toMatchObject({ replayed: true, item: { mode: "demo", strategySource: "static_demo", version: 3 } });
    await expect(h.service.designSession(principal, sessionId)).resolves.toMatchObject({ mode: "demo", strategySource: "static_demo" });
    expect(h.generate).not.toHaveBeenCalled(); expect(h.guide).not.toHaveBeenCalled();
  });

  it("does not present saving user intent as an AI analysis result", async () => {
    const h = harness(), created = (await h.service.createDesignSession(principal, createInput)).item as Record<string, unknown>;
    const result = await h.service.analyzeIntent(principal, String(created.sessionId), { prompt: "用户原文", expected_version: 1, idempotency_key: intentKey });
    expect(result.item).toMatchObject({ intentSource: "user_input", intent: { prompt: "用户原文" } });
    expect(result.item).not.toHaveProperty("mode"); expect(h.guide).not.toHaveBeenCalled();
  });

  it("blocks legacy static strategies on GET and creation replay after demo permission is removed", async () => {
    const h = harness(true), sessionId = await sessionWithIntent(h);
    await h.service.createStrategies(principal, sessionId, strategyInput);
    const closed = createAiGenerationService(h.repository, { ...h.engine, designDemoAllowed: false });
    await expect(closed.designSession(principal, sessionId)).rejects.toMatchObject({ statusCode: 503, code: "AI_DESIGN_STRATEGIES_DEMO_DISABLED" });
    await expect(closed.createDesignSession(principal, createInput)).rejects.toMatchObject({ statusCode: 503, code: "AI_DESIGN_STRATEGIES_DEMO_DISABLED" });
    await expect(h.repository.getDesignSession(principal.accountId, sessionId)).resolves.toMatchObject({ version: 3, strategies: expect.any(Array) });
  });

  it("cannot use a historical static direction to admit a generation after demo is disabled", async () => {
    const h = harness(true), sessionId = await sessionWithIntent(h);
    await h.service.createStrategies(principal, sessionId, strategyInput);
    const admit = vi.spyOn(h.repository, "admitDesignGeneration");
    const closed = createAiGenerationService(h.repository, { ...h.engine, designDemoAllowed: false });
    await expect(closed.generateDesign(principal, sessionId, { strategyId: "direction-1", expected_version: 3, idempotency_key: generationKey })).rejects.toMatchObject({ statusCode: 503, code: "AI_DESIGN_STRATEGIES_NOT_CONFIGURED" });
    expect(admit).not.toHaveBeenCalled(); expect(h.generate).not.toHaveBeenCalled();
    await expect(closed.budget(principal, "product")).resolves.toMatchObject({ activeCount: 0, reservedCredits: 0 });
  });

  it("does not allow the retry command to bypass the disabled design strategy runtime", async () => {
    const h = harness(), sessionId = await sessionWithIntent(h), retry = vi.spyOn(h.repository, "retryDesignGeneration");
    await expect(h.service.retryDesign(principal, sessionId, { generationId: generationKey, expected_version: 3, billingPriceVersion: "synthetic-v1", idempotency_key: "97000000-0000-4000-8000-000000000007" })).rejects.toMatchObject({ statusCode: 503, code: "AI_DESIGN_STRATEGIES_NOT_CONFIGURED" });
    expect(retry).not.toHaveBeenCalled(); expect(h.generate).not.toHaveBeenCalled();
  });

  it("preserves owner isolation for a static strategy session", async () => {
    const h = harness(true), sessionId = await sessionWithIntent(h);
    await h.service.createStrategies(principal, sessionId, strategyInput);
    await expect(h.service.designSession(other, sessionId)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.createStrategies(other, sessionId, strategyInput)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("never reports manufacturing or template validation that was not performed", async () => {
    const h = harness(true), sessionId = await sessionWithIntent(h);
    await h.service.createStrategies(principal, sessionId, strategyInput);
    await h.service.generateDesign(principal, sessionId, { strategyId: "direction-1", expected_version: 3, idempotency_key: generationKey });
    await h.service.processNext("synthetic-design-worker", 90);
    const ready = await h.service.designSession(principal, sessionId) as Record<string, unknown>;
    const result = await h.service.applyDesign(principal, sessionId, { generationId: generationKey, expected_version: ready.version, idempotency_key: "97000000-0000-4000-8000-000000000008" });
    expect(result.item).toMatchObject({ manufacturingValidation: null, strategySource: "static_demo", mode: "demo" });
  });

  it("provider engine grants design demos only from explicit allowDemo", () => {
    for (const allowDemo of [false, true]) {
      const engine = createProviderAiEngine({ imageProvider: "openai", imageModel: "synthetic-model", allowDemo });
      expect(engine.designDemoAllowed).toBe(allowDemo);
    }
  });
});
