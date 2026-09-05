import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { generationFingerprint, type AiProviderEngine } from "../../server/context/ai-generation.ts";
import type { Database } from "../../server/core/database.ts";
import { createAiGenerationRoutes } from "../../server/api/routes/ai-generation-routes.ts";
import { createAiGenerationService } from "../../server/orchestration/ai-generation-service.ts";
import { createMemoryAiGenerationRepository } from "../../server/storage/memory/ai-generation-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";

const principal: IdentityPrincipal = { accountId: "98000000-0000-4000-8000-000000000001", subject: "synthetic-owner", issuer: "https://identity.test", email: null, displayName: "合成账号", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
const other = { ...principal, accountId: "98000000-0000-4000-8000-000000000002", subject: "synthetic-other" };
const key = "98000000-0000-4000-8000-000000000003", intentKey = "98000000-0000-4000-8000-000000000004";
const input = { template: { title: "合成作品", productType: "服装" }, manufacturingProfile: { fabric: "cotton" }, idempotency_key: key };
function harness() {
  const repository = createMemoryAiGenerationRepository(), generate = vi.fn<AiProviderEngine["generate"]>(async () => { throw new Error("Provider must not run"); });
  const engine: AiProviderEngine = { configured: false, provider: "synthetic", model: "synthetic", generate, guide: async () => { throw new Error("Guide must not run"); } };
  return { repository, engine, generate, service: createAiGenerationService(repository, engine) };
}
describe("owned design creation lookup", () => {
  it("returns the current session behind the original creation receipt without another command", async () => {
    const h = harness(), created = await h.service.createDesignSession(principal, input), id = String((created.item as Record<string, unknown>).sessionId);
    await h.service.analyzeIntent(principal, id, { prompt: "已经更新的说明", history: [], expected_version: 1, idempotency_key: intentKey });
    const create = vi.spyOn(h.repository, "createDesignSession"), admit = vi.spyOn(h.repository, "admit"), ensure = vi.spyOn(h.repository, "ensurePrincipal");
    await expect(h.service.designSessionByCreateKey(principal, key)).resolves.toMatchObject({ idempotencyKey: key, session: { sessionId: id, version: 2, intent: { prompt: "已经更新的说明" } } });
    expect(create).not.toHaveBeenCalled(); expect(admit).not.toHaveBeenCalled(); expect(ensure).not.toHaveBeenCalled(); expect(h.generate).not.toHaveBeenCalled();
  });
  it("conceals another account's receipt and keeps same-key creations independent", async () => {
    const h = harness(); await h.service.createDesignSession(principal, input);
    await expect(h.service.designSessionByCreateKey(other, key)).rejects.toMatchObject({ statusCode: 404, code: "AI_DESIGN_SESSION_NOT_FOUND" });
    await h.service.createDesignSession(other, input);
    const a = await h.service.designSessionByCreateKey(principal, key), b = await h.service.designSessionByCreateKey(other, key);
    expect((a.session as Record<string, unknown>).sessionId).not.toBe((b.session as Record<string, unknown>).sessionId);
  });
  it("validates the key and never creates a missing session", async () => {
    const h = harness(), read = vi.spyOn(h.repository, "getDesignSessionByCreateKey"), create = vi.spyOn(h.repository, "createDesignSession");
    await expect(h.service.designSessionByCreateKey(principal, "invalid")).rejects.toMatchObject({ statusCode: 400 });
    expect(read).not.toHaveBeenCalled();
    await expect(h.service.designSessionByCreateKey(principal, key)).rejects.toMatchObject({ statusCode: 404 });
    expect(create).not.toHaveBeenCalled(); expect(h.generate).not.toHaveBeenCalled();
  });
  it("preserves the legacy demo read gate", async () => {
    const h = harness(), demo = createAiGenerationService(h.repository, { ...h.engine, designDemoAllowed: true });
    const created = await demo.createDesignSession(principal, input), id = String((created.item as Record<string, unknown>).sessionId);
    await demo.analyzeIntent(principal, id, { prompt: "合成", expected_version: 1, idempotency_key: intentKey });
    await demo.createStrategies(principal, id, { expected_version: 2, idempotency_key: "98000000-0000-4000-8000-000000000005" });
    await expect(h.service.designSessionByCreateKey(principal, key)).rejects.toMatchObject({ statusCode: 503, code: "AI_DESIGN_STRATEGIES_DEMO_DISABLED" });
  });
  it("returns detached memory results so caller mutation cannot alter authority", async () => {
    const h = harness(); await h.service.createDesignSession(principal, input);
    const first = await h.repository.getDesignSessionByCreateKey(principal.accountId, key);
    (first!.template as Record<string, unknown>).title = "caller mutation";
    await expect(h.repository.getDesignSessionByCreateKey(principal.accountId, key)).resolves.toMatchObject({ template: input.template });
  });
  it("uses one parameterized receipt-owner join and rejects corrupted immutable purchase input", async () => {
    const time = "2026-09-06T00:00:00.000Z", normalized = { template: input.template, manufacturingProfile: input.manufacturingProfile };
    const row = { id: intentKey, user_id: principal.accountId, current_stage: "intent", status: "active", ...normalized,
      manufacturing_profile: input.manufacturingProfile, intent: {}, strategies: [], final_design: {}, version: 1, created_at: time, updated_at: time,
      create_fingerprint: generationFingerprint(normalized), create_template: input.template, create_profile: input.manufacturingProfile };
    let current: Record<string, unknown> | null = row;
    const query = vi.fn(async () => ({ rows: current ? [current] : [], rowCount: current ? 1 : 0 }));
    const repository = createPostgresAiGenerationRepository({ query } as unknown as Database);
    await expect(repository.getDesignSessionByCreateKey(principal.accountId, key)).resolves.toMatchObject({ sessionId: intentKey, template: input.template });
    const call = query.mock.calls[0] as unknown as [string, readonly unknown[]];
    expect(call[0]).toContain("s.user_id=r.user_id"); expect(call[0]).toContain("r.user_id=$1::uuid and r.idempotency_key=$2::uuid");
    expect(call[0]).not.toMatch(/insert|update|delete|for update/iu); expect(call[1]).toEqual([principal.accountId, key]);
    for (const change of [{ create_fingerprint: "0".repeat(64) }, { template: { title: "changed" } }, { create_profile: {} }]) {
      current = { ...row, ...change }; await expect(repository.getDesignSessionByCreateKey(principal.accountId, key)).rejects.toMatchObject({ code: "AI_DESIGN_SESSION_CREATE_RECEIPT_INVALID" });
    }
    current = null; await expect(repository.getDesignSessionByCreateKey(principal.accountId, key)).resolves.toBeNull();
  });
  it("routes only GET through authentication and keeps the global traffic gate closed", async () => {
    const h = harness(); await h.service.createDesignSession(principal, input);
    const authenticate = vi.fn(async () => principal), readJsonBody = vi.fn(async () => ({})), send = vi.fn();
    const url = new URL(`http://synthetic/api/ai/design/sessions/by-idempotency/${key}`), res = { setHeader: vi.fn() } as unknown as ServerResponse;
    const req = { method: "GET", headers: {} } as IncomingMessage;
    const route = createAiGenerationRoutes({ service: h.service, authenticate, readJsonBody, send });
    await expect(route({ req, res, url })).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith(res, 200, expect.objectContaining({ idempotencyKey: key })); expect(readJsonBody).not.toHaveBeenCalled(); expect(res.setHeader).not.toHaveBeenCalled();
    authenticate.mockClear(); send.mockClear();
    const closed = createAiGenerationRoutes({ service: h.service, authenticate, readJsonBody, send, realUserTrafficAllowed: false });
    await closed({ req, res, url }); expect(send).toHaveBeenCalledWith(res, 503, expect.objectContaining({ code: "AI_REAL_USER_TRAFFIC_DISABLED" })); expect(authenticate).not.toHaveBeenCalled();
    await expect(route({ req: { ...req, method: "POST" } as IncomingMessage, res, url })).resolves.toBe(false);
    expect(authenticate).not.toHaveBeenCalled();
  });
});
